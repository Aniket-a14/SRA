import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import {
    ALL_BUILTIN_FORMAT_SPECS,
    BUILTIN_SUITE_BLUEPRINTS,
    DOCUMENT_CATEGORIES,
    DEFAULT_FORMAT_ID,
    getFormat,
    resolveFormatSpec,
    validateFormatSpecV2
} from '../formats/index.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertTeamAccess,
    organizationAccessWhere,
    teamAccessWhere
} from '../utils/ownership.js';

const slugify = (text) => String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `tpl-${crypto.randomBytes(3).toString('hex')}`;

const formatTemplateDto = (row) => {
    if (!row) return null;
    const specJson = row.specJson ?? row.formatSpecJson ?? {};
    const ownerId = row.ownerUserId ?? row.userId ?? null;
    return {
        ...row,
        userId: ownerId,
        ownerUserId: ownerId,
        specJson,
        formatSpecJson: specJson,
        isArchived: Boolean(row.archivedAt),
        isSystem: false
    };
};

const formatBlueprintDto = (row) => {
    if (!row) return null;
    const nodes = Array.isArray(row.nodesJson) ? row.nodesJson : (row.documentsJson || []);
    return {
        ...row,
        nodes,
        nodesJson: nodes,
        documentsJson: nodes,
        isSystem: false
    };
};

export function builtinSpecToDto(spec) {
    return {
        id: spec.id,
        slug: spec.id,
        name: spec.name,
        description: spec.description || '',
        category: spec.category || 'SRS',
        scope: 'SYSTEM',
        organizationId: null,
        teamId: null,
        userId: null,
        version: 1,
        parentTemplateId: null,
        isDefault: spec.id === DEFAULT_FORMAT_ID,
        isArchived: false,
        isSystem: true,
        formatSpecJson: spec,
        exportProfileJson: null
    };
}

async function assertTemplateWriteAccess(userId, existingOrTarget) {
    const scope = existingOrTarget.scope || 'PERSONAL';
    if (scope === 'SYSTEM') {
        const err = new Error('System built-in templates cannot be modified');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    if (scope === 'ORGANIZATION') {
        if (!existingOrTarget.organizationId) {
            const err = new Error('organizationId is required for organization templates');
            err.statusCode = 400;
            throw err;
        }
        await assertOrgCapability(existingOrTarget.organizationId, userId, 'canManageTemplates');
        return;
    }
    if (scope === 'TEAM') {
        if (!existingOrTarget.teamId) {
            const err = new Error('teamId is required for team templates');
            err.statusCode = 400;
            throw err;
        }
        await assertTeamAccess(existingOrTarget.teamId, userId, 'EDITOR');
        return;
    }
    const ownerId = existingOrTarget.ownerUserId ?? existingOrTarget.userId ?? null;
    if (!ownerId || ownerId !== userId) {
        const err = new Error('Template not found');
        err.statusCode = 404;
        throw err;
    }
}

async function assertTemplateReadAccess(userId, template) {
    if (!template) {
        const err = new Error('Template not found');
        err.statusCode = 404;
        throw err;
    }
    if (template.scope === 'SYSTEM') return;
    if (template.scope === 'ORGANIZATION' && template.organizationId) {
        await assertOrgAccess(template.organizationId, userId, 'AUDITOR');
        return;
    }
    if (template.scope === 'TEAM' && template.teamId) {
        await assertTeamAccess(template.teamId, userId, 'VIEWER');
        return;
    }
    if (template.userId !== userId && template.ownerUserId !== userId) {
        const err = new Error('Template not found');
        err.statusCode = 404;
        throw err;
    }
}

export async function listTemplates(userId, {
    organizationId = null,
    teamId = null,
    scope = null,
    category = null,
    includeSystem = true,
    includeArchived = false
} = {}) {
    if (organizationId) {
        await assertOrgAccess(organizationId, userId, 'AUDITOR');
    }
    if (teamId) {
        await assertTeamAccess(teamId, userId, 'VIEWER');
    }

    const whereClauses = [];
    if (!includeArchived) {
        whereClauses.push({ archivedAt: null });
    }
    if (category) {
        whereClauses.push({ category });
    }
    if (organizationId) {
        whereClauses.push({ scope: 'ORGANIZATION', organizationId });
    } else if (teamId) {
        whereClauses.push({ scope: 'TEAM', teamId });
    } else if (scope === 'PERSONAL') {
        whereClauses.push({ scope: 'PERSONAL', ownerUserId: userId });
    } else {
        whereClauses.push({
            OR: [
                { scope: 'PERSONAL', ownerUserId: userId },
                { scope: 'TEAM', team: teamAccessWhere(userId) },
                { scope: 'ORGANIZATION', organization: organizationAccessWhere(userId) }
            ]
        });
    }

    const dbRows = typeof prisma.documentTemplate?.findMany === 'function'
        ? await prisma.documentTemplate.findMany({
            where: { AND: whereClauses },
            orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }, { version: 'desc' }]
        })
        : [];

    const customDtos = dbRows.map(formatTemplateDto);
    if (!includeSystem || scope === 'PERSONAL' || scope === 'TEAM' || scope === 'ORGANIZATION') {
        return customDtos;
    }

    const systemDtos = Object.values(ALL_BUILTIN_FORMAT_SPECS)
        .filter((spec) => !category || spec.category === category)
        .map(builtinSpecToDto);

    return [...customDtos, ...systemDtos];
}

