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
import {
    syncSlotTracesBidirectional,
    topologicalSlotOrder
} from './suiteChainService.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { assertSuiteAllowance } from './planService.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertProjectAccess,
    assertTeamAccess,
    invalidateProjectMembersCaches,
    projectAccessWhere
} from '../utils/ownership.js';

/**
 * Suites are a paid feature (see assertSuiteAllowance). The plan that decides is the one the work
 * runs under: the organization, else the owner of a shared team workspace, else the person.
 */
async function assertSuitePlan(userId, { organizationId = null, projectId = null, teamId = null } = {}) {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_PLAN_LIMITS_IN_TEST !== 'true') return;
    let resolvedOrgId = organizationId;
    let resolvedTeamId = teamId;
    if (projectId && typeof prisma.project?.findUnique === 'function') {
        const project = await prisma.project.findUnique({
            where: { id: projectId },
            select: { teamId: true, organizationId: true }
        });
        resolvedOrgId = resolvedOrgId || project?.organizationId || null;
        resolvedTeamId = resolvedTeamId || project?.teamId || null;
    }
    let teamWorkspace = null;
    if (resolvedTeamId && typeof prisma.team?.findUnique === 'function') {
        const team = await prisma.team.findUnique({ where: { id: resolvedTeamId }, select: { ownerId: true, organizationId: true } });
        if (team?.organizationId) resolvedOrgId = resolvedOrgId || team.organizationId;
        else if (team && !resolvedOrgId) teamWorkspace = { ownerId: team.ownerId };
    }
    await assertSuiteAllowance(userId, { organizationId: resolvedOrgId, teamWorkspace });
}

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
    if (suite.projectId) {
        await assertProjectAccess(suite.projectId, userId, minAction === 'create' ? 'EDITOR' : 'VIEWER');
    } else if (suite.teamId) {
        await assertTeamAccess(suite.teamId, userId, minAction === 'create' ? 'EDITOR' : 'VIEWER');
    } else if (suite.createdById && suite.createdById !== userId) {
        const err = new Error('Document suite not found');
        err.statusCode = 404;
        throw err;
    }
    return suite;
}

/** The plan check for writing a suite's documents from outside this service (POST /analyze). */
export async function assertSuiteGenerationAllowed(userId, suite) {
    await assertSuitePlan(userId, { organizationId: suite?.organizationId, projectId: suite?.projectId, teamId: suite?.teamId });
}

