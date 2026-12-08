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
import { createNextVersion } from './versioning.js';
import {
    currentFingerprint,
    latestBySlot,
    refreshSuspectTraces,
    requirementFingerprints
} from './suiteTraceService.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertProjectAccess,
    assertTeamAccess,
    invalidateProjectMembersCaches,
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

    // Built-ins live in code only. Their id is no `document_suite_blueprints` row, so it must
    // not reach the foreign key; the suite snapshot keeps the slug.
    const builtin = findBlueprintById(blueprintId);
    if (builtin) return { ...builtin, id: null };

    if (blueprintId && typeof prisma.documentSuiteBlueprint?.findUnique === 'function') {
        const dbBp = await prisma.documentSuiteBlueprint.findUnique({ where: { id: blueprintId } });
        if (dbBp) {
            if (dbBp.organizationId) await assertOrgAccess(dbBp.organizationId, userId, 'AUDITOR');
            const docs = Array.isArray(dbBp.nodesJson)
                ? dbBp.nodesJson
                : (Array.isArray(dbBp.documentsJson) ? dbBp.documentsJson : []);
            return {
                id: dbBp.id,
                slug: dbBp.slug,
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
                orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
                select: {
                    id: true,
                    rootId: true,
                    createdAt: true,
                    title: true,
                    version: true,
                    status: true,
                    documentCategory: true,
                    suiteSlotKey: true,
                    templateId: true,
                    resultQuality: true,
                    metadata: true,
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
    }

    // A suite's documents live in its project: organization membership alone does not open
    // a team-restricted project.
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

    // A listing names the suite and quotes its brief, so it follows project visibility too.
    const where = {
        ...(organizationId ? { organizationId } : {}),
        ...(projectId ? { projectId } : {}),
        project: projectAccessWhere(userId)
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
                    blueprintSlug: blueprint.slug || blueprintId,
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
    const docsBySlot = latestBySlot(docsList);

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

    const traces = await refreshSuspectTraces(suite);
    const suspectCount = traces.filter((t) => t.isSuspect).length;

    return {
        ...suite,
        traces,
        documents: docsList,
        nodesJson: snapshot,
        slots,
        suspectCount
    };
}

const SCAFFOLD_NOTE = 'Draft scaffold: not reviewed or verified';
const RECORDED_COLUMN_RE = /observed|actual|result|status|pass|fail|evidence|resolution|disposition|severity|signature|approv/i;
const REFERENCE_COLUMN_RE = /ref|linked|requirement|\breq\b/i;

/**
 * A table row per upstream requirement, for tables that point back at requirements. Anything a
 * person records while executing a document (results, observed values, evidence) stays empty.
 */
function scaffoldTableRows(section, seeds) {
    const columns = section.columns || [];
    const describes = (c) => `${c.id} ${c.label || ''}`;
    const isReference = (c, index) => index > 0 && REFERENCE_COLUMN_RE.test(describes(c)) && !/evidence/i.test(describes(c));
    if (!columns.some(isReference)) return [];

    return seeds.filter((seed) => seed.sourceId).map((seed) => {
        let described = false;
        return Object.fromEntries(columns.map((column, index) => {
            if (index === 0) return [column.id, seed.id];
            if (isReference(column, index)) return [column.id, seed.sourceId];
            if (RECORDED_COLUMN_RE.test(describes(column))) {
                return [column.id, column.enumValues?.find((v) => /pending|not run|open|tbd/i.test(v)) || ''];
            }
            if (described || column.type === 'enum') return [column.id, ''];
            described = true;
            return [column.id, seed.description];
        }));
    });
}

/**
 * Lay out a document for a suite slot without a model: upstream requirements are carried over
 * with trace links, and nothing is claimed as written, covered or passed.
 */
function buildScaffoldDocument({ suiteName, slot, spec, upstreamReqs = [], systemBrief = '' }) {
    const prefix = spec.idPrefix || slot.category || 'REQ';
    const doc = {
        formatId: spec.id,
        formatName: spec.name,
        projectTitle: `${suiteName} — ${slot.label}`,
        documentCategory: slot.category,
        revisionHistory: [{
            version: '0.1',
            date: new Date().toISOString().split('T')[0],
            description: `${SCAFFOLD_NOTE} (${slot.label})`,
            author: 'Suite scaffold'
        }]
    };

    const seeds = upstreamReqs.length > 0
        ? upstreamReqs.map((u, idx) => ({
            id: `${prefix}-${idx + 1}`,
            sourceId: u.reqId,
            description: slot.category === 'RTM'
                ? `${u.reqId}: ${u.text}`
                : `[Derived from ${u.reqId}] ${u.text}`,
            rationale: `Carried over from ${u.reqId}. ${SCAFFOLD_NOTE}.`,
            verificationMethod: u.verificationMethod || 'TBD',
            source: u.reqId,
            ...(u.priority ? { priority: u.priority } : {})
        }))
        : [{
            id: `${prefix}-1`,
            description: `[Placeholder] Replace with the first ${slot.label} requirement${systemBrief ? ` for: ${systemBrief.slice(0, 80)}` : ''}.`,
            rationale: SCAFFOLD_NOTE,
            verificationMethod: 'TBD'
        }];

    for (const sec of spec.sections || []) {
        if (sec.kind === 'prose') {
            doc[sec.id] = `${SCAFFOLD_NOTE}.${systemBrief ? ` Scope: ${systemBrief}` : ''}`;
        } else if (sec.kind === 'group') {
            doc[sec.id] = Object.fromEntries((sec.fields || []).map((f) => {
                if (f.kind === 'prose') return [f.id, `${SCAFFOLD_NOTE}.`];
                return [f.id, f.kind === 'shell-list' ? seeds : []];
            }));
        } else if (sec.kind === 'requirement-group') {
            doc[sec.id] = seeds;
        } else if (sec.kind === 'feature-list') {
            doc[sec.id] = [{
                name: `${slot.label} (draft)`,
                description: `${SCAFFOLD_NOTE}.`,
                stimulusResponseSequences: [],
                functionalRequirements: seeds
            }];
        } else if (sec.kind === 'table') {
            doc[sec.id] = scaffoldTableRows(sec, seeds);
        } else if (sec.kind === 'traceability-matrix') {
            doc[sec.id] = seeds.filter((seed) => seed.sourceId).map((seed) => ({
                sourceReqId: seed.sourceId,
                targetReqId: seed.id,
                verificationId: '',
                coverageStatus: 'Pending',
                notes: SCAFFOLD_NOTE
            }));
        }
    }

    if (spec.custom) doc.formatSpecSnapshot = spec;
    return { doc: normalizeFormatDoc(doc, spec), seeds };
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
    const docsBySlot = latestBySlot(suite.analyses || suite.documents || []);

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
    const { doc: resultJson, seeds } = buildScaffoldDocument({
        suiteName: suite.name,
        slot,
        spec,
        upstreamReqs: upstreamSources,
        systemBrief: brief
    });

    // Generating a slot again adds a version to the same document rather than a second v1.
    const previous = docsBySlot.get(slot.slotKey) || null;

    const createdAnalysis = await prisma.$transaction(async (tx) => {
        const analysisId = crypto.randomUUID();
        const rootId = previous ? previous.rootId || previous.id : analysisId;
        const buildData = (version) => ({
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
            version,
            rootId,
            ...(previous ? { parentId: previous.id } : {}),
            title: resultJson.projectTitle,
            status: 'COMPLETED',
            resultQuality: 'PARTIAL',
            metadata: {
                trigger: 'suite_node',
                source: 'suite_scaffold',
                scaffold: true,
                suiteId: suite.id,
                suiteSlotKey: slot.slotKey
            }
        });
        const analysis = previous
            ? await createNextVersion(tx, rootId, buildData)
            : await tx.analysis.create({ data: buildData(1) });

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
            const fingerprints = new Map(
                [...new Set(upstreamSources.map((u) => u.upstreamSlotKey))]
                    .map((key) => [key, requirementFingerprints(docsBySlot.get(key).resultJson)])
            );
            const traceData = seeds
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
                        isSuspect: false,
                        upstreamFingerprint: fingerprints.get(up.upstreamSlotKey).get(seed.sourceId) || null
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
        specId: spec.id,
        scaffold: true
    };
}

export async function listSuiteTraces(userId, suiteId) {
    const suite = await assertSuiteAccess(suiteId, userId, 'view');
    return refreshSuspectTraces(suite);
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
    // Clearing a flag accepts the upstream as it reads now, so it is not raised again.
    const accepted = isSuspect ? null : currentFingerprint(suite.analyses || suite.documents || [], trace);
    const updated = await prisma.crossDocRequirementTrace.update({
        where: { id: trace.id },
        data: {
            isSuspect: Boolean(isSuspect),
            ...(isSuspect ? {} : { suspectReason: null }),
            ...(accepted ? { upstreamFingerprint: accepted } : {})
        }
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