export async function getTemplateById(userId, idOrSlug) {
    if (!idOrSlug) {
        const err = new Error('Template ID is required');
        err.statusCode = 400;
        throw err;
    }

    if (ALL_BUILTIN_FORMAT_SPECS[idOrSlug]) {
        return builtinSpecToDto(getFormat(idOrSlug));
    }

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
    const row = typeof prisma.documentTemplate?.findFirst === 'function'
        ? await prisma.documentTemplate.findFirst({
            where: isUuid
                ? { id: idOrSlug }
                : {
                    slug: idOrSlug,
                    archivedAt: null,
                    OR: [
                        { scope: 'PERSONAL', ownerUserId: userId },
                        { scope: 'TEAM', team: teamAccessWhere(userId) },
                        { scope: 'ORGANIZATION', organization: organizationAccessWhere(userId) }
                    ]
                },
            orderBy: { version: 'desc' }
        })
        : null;

    if (!row) {
        const err = new Error(`Template '${idOrSlug}' not found`);
        err.statusCode = 404;
        throw err;
    }

    await assertTemplateReadAccess(userId, row);
    return formatTemplateDto(row);
}

export async function resolveEffectiveFormatSpec({ formatId, templateId, formatSpecSnapshot, userId } = {}) {
    if (templateId) {
        const tpl = await getTemplateById(userId, templateId);
        const validated = validateFormatSpecV2(tpl.formatSpecJson);
        if (!validated.valid) {
            const err = new Error(`Invalid template format specification: ${validated.errors.join('; ')}`);
            err.statusCode = 400;
            throw err;
        }
        return {
            spec: { ...validated.spec, custom: !tpl.isSystem },
            templateId: tpl.isSystem ? null : tpl.id,
            templateVersion: tpl.version || 1,
            documentCategory: tpl.category || validated.spec.category || 'SRS',
            isCustom: !tpl.isSystem
        };
    }

    if (formatSpecSnapshot && typeof formatSpecSnapshot === 'object') {
        const validated = validateFormatSpecV2(formatSpecSnapshot);
        if (!validated.valid) {
            const err = new Error(`Invalid format specification snapshot: ${validated.errors.join('; ')}`);
            err.statusCode = 400;
            throw err;
        }
        return {
            spec: { ...validated.spec, custom: true },
            templateId: null,
            templateVersion: 1,
            documentCategory: validated.spec.category || 'CUSTOM',
            isCustom: true
        };
    }

    const spec = resolveFormatSpec({ formatId });
    return {
        spec,
        templateId: null,
        templateVersion: 1,
        documentCategory: spec.category || 'SRS',
        isCustom: false
    };
}