export async function listSuites(userId, { organizationId = null, projectId = null, scope = 'all' } = {}) {
    if (organizationId) {
        await assertOrgAccess(organizationId, userId, 'AUDITOR');
    }
    if (projectId) {
        await assertProjectAccess(projectId, userId, 'VIEWER');
    }

    // A listing names the suite and quotes its brief, so it follows project visibility too.
    const where = {
        ...(organizationId
            ? { organizationId }
            : scope === 'personal'
                ? { organizationId: null }
                : {}),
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
    customNodes = null,
    slotOverrides = null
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

    await assertSuitePlan(userId, { organizationId, projectId, teamId });

    const blueprint = await resolveSuiteBlueprint(userId, blueprintId, customNodes);
    const overridesMap = slotOverrides && typeof slotOverrides === 'object' ? slotOverrides : {};
    const nodesJson = blueprint.nodes.map((node) => {
        const override = overridesMap[node.slotKey] || {};
        return {
            slotKey: node.slotKey,
            label: override.label || node.label,
            category: node.category,
            formatId: override.formatId || node.defaultFormatId || 'ieee830',
            templateId: override.templateId !== undefined ? override.templateId : (node.templateId || null),
            upstreamSlots: node.upstreamSlots || [],
            traceRelation: node.traceRelation || 'DERIVES',
            required: node.required !== false,
            status: 'PENDING_NODE',
            analysisId: null
        };
    });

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
    const activeChain = snapshot.chainRun?.status === 'RUNNING';
    const slots = (snapshot.slots || []).map((slot) => {
        const doc = docsBySlot.get(slot.slotKey);
        const slotIsChainState = activeChain && ['QUEUED', 'IN_PROGRESS', 'FAILED', 'BLOCKED'].includes(slot.status)
            && (!doc || (slot.analysisId && doc.id !== slot.analysisId) || doc.status !== 'COMPLETED');
        return {
            ...slot,
            status: slotIsChainState ? slot.status : (doc ? doc.status : (slot.status || 'PENDING_NODE')),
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
        chainRun: snapshot.chainRun || null,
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

/**
 * Enqueue a real AI pipeline Analysis job bound to a suite slot.
 * Upstream suite context is injected automatically by analysisService before ProductOwnerAgent.
 */
export async function enqueueSuiteSlotAnalysis({
    userId,
    suite,
    slot,
    systemBrief = '',
    settings = {},
    previous = null,
    effective = null,
    // One suite run counts as one analysis on a limited plan. The first document charges it; the
    // rest of that run, and the later waves queued by suiteChainService, pass false.
    chargeAllowance = true
}) {
    const resolvedEffective = effective || await resolveEffectiveFormatSpec({
        formatId: slot.formatId || 'ieee830',
        templateId: slot.templateId || undefined,
        userId
    });
    const spec = resolvedEffective.spec;
    const brief = String(systemBrief || suite?.blueprintSnapshot?.systemBrief || suite?.description || suite?.name || '').trim();
    if (!brief) {
        const err = new Error('A system brief or description is required for AI suite generation');
        err.statusCode = 400;
        throw err;
    }

    const slotPrompt = `${brief}\n\n[Suite Specification Target: ${slot.label || slot.slotKey} (${spec.name})]`;
    const { addAnalysisJob } = await import('./queueService.js');
    const jobSettings = {
        ...settings,
        projectName: `${suite.name} (${slot.label || slot.slotKey})`,
        format: spec.id,
        ...(resolvedEffective.templateId ? { templateId: resolvedEffective.templateId } : {}),
        ...(resolvedEffective.templateVersion ? { templateVersion: resolvedEffective.templateVersion } : {}),
        documentCategory: slot.category || resolvedEffective.documentCategory || spec.category || 'SRS',
        ...(suite.organizationId ? { organizationId: suite.organizationId } : {}),
        suiteId: suite.id,
        suiteSlotKey: slot.slotKey,
        ...((resolvedEffective.isCustom || resolvedEffective.templateId) ? { formatSpecSnapshot: spec } : {})
    };

    const job = await addAnalysisJob(
        userId,
        slotPrompt,
        suite.projectId || null,
        jobSettings,
        previous ? previous.id : null,
        previous ? (previous.rootId || previous.id) : null,
        { chargeAllowance }
    );

    return { job, spec, effective: resolvedEffective };
}

export async function generateSuiteNode(userId, suiteId, slotKey, {
    templateId = null,
    formatId = null,
    systemBriefOverride = null,
    mode = 'scaffold',
    modelProvider = null,
    modelName = null
} = {}) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    await assertSuitePlan(userId, { organizationId: suite.organizationId, projectId: suite.projectId, teamId: suite.teamId });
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
    const docsBySlot = latestBySlot(suite.analyses || suite.documents || []);
    const previous = docsBySlot.get(slot.slotKey) || null;
    const brief = systemBriefOverride || snapshot.systemBrief || suite.description || '';

    if (mode === 'ai') {
        const { job } = await enqueueSuiteSlotAnalysis({
            userId,
            suite,
            slot: { ...slot, formatId: spec.id, templateId: effective.templateId || slot.templateId || null },
            systemBrief: brief || suite.name,
            settings: {
                ...(modelProvider ? { modelProvider } : {}),
                ...(modelName ? { modelName } : {})
            },
            previous,
            effective
        });

        const freshSuite = await prisma.analysisSuite.findUnique({ where: { id: suite.id }, select: { blueprintSnapshot: true } }).catch(() => null);
        const currentSnap = freshSuite?.blueprintSnapshot || snapshot;
        const nextSlots = (currentSnap.slots || slots).map((s) => {
            if (s.slotKey !== slotKey) return s;
            const alreadyDone = s.status === 'COMPLETED' && s.analysisId === job.id;
            return {
                ...s,
                status: alreadyDone ? 'COMPLETED' : (job.status === 'FAILED' ? 'FAILED' : 'IN_PROGRESS'),
                analysisId: job.id,
                formatId: spec.id,
                ...(effective.templateId ? { templateId: effective.templateId } : {})
            };
        });
        await prisma.analysisSuite.update({
            where: { id: suite.id },
            data: { blueprintSnapshot: { ...currentSnap, slots: nextSlots } }
        });

        if (suite.organizationId) {
            await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_NODE_GENERATED', {
                suiteId: suite.id,
                slotKey,
                analysisId: job.id,
                mode: 'ai'
            }, 'analysis', job.id);
        }

        return {
            analysis: job,
            jobId: job.id,
            slotKey,
            specId: spec.id,
            scaffold: false,
            queued: job.status !== 'COMPLETED'
        };
    }

    // Collect upstream requirements from generated upstream suite slots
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

    const { doc: resultJson, seeds } = buildScaffoldDocument({
        suiteName: suite.name,
        slot,
        spec,
        upstreamReqs: upstreamSources,
        systemBrief: brief
    });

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

    if (suite.projectId) {
        await invalidateProjectMembersCaches(suite.projectId, userId);
    }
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

/**
 * Generate all remaining (or all requested) slots of an existing suite respecting its DAG dependencies.
 * In `ai` mode, root/unblocked slots start immediately and downstream waves queue automatically upon completion.
 */
export async function generateAllRemainingNodes(userId, suiteId, {
    mode = 'ai',
    systemBriefOverride = null,
    modelProvider = null,
    modelName = null,
    overwriteCompleted = false,
    slotKeys = null
} = {}) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    await assertSuitePlan(userId, { organizationId: suite.organizationId, projectId: suite.projectId, teamId: suite.teamId });
    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const orderedSlots = topologicalSlotOrder(snapshot.slots || []);
    const docsBySlot = latestBySlot(suite.analyses || suite.documents || []);
    const filterSet = Array.isArray(slotKeys) && slotKeys.length > 0 ? new Set(slotKeys) : null;

    const targetSlots = orderedSlots.filter((slot) => {
        if (filterSet && !filterSet.has(slot.slotKey)) return false;
        if (overwriteCompleted) return true;
        const doc = docsBySlot.get(slot.slotKey);
        return !(doc && doc.status === 'COMPLETED' && slot.status === 'COMPLETED');
    });

    if (targetSlots.length === 0) {
        return { suite: await getSuite(userId, suite.id), queuedJobs: [], generatedSlots: [], mode };
    }

    const brief = String(systemBriefOverride || snapshot.systemBrief || suite.description || suite.name || '').trim();
    if (mode === 'scaffold') {
        const generatedSlots = [];
        for (const slot of targetSlots) {
            const gen = await generateSuiteNode(userId, suite.id, slot.slotKey, {
                mode: 'scaffold',
                systemBriefOverride: brief
            });
            generatedSlots.push(gen);
        }
        return {
            suite: await getSuite(userId, suite.id),
            generatedSlots,
            queuedJobs: [],
            mode: 'scaffold'
        };
    }

    if (brief.length < 3) {
        const err = new Error('A system brief is required to generate suite documents with AI');
        err.statusCode = 400;
        throw err;
    }

    if (process.env.MOCK_AI !== 'true') {
        const { resolveProviderKey } = await import('./providers/providerKeyService.js');
        try {
            await resolveProviderKey(userId, modelProvider, modelName, {
                organizationId: suite.organizationId || null
            });
        } catch (keyErr) {
            keyErr.statusCode ||= 400;
            throw keyErr;
        }
    }

    const targetSet = new Set(targetSlots.map((s) => s.slotKey));
    const satisfiedBefore = new Set(
        orderedSlots
            .filter((s) => !targetSet.has(s.slotKey) && (docsBySlot.get(s.slotKey)?.status === 'COMPLETED' || s.status === 'COMPLETED'))
            .map((s) => s.slotKey)
    );

    const waveZero = [];
    const nextSlots = (snapshot.slots || []).map((s) => {
        if (!targetSet.has(s.slotKey)) return s;
        const readyNow = (s.upstreamSlots || []).every((up) => satisfiedBefore.has(up));
        if (readyNow) {
            waveZero.push(s);
            return { ...s, status: 'IN_PROGRESS', error: undefined };
        }
        return { ...s, status: 'QUEUED', error: undefined };
    });

    const chainRun = {
        id: crypto.randomUUID(),
        status: 'RUNNING',
        mode: 'ai',
        userId,
        systemBrief: brief,
        settings: {
            ...(modelProvider ? { modelProvider } : {}),
            ...(modelName ? { modelName } : {})
        },
        targetSlotKeys: targetSlots.map((s) => s.slotKey),
        startedAt: new Date().toISOString()
    };

    const updatedSuite = await prisma.analysisSuite.update({
        where: { id: suite.id },
        data: {
            blueprintSnapshot: {
                ...snapshot,
                systemBrief: snapshot.systemBrief || brief,
                slots: nextSlots,
                chainRun
            }
        }
    });

    const queuedJobs = [];
    for (const [waveIndex, slot] of waveZero.entries()) {
        const previous = docsBySlot.get(slot.slotKey) || null;
        try {
            const { job } = await enqueueSuiteSlotAnalysis({
                chargeAllowance: waveIndex === 0,
                userId,
                suite: { ...suite, blueprintSnapshot: updatedSuite.blueprintSnapshot || { ...snapshot, slots: nextSlots, chainRun } },
                slot,
                systemBrief: brief,
                settings: chainRun.settings,
                previous
            });
            queuedJobs.push({ slotKey: slot.slotKey, jobId: job.id, status: job.status });

            // Save analysisId onto the slot without reverting an immediate completion
            const fresh = await prisma.analysisSuite.findUnique({ where: { id: suite.id }, select: { blueprintSnapshot: true } }).catch(() => null);
            const curSnap = fresh?.blueprintSnapshot || {};
            if (Array.isArray(curSnap.slots)) {
                await prisma.analysisSuite.update({
                    where: { id: suite.id },
                    data: {
                        blueprintSnapshot: {
                            ...curSnap,
                            slots: curSnap.slots.map((s) => (s.slotKey === slot.slotKey && !s.analysisId ? { ...s, analysisId: job.id } : s))
                        }
                    }
                }).catch(() => {});
            }
        } catch (err) {
            const { syncFailedAnalysisWithSuite } = await import('./suiteChainService.js');
            await syncFailedAnalysisWithSuite({
                suiteId: suite.id,
                slotKey: slot.slotKey,
                reason: err.message || 'Failed to queue slot analysis'
            }).catch(() => {});
            throw err;
        }
    }

    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_CHAIN_STARTED', {
            suiteId: suite.id,
            targetSlotKeys: chainRun.targetSlotKeys,
            waveZero: waveZero.map((s) => s.slotKey)
        }, 'analysis_suite', suite.id);
    }

    return {
        suite: await getSuite(userId, suite.id),
        queuedJobs,
        generatedSlots: [],
        mode: 'ai'
    };
}

