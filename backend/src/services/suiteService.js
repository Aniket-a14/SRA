import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import {
    BUILTIN_SUITE_BLUEPRINTS,
    getFormat,
    resolveFormatSpec
} from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { normalizeFormatDoc } from '../formats/normalize.js';
import { resolveEffectiveFormatSpec } from './templateService.js';
import { resetCollabEpochTx } from './collabService.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertProjectAccess,
    assertTeamAccess,
    invalidateProjectMembersCaches,
    organizationAccessWhere,
    projectAccessWhere
} from '../utils/ownership.js';

function findBlueprintById(blueprintId) {
    return BUILTIN_SUITE_BLUEPRINTS.find((b) => b.id === blueprintId) || null;
}

async function resolveSuiteBlueprint(userId, blueprintId, customDocs = null) {
    if (Array.isArray(customDocs) && customDocs.length > 0) {
        return {
            id: null,
            name: 'Custom Suite',
            nodes: customDocs.map((d) => ({
                slotKey: d.slotKey,
                label: d.title || d.label || d.slotKey.toUpperCase(),
                category: d.category || 'CUSTOM',
                defaultFormatId: d.templateId || 'ieee830',
                templateId: d.templateId || null,
                required: d.required !== false,
                upstreamSlots: Array.isArray(d.dependsOn) ? d.dependsOn : [],
                traceRelation: d.traceRelation || 'DERIVES'
            }))
        };
    }

    const builtin = findBlueprintById(blueprintId);
    if (builtin) return builtin;

    if (blueprintId && typeof prisma.documentSuiteBlueprint?.findUnique === 'function') {
        const dbBp = await prisma.documentSuiteBlueprint.findUnique({ where: { id: blueprintId } });
        if (dbBp) {
            if (dbBp.organizationId) await assertOrgAccess(dbBp.organizationId, userId, 'AUDITOR');
            const docs = Array.isArray(dbBp.nodesJson)
                ? dbBp.nodesJson
                : (Array.isArray(dbBp.documentsJson) ? dbBp.documentsJson : []);
            return {
                id: dbBp.id,
                name: dbBp.name,
                nodes: docs.map((d) => ({
                    slotKey: d.slotKey,
                    label: d.title || d.slotKey,
                    category: d.category || 'CUSTOM',
                    defaultFormatId: d.templateId || 'ieee830',
                    templateId: d.templateId || null,
                    required: d.required !== false,
                    upstreamSlots: Array.isArray(d.dependsOn) ? d.dependsOn : [],
                    traceRelation: d.traceRelation || 'DERIVES'
                }))
            };
        }
    }

    const err = new Error(`Suite blueprint '${blueprintId}' not found`);
    err.statusCode = 404;
    throw err;
}

async function assertSuiteAccess(suiteId, userId, minAction = 'view') {
    const suite = await prisma.analysisSuite.findUnique({
        where: { id: suiteId },
        include: {
            project: { select: { id: true, name: true, userId: true, teamId: true, organizationId: true } },
            analyses: {
                orderBy: { version: 'desc' },
                select: {
                    id: true,
                    title: true,
                    version: true,
                    status: true,
                    documentCategory: true,
                    suiteSlotKey: true,
                    templateId: true,
                    resultJson: true,
                    updatedAt: true
                }
            },
            traces: {
                orderBy: { createdAt: 'asc' }
            }
        }
    });
    if (!suite) {
        const err = new Error('Document suite not found');
        err.statusCode = 404;
        throw err;
    }

    if (suite.organizationId) {
        if (minAction === 'create') {
            await assertOrgCapability(suite.organizationId, userId, 'canCreateDocuments');
        } else {
            await assertOrgAccess(suite.organizationId, userId, 'AUDITOR');
        }
        return suite;
    }

    await assertProjectAccess(suite.projectId, userId, minAction === 'create' ? 'EDITOR' : 'VIEWER');
    return suite;
}

export async function listSuites(userId, { organizationId = null, projectId = null } = {}) {
    if (organizationId) {
        await assertOrgAccess(organizationId, userId, 'AUDITOR');
    }
    if (projectId) {
        await assertProjectAccess(projectId, userId, 'VIEWER');
    }

    const where = organizationId
        ? { organizationId }
        : projectId
            ? { projectId }
            : {
                OR: [
                    { organization: organizationAccessWhere(userId) },
                    { project: projectAccessWhere(userId) }
                ]
            };

    const rows = await prisma.analysisSuite.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        include: {
            project: { select: { id: true, name: true } },
            _count: { select: { analyses: true, traces: true } }
        }
    });

    return rows.map((row) => ({
        ...row,
        nodesJson: row.blueprintSnapshot ?? row.nodesJson ?? null,
        _count: {
            ...(row._count || {}),
            documents: row._count?.analyses ?? row._count?.documents ?? 0
        }
    }));
}