export async function createTemplate(userId, data) {
    const scope = data.scope || (data.organizationId ? 'ORGANIZATION' : (data.teamId ? 'TEAM' : 'PERSONAL'));
    await assertTemplateWriteAccess(userId, {
        scope,
        organizationId: data.organizationId || null,
        teamId: data.teamId || null,
        userId
    });

    const rawSpec = data.formatSpecJson || data.specJson || {};
    const specInput = {
        ...rawSpec,
        id: rawSpec?.id || slugify(data.slug || data.name),
        name: rawSpec?.name || data.name,
        description: rawSpec?.description ?? data.description ?? '',
        category: data.category || rawSpec?.category || 'CUSTOM'
    };

    const validated = validateFormatSpecV2(specInput);
    if (!validated.valid) {
        const err = new Error(`Invalid FormatSpecV2 definition: ${validated.errors.join('; ')}`);
        err.statusCode = 400;
        err.code = 'INVALID_FORMAT_SPEC';
        throw err;
    }

    const category = DOCUMENT_CATEGORIES.includes(data.category) ? data.category : (validated.spec.category || 'CUSTOM');
    const slug = slugify(data.slug || validated.spec.id || data.name);

    return await prisma.$transaction(async (tx) => {
        if (data.isDefault) {
            await tx.documentTemplate.updateMany({
                where: {
                    scope,
                    category,
                    ...(scope === 'ORGANIZATION' ? { organizationId: data.organizationId } : {}),
                    ...(scope === 'TEAM' ? { teamId: data.teamId } : {}),
                    ...(scope === 'PERSONAL' ? { ownerUserId: userId } : {}),
                    isDefault: true
                },
                data: { isDefault: false }
            });
        }

        const created = await tx.documentTemplate.create({
            data: {
                name: data.name.trim(),
                slug,
                description: data.description?.trim() || null,
                category,
                scope,
                organizationId: scope === 'ORGANIZATION' ? data.organizationId : null,
                teamId: scope === 'TEAM' ? data.teamId : null,
                ownerUserId: userId,
                version: 1,
                specJson: validated.spec,
                exportProfileJson: data.exportProfileJson || null,
                isDefault: Boolean(data.isDefault)
            }
        });
        return formatTemplateDto(created);
    });
}