/**
 * Create a new interconnected suite from a single brief/input and start generating all DAG nodes.
 */
export async function generateSuiteChain(userId, {
    name,
    description = null,
    blueprintId = 'urs-frs-dsw',
    customNodes = null,
    slotOverrides = null,
    organizationId = null,
    projectId = null,
    teamId = null,
    systemBrief = '',
    mode = 'ai',
    modelProvider = null,
    modelName = null
}) {
    const createdSuite = await createSuite(userId, {
        name,
        description,
        blueprintId,
        organizationId,
        projectId,
        teamId,
        systemBrief,
        customNodes,
        slotOverrides
    });

    return generateAllRemainingNodes(userId, createdSuite.id, {
        mode,
        systemBriefOverride: systemBrief,
        modelProvider,
        modelName,
        overwriteCompleted: true
    });
}

/**
 * Derive an interconnected suite from an existing standalone completed Analysis (or attach it to a
 * chosen blueprint slot) and optionally auto-generate all downstream suite documents.
 */
export async function createSuiteFromAnalysis(userId, analysisId, {
    name = null,
    description = null,
    blueprintId = 'urs-frs-dsw',
    customNodes = null,
    sourceSlotKey = null,
    autoGenerateRemaining = false,
    mode = 'ai',
    modelProvider = null,
    modelName = null,
    systemBrief = null
} = {}) {
    const { assertAnalysisAccess } = await import('../utils/ownership.js');
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    if (!analysis?.resultJson || (analysis.status && !['COMPLETED', 'PARTIAL'].includes(analysis.status))) {
        const err = new Error('Complete the specification before creating a connected suite from it');
        err.statusCode = 400;
        throw err;
    }

    let project = null;
    if (analysis.projectId && typeof prisma.project?.findUnique === 'function') {
        project = await prisma.project.findUnique({
            where: { id: analysis.projectId },
            select: { id: true, name: true, teamId: true, organizationId: true, team: { select: { organizationId: true } } }
        });
    }
    const organizationId = project?.organizationId || project?.team?.organizationId || null;
    const teamId = project?.teamId || null;

    const blueprint = await resolveSuiteBlueprint(userId, blueprintId, customNodes);
    const analysisFormatId = analysis.resultJson?.formatId || null;
    const matchedSlot = (sourceSlotKey && blueprint.nodes.find((n) => n.slotKey === sourceSlotKey))
        || blueprint.nodes.find((n) => analysisFormatId && n.defaultFormatId === analysisFormatId)
        || blueprint.nodes.find((n) => analysis.documentCategory && n.category === analysis.documentCategory)
        || blueprint.nodes[0];

    if (!matchedSlot) {
        const err = new Error('Selected blueprint has no valid target slot');
        err.statusCode = 400;
        throw err;
    }

    const derivedBrief = String(systemBrief || analysis.inputText || analysis.title || '').trim();
    const suiteName = String(name || `${analysis.title || 'Specification'} Suite`).trim();
    const createdSuite = await createSuite(userId, {
        name: suiteName,
        description: description || `Derived from "${analysis.title || 'Specification'}"`,
        blueprintId,
        organizationId,
        projectId: analysis.projectId || null,
        teamId,
        systemBrief: derivedBrief,
        customNodes
    });

    const suiteAfterAttach = await attachAnalysisToSuiteSlot(userId, createdSuite.id, matchedSlot.slotKey, {
        analysisId: analysis.id
    });

    if (autoGenerateRemaining) {
        const chainResult = await generateAllRemainingNodes(userId, createdSuite.id, {
            mode,
            systemBriefOverride: derivedBrief,
            modelProvider,
            modelName
        });
        return { ...chainResult, attachedSlotKey: matchedSlot.slotKey };
    }

    return {
        suite: suiteAfterAttach,
        attachedSlotKey: matchedSlot.slotKey,
        queuedJobs: [],
        generatedSlots: []
    };
}