export async function createSuite(userId, {
    name,
    description = null,
    blueprintId = 'gamp5-validation',
    organizationId = null,
    projectId = null,
    teamId = null,
    systemBrief = '',
    customNodes = null
}) {
    if (organizationId) {
        await assertOrgCapability(organizationId, userId, 'canCreateDocuments');
    }
    if (teamId) {
        await assertTeamAccess(teamId, userId, 'EDITOR');
        if (organizationId && typeof prisma.team?.findUnique === 'function') {
            const teamRow = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true, organizationId: true } });
            if (!teamRow || teamRow.organizationId !== organizationId) {
                const err = new Error('Selected team does not belong to the target organization');
                err.statusCode = 403;
                throw err;
            }
        }
    }
    if (projectId) {
        const resolvedProj = await assertProjectAccess(projectId, userId, 'EDITOR');
        if (organizationId) {
            const projOrgId = resolvedProj?.project?.organizationId || resolvedProj?.project?.team?.organizationId || null;
            if (projOrgId !== organizationId) {
                const err = new Error('Selected project does not belong to the target organization');
                err.statusCode = 403;
                throw err;
            }
        }
    }

    const blueprint = await resolveSuiteBlueprint(userId, blueprintId, customNodes);
    const nodesJson = blueprint.nodes.map((node) => ({
        slotKey: node.slotKey,
        label: node.label,
        category: node.category,
        formatId: node.defaultFormatId || 'ieee830',
        templateId: node.templateId || null,
        upstreamSlots: node.upstreamSlots || [],
        traceRelation: node.traceRelation || 'DERIVES',
        required: node.required !== false,
        status: 'PENDING_NODE',
        analysisId: null
    }));

    const created = await prisma.$transaction(async (tx) => {
        let resolvedProjectId = projectId;
        if (!resolvedProjectId) {
            const p = await tx.project.create({
                data: {
                    name: `${String(name).trim()} Workspace`,
                    description: description ? String(description).trim() : `Suite created from ${blueprint.name}`,
                    userId,
                    ...(teamId ? { teamId } : {}),
                    ...(organizationId ? { organizationId } : {})
                }
            });
            resolvedProjectId = p.id;
        }

        const suite = await tx.analysisSuite.create({
            data: {
                organizationId: organizationId || null,
                projectId: resolvedProjectId,
                ...(teamId ? { teamId } : {}),
                blueprintId: blueprint.id || null,
                name: String(name).trim(),
                description: description ? String(description).trim() : systemBrief.slice(0, 400) || null,
                createdById: userId,
                blueprintSnapshot: {
                    blueprintSlug: blueprintId,
                    systemBrief: String(systemBrief || '').trim(),
                    slots: nodesJson
                }
            },
            include: {
                project: { select: { id: true, name: true } }
            }
        });
        return {
            ...suite,
            nodesJson: suite.blueprintSnapshot ?? suite.nodesJson
        };
    });

    if (organizationId) {
        await auditOrgAction(userId, organizationId, 'ORG_SUITE_CREATED', {
            suiteId: created.id,
            name: created.name,
            blueprintId
        }, 'analysis_suite', created.id);
    }

    return created;
}

export async function getSuite(userId, suiteId) {
    const suite = await assertSuiteAccess(suiteId, userId, 'view');
    const docsList = suite.analyses || suite.documents || [];
    const docsBySlot = new Map();
    for (const doc of docsList) {
        if (doc.suiteSlotKey && !docsBySlot.has(doc.suiteSlotKey)) {
            docsBySlot.set(doc.suiteSlotKey, doc);
        }
    }

    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slots = (snapshot.slots || []).map((slot) => {
        const doc = docsBySlot.get(slot.slotKey);
        return {
            ...slot,
            status: doc ? doc.status : (slot.status || 'PENDING_NODE'),
            analysisId: doc ? doc.id : (slot.analysisId || null),
            analysisTitle: doc?.title || null,
            version: doc?.version || null
        };
    });

    const suspectCount = (suite.traces || []).filter((t) => t.isSuspect).length;

    return {
        ...suite,
        documents: docsList,
        nodesJson: snapshot,
        slots,
        suspectCount
    };
}