export async function updateTemplate(userId, id, patch = {}) {
    const existing = await prisma.documentTemplate.findUnique({ where: { id } });
    if (!existing) {
        const err = new Error('Template not found');
        err.statusCode = 404;
        throw err;
    }
    await assertTemplateWriteAccess(userId, existing);

    const incomingSpec = patch.formatSpecJson || patch.specJson;
    const hasSpecChange = Boolean(incomingSpec) || patch.publishNewVersion === true;
    let nextSpec = existing.specJson ?? existing.formatSpecJson;
    if (incomingSpec) {
        const validated = validateFormatSpecV2({
            ...incomingSpec,
            id: incomingSpec.id || existing.slug,
            name: patch.name || incomingSpec.name || existing.name
        });
        if (!validated.valid) {
            const err = new Error(`Invalid FormatSpecV2 definition: ${validated.errors.join('; ')}`);
            err.statusCode = 400;
            err.code = 'INVALID_FORMAT_SPEC';
            throw err;
        }
        nextSpec = validated.spec;
    }

    const nextCategory = DOCUMENT_CATEGORIES.includes(patch.category) ? patch.category : existing.category;

    return await prisma.$transaction(async (tx) => {
        if (patch.isDefault) {
            await tx.documentTemplate.updateMany({
                where: {
                    scope: existing.scope,
                    category: nextCategory,
                    organizationId: existing.organizationId,
                    teamId: existing.teamId,
                    ...(existing.scope === 'PERSONAL' ? { ownerUserId: existing.ownerUserId } : {}),
                    isDefault: true
                },
                data: { isDefault: false }
            });
        }

        if (hasSpecChange && patch.inPlace !== true) {
            const latest = await tx.documentTemplate.findFirst({
                where: {
                    slug: existing.slug,
                    scope: existing.scope,
                    organizationId: existing.organizationId,
                    teamId: existing.teamId
                },
                orderBy: { version: 'desc' },
                select: { version: true }
            });
            const nextVersion = (latest?.version || existing.version || 1) + 1;
            const created = await tx.documentTemplate.create({
                data: {
                    name: (patch.name ?? existing.name).trim(),
                    slug: existing.slug,
                    description: patch.description !== undefined ? (patch.description?.trim() || null) : existing.description,
                    category: nextCategory,
                    scope: existing.scope,
                    organizationId: existing.organizationId,
                    teamId: existing.teamId,
                    ownerUserId: existing.ownerUserId ?? userId,
                    version: nextVersion,
                    specJson: nextSpec,
                    exportProfileJson: patch.exportProfileJson !== undefined ? patch.exportProfileJson : existing.exportProfileJson,
                    isDefault: patch.isDefault !== undefined ? Boolean(patch.isDefault) : existing.isDefault
                }
            });
            return formatTemplateDto(created);
        }

        const updated = await tx.documentTemplate.update({
            where: { id: existing.id },
            data: {
                ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
                ...(patch.description !== undefined ? { description: patch.description?.trim() || null } : {}),
                ...(patch.category !== undefined ? { category: nextCategory } : {}),
                ...(incomingSpec !== undefined ? { specJson: nextSpec } : {}),
                ...(patch.exportProfileJson !== undefined ? { exportProfileJson: patch.exportProfileJson } : {}),
                ...(patch.isDefault !== undefined ? { isDefault: Boolean(patch.isDefault) } : {}),
                ...(patch.isArchived !== undefined
                    ? { archivedAt: patch.isArchived ? new Date() : null, isPublished: !patch.isArchived }
                    : {})
            }
        });
        return formatTemplateDto(updated);
    });
}

export async function archiveTemplate(userId, id) {
    return await updateTemplate(userId, id, { isArchived: true, inPlace: true });
}

export async function listSuiteBlueprints(userId, { organizationId = null } = {}) {
    if (organizationId) {
        await assertOrgAccess(organizationId, userId, 'AUDITOR');
    }

    const dbBlueprints = typeof prisma.documentSuiteBlueprint?.findMany === 'function'
        ? await prisma.documentSuiteBlueprint.findMany({
            where: organizationId
                ? { organizationId }
                : { organization: organizationAccessWhere(userId) },
            orderBy: { createdAt: 'desc' }
        })
        : [];

    const systemBlueprints = Object.values(BUILTIN_SUITE_BLUEPRINTS).map((bp) => ({
        ...bp,
        scope: 'SYSTEM',
        isSystem: true,
        organizationId: null
    }));

    return [...dbBlueprints.map(formatBlueprintDto), ...systemBlueprints];
}

export async function createSuiteBlueprint(userId, data) {
    if (!data.organizationId) {
        const err = new Error('organizationId is required to save a custom suite blueprint');
        err.statusCode = 400;
        throw err;
    }
    await assertOrgCapability(data.organizationId, userId, 'canManageTemplates');

    const slug = slugify(data.slug || data.name);
    const created = await prisma.documentSuiteBlueprint.create({
        data: {
            organizationId: data.organizationId,
            ownerUserId: userId,
            name: data.name.trim(),
            slug,
            description: data.description?.trim() || null,
            nodesJson: data.nodesJson || data.documentsJson || data.nodes || [],
            isDefault: Boolean(data.isDefault)
        }
    });
    return formatBlueprintDto(created);
}