/**
 * Attach an existing standalone or cross-project specification into a suite slot and automatically
 * build cross-document requirement trace links with neighboring upstream/downstream suite docs.
 */
export async function attachAnalysisToSuiteSlot(userId, suiteId, slotKey, { analysisId }) {
    const { assertAnalysisAccess } = await import('../utils/ownership.js');
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    if (!analysis?.resultJson || (analysis.status && !['COMPLETED', 'PARTIAL'].includes(analysis.status))) {
        const err = new Error('Only completed or draft-populated specifications can be linked to a suite slot');
        err.statusCode = 400;
        throw err;
    }

    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slots = snapshot.slots || [];
    const slot = slots.find((s) => s.slotKey === slotKey);
    if (!slot) {
        const err = new Error(`Suite slot '${slotKey}' not found`);
        err.statusCode = 404;
        throw err;
    }

    // Tenant boundary check: org suites can only attach docs in the same organization
    if (analysis.projectId && typeof prisma.project?.findUnique === 'function') {
        const docProj = await prisma.project.findUnique({
            where: { id: analysis.projectId },
            select: { organizationId: true, team: { select: { organizationId: true } } }
        });
        const docOrgId = docProj?.organizationId || docProj?.team?.organizationId || null;
        if ((suite.organizationId || null) !== docOrgId) {
            const err = new Error('Cannot attach a document from a different workspace/organization');
            err.statusCode = 403;
            throw err;
        }
    } else if (suite.organizationId) {
        const err = new Error('Cannot attach a personal document to an organization suite');
        err.statusCode = 403;
        throw err;
    }

    const attached = await prisma.analysis.update({
        where: { id: analysis.id },
        data: {
            suiteId: suite.id,
            suiteSlotKey: slotKey,
            ...(!analysis.documentCategory && slot.category ? { documentCategory: slot.category } : {})
        }
    });

    const nextSlots = slots.map((s) =>
        s.slotKey === slotKey
            ? {
                ...s,
                status: attached.status || 'COMPLETED',
                analysisId: attached.id,
                formatId: attached.resultJson?.formatId || s.formatId,
                error: undefined
            }
            : s
    );

    const updatedSuite = await prisma.analysisSuite.update({
        where: { id: suite.id },
        data: {
            blueprintSnapshot: {
                ...snapshot,
                slots: nextSlots
            }
        }
    });

    await syncSlotTracesBidirectional({
        suite: { ...suite, blueprintSnapshot: updatedSuite.blueprintSnapshot || { ...snapshot, slots: nextSlots } },
        slotKey,
        targetAnalysis: { ...analysis, suiteId: suite.id, suiteSlotKey: slotKey }
    });

    if (suite.projectId) {
        await invalidateProjectMembersCaches(suite.projectId, userId);
    }
    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_NODE_ATTACHED', {
            suiteId: suite.id,
            slotKey,
            analysisId: analysis.id
        }, 'analysis', analysis.id);
    }

    return getSuite(userId, suite.id);
}