function buildSyntheticNodeDocument({ suiteName, slot, spec, upstreamReqs = [], systemBrief = '' }) {
    const prefix = spec.idPrefix || slot.category || 'REQ';
    const doc = {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: `${suiteName} — ${slot.label}`,
        documentCategory: slot.category,
        revisionHistory: [{
            version: '1.0',
            date: new Date().toISOString().split('T')[0],
            description: `Generated suite deliverable (${slot.label})`,
            author: 'Suite Orchestrator'
        }]
    };

    const derivedSeeds = upstreamReqs.length > 0
        ? upstreamReqs.slice(0, 25).map((u, idx) => ({
            id: `${prefix}-${idx + 1}`,
            sourceId: u.reqId,
            description: slot.category === 'RTM'
                ? `${u.reqId}: ${u.text}`
                : `[Derived from ${u.reqId}] ${u.text}`,
            rationale: `Satisfies upstream ${u.reqId} within ${suiteName}`,
            verificationMethod: u.verificationMethod || 'Test',
            source: u.reqId,
            priority: u.priority || 'Must'
        }))
        : [
            {
                id: `${prefix}-1`,
                description: `${slot.label}: The system shall satisfy baseline requirements from ${suiteName}${systemBrief ? ` (${systemBrief.slice(0, 80)})` : ''}.`,
                rationale: 'Core suite baseline objective',
                verificationMethod: 'Test',
                priority: 'Must'
            }
        ];

    for (const sec of spec.sections || []) {
        if (sec.kind === 'prose') {
            doc[sec.id] = `${slot.label} for ${suiteName}.${systemBrief ? ` Scope: ${systemBrief}` : ''}`;
        } else if (sec.kind === 'group') {
            const grp = {};
            for (const f of sec.fields || []) {
                if (f.kind === 'prose') grp[f.id] = `${f.label} for ${suiteName}`;
                else if (f.kind === 'list') grp[f.id] = ['FDA 21 CFR Part 11 / GAMP 5', 'ISO/IEC/IEEE 29148'];
                else if (f.kind === 'shell-list') grp[f.id] = derivedSeeds.slice(0, 3);
                else grp[f.id] = [];
            }
            doc[sec.id] = grp;
        } else if (sec.kind === 'requirement-group') {
            doc[sec.id] = derivedSeeds;
        } else if (sec.kind === 'feature-list') {
            doc[sec.id] = [{
                name: `${slot.label} Core Module`,
                description: `Derived deliverables aligned to upstream baseline.`,
                stimulusResponseSequences: [],
                functionalRequirements: derivedSeeds
            }];
        } else if (sec.kind === 'table') {
            doc[sec.id] = derivedSeeds.map((item, idx) => {
                const row = {};
                (sec.columns || []).forEach((c, cIdx) => {
                    if (cIdx === 0) row[c.id] = item.id || `${prefix}-${idx + 1}`;
                    else if (/req/i.test(c.id)) row[c.id] = item.sourceId || item.id;
                    else if (/result|status/i.test(c.id)) row[c.id] = c.enumValues?.[0] || 'Pending';
                    else row[c.id] = item.description;
                });
                return row;
            });
        } else if (sec.kind === 'traceability-matrix') {
            doc[sec.id] = derivedSeeds.map((item) => ({
                sourceReqId: item.sourceId || item.id,
                targetReqId: item.id,
                verificationId: `${slot.category}-TC-1`,
                coverageStatus: 'Covered',
                notes: `${slot.traceRelation || 'DERIVES'} verified cleanly`
            }));
        }
    }

    if (spec.custom) doc.formatSpecSnapshot = spec;
    return { doc: normalizeFormatDoc(doc, spec), derivedSeeds };
}