/**
 * Create a manual CrossDocRequirementTrace link inside a suite.
 */
export async function createManualSuiteTrace(userId, suiteId, {
    upstreamAnalysisId,
    upstreamReqId,
    downstreamAnalysisId,
    downstreamReqId,
    relationType = 'DERIVES'
}) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    const docs = suite.analyses || suite.documents || [];
    const upDoc = docs.find((d) => d.id === upstreamAnalysisId);
    const downDoc = docs.find((d) => d.id === downstreamAnalysisId);
    if (!upDoc || !downDoc) {
        const err = new Error('Both upstream and downstream documents must belong to this suite');
        err.statusCode = 400;
        throw err;
    }
    if (upstreamAnalysisId === downstreamAnalysisId && upstreamReqId === downstreamReqId) {
        const err = new Error('Cannot trace a requirement directly to itself');
        err.statusCode = 400;
        throw err;
    }

    const fingerprints = upDoc.resultJson ? requirementFingerprints(upDoc.resultJson) : new Map();
    const upstreamFingerprint = fingerprints.get(upstreamReqId) || null;

    let created;
    try {
        created = await prisma.crossDocRequirementTrace.create({
            data: {
                suiteId: suite.id,
                upstreamAnalysisId,
                upstreamReqId: String(upstreamReqId).trim(),
                downstreamAnalysisId,
                downstreamReqId: String(downstreamReqId).trim(),
                relationType,
                isSuspect: false,
                upstreamFingerprint
            }
        });
    } catch (err) {
        if (err?.code === 'P2002') {
            const conflict = new Error('This cross-document traceability link already exists');
            conflict.statusCode = 409;
            throw conflict;
        }
        throw err;
    }

    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_TRACE_CREATED', {
            suiteId: suite.id,
            traceId: created.id,
            upstreamReqId,
            downstreamReqId,
            relationType
        }, 'cross_doc_trace', created.id);
    }

    return created;
}