export async function generateSuiteNode(userId, suiteId, slotKey, {
    templateId = null,
    formatId = null,
    systemBriefOverride = null
} = {}) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slots = snapshot.slots || [];
    const slot = slots.find((s) => s.slotKey === slotKey);
    if (!slot) {
        const err = new Error(`Suite slot '${slotKey}' not found`);
        err.statusCode = 404;
        throw err;
    }

    const effective = await resolveEffectiveFormatSpec({
        formatId: formatId || slot.formatId || 'ieee830',
        templateId: templateId || slot.templateId || undefined,
        userId
    });
    const spec = effective.spec;

    // Collect upstream requirements from generated upstream suite slots
    const docsBySlot = new Map();
    for (const d of (suite.analyses || suite.documents || [])) {
        if (d.suiteSlotKey && !docsBySlot.has(d.suiteSlotKey)) docsBySlot.set(d.suiteSlotKey, d);
    }

    const upstreamSources = [];
    for (const upKey of slot.upstreamSlots || []) {
        const upDoc = docsBySlot.get(upKey);
        if (!upDoc?.resultJson) continue;
        const upSpec = resolveFormatSpec(upDoc.resultJson);
        const upReqs = extractCanonicalRequirements(upDoc.resultJson, upSpec);
        for (const r of upReqs) {
            upstreamSources.push({ ...r, upstreamDocId: upDoc.id, upstreamSlotKey: upKey });
        }
    }

    const brief = systemBriefOverride || snapshot.systemBrief || suite.description || '';
    const { doc: resultJson, derivedSeeds } = buildSyntheticNodeDocument({
        suiteName: suite.name,
        slot,
        spec,
        upstreamReqs: upstreamSources,
        systemBrief: brief
    });

    const createdAnalysis = await prisma.$transaction(async (tx) => {
        const analysisId = crypto.randomUUID();
        const analysis = await tx.analysis.create({
            data: {
                id: analysisId,
                userId,
                projectId: suite.projectId,
                templateId: effective.templateId || null,
                templateVersion: effective.templateVersion || 1,
                documentCategory: slot.category || effective.documentCategory || 'SRS',
                suiteId: suite.id,
                suiteSlotKey: slot.slotKey,
                inputText: brief || `${suite.name} (${slot.label})`,
                resultJson,
                version: 1,
                rootId: analysisId,
                title: resultJson.projectTitle,
                status: 'COMPLETED',
                resultQuality: 'FULL',
                metadata: {
                    trigger: 'suite_node',
                    source: 'suite_orchestrator',
                    suiteId: suite.id,
                    suiteSlotKey: slot.slotKey
                }
            }
        });

        await resetCollabEpochTx(tx, analysis.id, resultJson, userId);

        // Update slot status in AnalysisSuite
        const nextSlots = slots.map((s) =>
            s.slotKey === slotKey
                ? { ...s, status: 'COMPLETED', analysisId: analysis.id, formatId: spec.id }
                : s
        );
        await tx.analysisSuite.update({
            where: { id: suite.id },
            data: {
                blueprintSnapshot: {
                    ...snapshot,
                    slots: nextSlots
                }
            }
        });

        // Create CrossDocRequirementTrace links for every derived downstream requirement
        if (upstreamSources.length > 0 && typeof tx.crossDocRequirementTrace?.createMany === 'function') {
            const upById = new Map(upstreamSources.map((u) => [u.reqId, u]));
            const traceData = derivedSeeds
                .filter((seed) => seed.sourceId && upById.has(seed.sourceId))
                .map((seed) => {
                    const up = upById.get(seed.sourceId);
                    return {
                        suiteId: suite.id,
                        upstreamAnalysisId: up.upstreamDocId,
                        upstreamReqId: seed.sourceId,
                        downstreamAnalysisId: analysis.id,
                        downstreamReqId: seed.id,
                        relationType: slot.traceRelation || 'DERIVES',
                        isSuspect: false
                    };
                });
            if (traceData.length > 0) {
                await tx.crossDocRequirementTrace.createMany({
                    data: traceData,
                    skipDuplicates: true
                });
            }
        }

        return analysis;
    });

    await invalidateProjectMembersCaches(suite.projectId, userId);
    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_NODE_GENERATED', {
            suiteId: suite.id,
            slotKey,
            analysisId: createdAnalysis.id
        }, 'analysis', createdAnalysis.id);
    }

    return {
        analysis: createdAnalysis,
        slotKey,
        specId: spec.id
    };
}

export async function listSuiteTraces(userId, suiteId) {
    const suite = await assertSuiteAccess(suiteId, userId, 'view');
    return suite.traces || [];
}

export async function resolveSuiteTrace(userId, suiteId, traceId, { isSuspect = false } = {}) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    const trace = await prisma.crossDocRequirementTrace.findFirst({
        where: { id: traceId, suiteId: suite.id }
    });
    if (!trace) {
        const err = new Error('Trace link not found in this suite');
        err.statusCode = 404;
        throw err;
    }
    const updated = await prisma.crossDocRequirementTrace.update({
        where: { id: trace.id },
        data: { isSuspect: Boolean(isSuspect) }
    });
    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_TRACE_RESOLVED', {
            suiteId: suite.id,
            traceId: trace.id,
            isSuspect: updated.isSuspect
        }, 'cross_doc_trace', trace.id);
    }
    return updated;
}

export const SYSTEM_BLUEPRINT_META = Object.freeze(
    BUILTIN_SUITE_BLUEPRINTS.map((b) => ({
        ...b,
        defaultFormatSpec: getFormat(b.nodes[0]?.defaultFormatId || 'ieee830')
    }))
);