/**
 * Delete a CrossDocRequirementTrace link inside a suite.
 */
export async function deleteManualSuiteTrace(userId, suiteId, traceId) {
    const suite = await assertSuiteAccess(suiteId, userId, 'create');
    const trace = await prisma.crossDocRequirementTrace.findFirst({
        where: { id: traceId, suiteId: suite.id }
    });
    if (!trace) {
        const err = new Error('Trace link not found in this suite');
        err.statusCode = 404;
        throw err;
    }

    await prisma.crossDocRequirementTrace.delete({ where: { id: trace.id } });
    if (suite.organizationId) {
        await auditOrgAction(userId, suite.organizationId, 'ORG_SUITE_TRACE_DELETED', {
            suiteId: suite.id,
            traceId: trace.id
        }, 'cross_doc_trace', trace.id);
    }
    return { deleted: true, traceId: trace.id };
}

/**
 * Re-align a downstream suite node against suspect upstream changes, creating a new revision
 * seeded with the exact updated upstream requirement deltas.
 */
export async function syncSuspectSuiteNode(userId, suiteId, slotKey, {
    mode = 'ai',
    modelProvider = null,
    modelName = null,
    guidance = null
} = {}) {
    const suite = await getSuite(userId, suiteId);
    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slot = (suite.slots || []).find((s) => s.slotKey === slotKey);
    if (!slot) {
        const err = new Error(`Suite slot '${slotKey}' not found`);
        err.statusCode = 404;
        throw err;
    }

    const suspectTraces = (suite.traces || []).filter(
        (t) => t.isSuspect && slot.analysisId && t.downstreamAnalysisId === slot.analysisId
    );
    const upstreamChanges = suspectTraces.map((t) =>
        `- ${t.upstreamReqId} -> ${t.downstreamReqId} (${t.suspectReason || 'upstream updated'})`
    );

    const baseBrief = String(snapshot.systemBrief || suite.description || suite.name || '').trim();
    const deltaHeader = upstreamChanges.length > 0
        ? `[SUSPECT DRIFT SYNC DIRECTIVE]\nUpdate ${slot.label} to reconcile these changed upstream requirements:\n${upstreamChanges.join('\n')}${guidance ? `\nAdditional Reviewer Guidance: ${guidance}` : ''}\n\n`
        : (guidance ? `[REVISION DIRECTIVE]\n${guidance}\n\n` : '');

    return generateSuiteNode(userId, suite.id, slotKey, {
        mode,
        systemBriefOverride: `${deltaHeader}${baseBrief}`,
        modelProvider,
        modelName
    });
}

export const SYSTEM_BLUEPRINT_META = Object.freeze(
    BUILTIN_SUITE_BLUEPRINTS.map((b) => ({
        ...b,
        defaultFormatSpec: getFormat(b.nodes[0]?.defaultFormatId || 'ieee830')
    }))
);
