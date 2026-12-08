import crypto from 'crypto';
import prisma from '../config/prisma.js';
import { resolveFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { hasMinimumOrgRole, assertAnalysisAccess, assertAnalysisCapability, resolveOrgAccess } from '../utils/ownership.js';

const TRACE_STATUS_MAP = Object.freeze({
    verified: 'VERIFIED',
    partial: 'PARTIAL',
    proposed: 'PROPOSED',
    failed: 'FAILED',
    pending: 'PENDING',
    VERIFIED: 'VERIFIED',
    PARTIAL: 'PARTIAL',
    PROPOSED: 'PROPOSED',
    FAILED: 'FAILED',
    PENDING: 'PENDING'
});

const stableJsonHash = (value) => {
    const normalize = (v) => {
        if (Array.isArray(v)) return v.map(normalize);
        if (!v || typeof v !== 'object') return v;
        return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalize(v[k])]));
    };
    return crypto.createHash('sha256').update(JSON.stringify(normalize(value ?? {}))).digest('hex');
};

async function writeAuditLogSafe(client, { userId, action, resource, resourceId, metadata }) {
    if (typeof client?.auditLog?.create !== 'function') return;
    await client.auditLog.create({
        data: { userId, action, resource, resourceId, status: 'success', metadata }
    }).catch(() => {});
}

function lockAnalysisRow(tx, analysisId) {
    return tx.$queryRaw`SELECT id FROM "Analysis" WHERE id = ${analysisId} FOR UPDATE`;
}

/**
 * Fetch current baseline state + immutable audit events for an analysis (VIEWER+).
 */
export async function getBaselineForAnalysis({ analysisId, userId, client = prisma }) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const baseline = typeof client.analysisBaseline?.findUnique === 'function'
        ? await client.analysisBaseline.findUnique({
            where: { analysisId },
            include: {
                events: { orderBy: { createdAt: 'asc' } }
            }
        })
        : null;

    const currentHash = stableJsonHash(analysis.resultJson);
    const links = typeof client.requirementLink?.findMany === 'function'
        ? await client.requirementLink.findMany({
            where: { analysisId },
            orderBy: [{ reqId: 'asc' }, { filePath: 'asc' }]
        })
        : [];

    return {
        analysisId,
        projectId: analysis.projectId || null,
        version: analysis.version,
        analysisUpdatedAt: analysis.updatedAt ? new Date(analysis.updatedAt).toISOString() : null,
        state: baseline?.state || 'DRAFT',
        baselineId: baseline?.id || null,
        submittedById: baseline?.submittedById || null,
        reviewedById: baseline?.reviewedById || null,
        approvedAt: baseline?.approvedAt || null,
        notes: baseline?.notes || null,
        contentHash: baseline?.contentHash || currentHash,
        hashMatchesCurrent: baseline?.contentHash ? baseline.contentHash === currentHash : true,
        events: baseline?.events || [],
        requirementLinks: links
    };
}

/**
 * Submit a COMPLETED analysis draft for formal baseline review (EDITOR+).
 */
export async function submitBaselineForReview({ analysisId, userId, notes = null, client = prisma }) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    if (analysis.status !== 'COMPLETED') {
        const error = new Error('Only COMPLETED analyses can be submitted for baseline sign-off.');
        error.statusCode = 400;
        error.code = 'ANALYSIS_NOT_COMPLETED';
        throw error;
    }

    return client.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
            await lockAnalysisRow(tx, analysisId);
        }
        const lockedAnalysis = typeof tx.analysis?.findUnique === 'function'
            ? await tx.analysis.findUnique({ where: { id: analysisId }, select: { resultJson: true, status: true, version: true, projectId: true } })
            : null;
        const effectiveAnalysis = lockedAnalysis || analysis;
        if (effectiveAnalysis.status !== 'COMPLETED') {
            const error = new Error('Only COMPLETED analyses can be submitted for baseline sign-off.');
            error.statusCode = 400;
            error.code = 'ANALYSIS_NOT_COMPLETED';
            throw error;
        }
        const contentHash = stableJsonHash(effectiveAnalysis.resultJson);

        const existing = await tx.analysisBaseline.findUnique({ where: { analysisId } });
        if (existing?.state === 'APPROVED') {
            const error = new Error('Baseline is already APPROVED. Create a new version before editing or re-submitting.');
            error.statusCode = 409;
            error.code = 'BASELINE_APPROVED';
            throw error;
        }
        const fromState = existing?.state || 'DRAFT';
        let baseline;
        if (existing) {
            if (typeof tx.analysisBaseline?.updateMany === 'function') {
                const updatedCount = await tx.analysisBaseline.updateMany({
                    where: { id: existing.id, state: fromState },
                    data: {
                        state: 'IN_REVIEW',
                        submittedById: userId,
                        notes: notes || existing.notes,
                        contentHash,
                        version: effectiveAnalysis.version
                    }
                });
                if (updatedCount?.count === 0) {
                    const error = new Error('Baseline state changed concurrently. Refresh and retry.');
                    error.statusCode = 409;
                    error.code = 'BASELINE_APPROVED';
                    throw error;
                }
                baseline = await tx.analysisBaseline.findUnique({ where: { id: existing.id } });
            } else {
                baseline = await tx.analysisBaseline.update({
                    where: { id: existing.id },
                    data: {
                        state: 'IN_REVIEW',
                        submittedById: userId,
                        notes: notes || existing.notes,
                        contentHash,
                        version: effectiveAnalysis.version
                    }
                });
            }
        } else {
            baseline = await tx.analysisBaseline.create({
                data: {
                    analysisId,
                    projectId: effectiveAnalysis.projectId || null,
                    version: effectiveAnalysis.version,
                    state: 'IN_REVIEW',
                    submittedById: userId,
                    notes,
                    contentHash
                }
            });
        }

        const event = await tx.baselineAuditEvent.create({
            data: {
                baselineId: baseline.id,
                actorId: userId,
                action: 'SUBMITTED',
                fromState,
                toState: 'IN_REVIEW',
                notes
            }
        });

        await writeAuditLogSafe(tx, {
            userId,
            action: 'BASELINE_SUBMITTED',
            resource: 'analysis',
            resourceId: analysisId,
            metadata: { baselineId: baseline.id, version: effectiveAnalysis.version, contentHash }
        });

        return { baseline, event };
    });
}

/** What the organization's baseline policy says about this caller and this document. */
async function resolveOrgApprovalPolicy(analysis, userId, client) {
    const organizationId = analysis.project?.organizationId || analysis.project?.team?.organizationId || analysis.organizationId || null;
    if (!organizationId) return null;

    const org = await resolveOrgAccess(organizationId, userId, client);
    const category = analysis.documentCategory || 'SRS';
    const requiredRole = org?.organization?.policies?.baselineRulesByCategory?.[category]?.requiredApproverRole || 'APPROVER';
    const meetsMinimum = Boolean(org) && hasMinimumOrgRole(org.role, requiredRole);
    return {
        category,
        requiredRole,
        meetsMinimum,
        // Enough to review without project finalize rights: the named role itself, or an approving
        // role above it. Rank alone would hand STANDARDS_ARCHITECT the APPROVER's sign-off.
        grantsReview: meetsMinimum && (org.role === requiredRole || Boolean(org.capabilities?.canApproveBaselines))
    };
}

/**
 * Review rights come from project `canFinalize` (OWNER or Team ADMIN) or, for a document the
 * caller can already see, from the organization's baseline policy.
 */
async function assertBaselineReviewer(analysisId, userId, client) {
    try {
        return await assertAnalysisCapability(analysisId, userId, 'canFinalize');
    } catch (denial) {
        if (denial.statusCode !== 403) throw denial;
        const access = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
        const policy = await resolveOrgApprovalPolicy(access.analysis, userId, client);
        if (!policy?.grantsReview) throw denial;
        return access;
    }
}

/**
 * Approve, request changes on, or reopen a baseline.
 */
export async function reviewBaseline({ analysisId, userId, decision, notes = null, expectedContentHash = null, client = prisma }) {
    const { analysis } = await assertBaselineReviewer(analysisId, userId, client);
    if (analysis.status !== 'COMPLETED') {
        const error = new Error('Only COMPLETED analyses can be reviewed for baseline sign-off.');
        error.statusCode = 400;
        error.code = 'ANALYSIS_NOT_COMPLETED';
        throw error;
    }
    const normalizedDecision = String(decision || '').toUpperCase();
    if (!['APPROVE', 'REQUEST_CHANGES', 'REOPEN'].includes(normalizedDecision)) {
        const error = new Error('decision must be APPROVE, REQUEST_CHANGES, or REOPEN');
        error.statusCode = 400;
        throw error;
    }
    if (normalizedDecision === 'APPROVE') {
        const policy = await resolveOrgApprovalPolicy(analysis, userId, client);
        if (policy && !policy.meetsMinimum) {
            const error = new Error(`Organization baseline policy requires ${policy.requiredRole} role to approve ${policy.category} documents.`);
            error.statusCode = 403;
            error.code = 'ORG_APPROVAL_POLICY_DENIED';
            throw error;
        }
    }

    return client.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
            await lockAnalysisRow(tx, analysisId);
        }
        const lockedAnalysis = typeof tx.analysis?.findUnique === 'function'
            ? await tx.analysis.findUnique({ where: { id: analysisId }, select: { resultJson: true, status: true } })
            : null;
        const effectiveResultJson = lockedAnalysis?.resultJson ?? analysis.resultJson;
        const effectiveStatus = lockedAnalysis?.status ?? analysis.status;
        if (effectiveStatus !== 'COMPLETED') {
            const error = new Error('Only COMPLETED analyses can be reviewed for baseline sign-off.');
            error.statusCode = 400;
            error.code = 'ANALYSIS_NOT_COMPLETED';
            throw error;
        }
        const currentHash = stableJsonHash(effectiveResultJson);

        const existing = await tx.analysisBaseline.findUnique({ where: { analysisId } });
        if (!existing) {
            const error = new Error('Baseline must be submitted for review before it can be reviewed or approved.');
            error.statusCode = 400;
            throw error;
        }

        const fromState = existing.state;
        if (normalizedDecision === 'REOPEN') {
            if (fromState !== 'APPROVED' && fromState !== 'IN_REVIEW') {
                const error = new Error(`Cannot reopen baseline from state ${fromState}.`);
                error.statusCode = 409;
                throw error;
            }
        } else {
            if (fromState === 'APPROVED') {
                const error = new Error('Baseline is already APPROVED.');
                error.statusCode = 409;
                error.code = 'BASELINE_APPROVED';
                throw error;
            }
            if (fromState !== 'IN_REVIEW') {
                const error = new Error('Baseline must be in IN_REVIEW state before review decision.');
                error.statusCode = 409;
                throw error;
            }
            if (normalizedDecision === 'APPROVE' && existing.contentHash && (!expectedContentHash || existing.contentHash !== expectedContentHash)) {
                const error = new Error(
                    expectedContentHash
                        ? 'Submitted baseline revision changed since you opened it. Refresh to review the latest submission before approving.'
                        : 'expectedContentHash is required to approve a submitted baseline revision.'
                );
                error.statusCode = 409;
                error.code = 'BASELINE_STALE';
                throw error;
            }
            if (normalizedDecision === 'APPROVE' && existing.contentHash && existing.contentHash !== currentHash) {
                const error = new Error('Analysis content changed after submission. Re-submit the latest revision for review before approving.');
                error.statusCode = 409;
                error.code = 'BASELINE_STALE';
                throw error;
            }
        }

        const toState = normalizedDecision === 'APPROVE' ? 'APPROVED' : 'DRAFT';
        const action = normalizedDecision === 'APPROVE'
            ? 'APPROVED'
            : normalizedDecision === 'REOPEN' ? 'REOPENED' : 'CHANGES_REQUESTED';

        if (typeof tx.analysisBaseline?.updateMany === 'function') {
            const updatedCount = await tx.analysisBaseline.updateMany({
                where: { id: existing.id, state: fromState },
                data: {
                    state: toState,
                    reviewedById: userId,
                    approvedAt: toState === 'APPROVED' ? new Date() : null,
                    notes: notes ?? existing.notes
                }
            });
            if (updatedCount?.count === 0) {
                const error = new Error('Baseline state changed concurrently. Refresh and retry.');
                error.statusCode = 409;
                throw error;
            }
        }
        const baseline = typeof tx.analysisBaseline?.updateMany === 'function'
            ? await tx.analysisBaseline.findUnique({ where: { id: existing.id } })
            : await tx.analysisBaseline.update({
                where: { id: existing.id },
                data: {
                    state: toState,
                    reviewedById: userId,
                    approvedAt: toState === 'APPROVED' ? new Date() : null,
                    notes: notes ?? existing.notes
                }
            });

        const event = await tx.baselineAuditEvent.create({
            data: {
                baselineId: baseline.id,
                actorId: userId,
                action,
                fromState,
                toState,
                notes
            }
        });

        await writeAuditLogSafe(tx, {
            userId,
            action: `BASELINE_${action}`,
            resource: 'analysis',
            resourceId: analysisId,
            metadata: { baselineId: baseline.id, fromState, toState, contentHash: existing.contentHash || currentHash }
        });

        return { baseline, event };
    });
}

/**
 * Guard preventing silent in-place edits of an APPROVED baseline.
 */
export async function assertBaselineEditableInPlace(analysisId, client = prisma) {
    if (typeof client?.analysisBaseline?.findUnique !== 'function') return;
    const baseline = await client.analysisBaseline.findUnique({
        where: { analysisId },
        select: { state: true }
    });
    if (baseline?.state === 'APPROVED') {
        const error = new Error('Approved baselines are immutable. Create a new analysis version or reopen the baseline before editing.');
        error.statusCode = 409;
        error.code = 'BASELINE_APPROVED';
        throw error;
    }
}

/**
 * Normalize `metadata.cliTraceability` (written by `sra push` or MCP) into relational `RequirementLink` rows.
 */
export async function syncNormalizedRequirementLinks({ analysisId, projectId = null, traceability, client = prisma }) {
    if (!traceability || !Array.isArray(traceability.groups) || typeof client?.requirementLink?.upsert !== 'function') {
        return { synced: 0 };
    }

    const analysis = typeof client?.analysis?.findUnique === 'function'
        ? await client.analysis.findUnique({ where: { id: analysisId }, select: { resultJson: true, projectId: true } })
        : null;
    const canonical = analysis?.resultJson
        ? extractCanonicalRequirements(analysis.resultJson, resolveFormatSpec(analysis.resultJson))
        : [];
    const reqByGroupName = new Map();
    for (const r of canonical) {
        const arr = reqByGroupName.get(r.groupName) || [];
        arr.push(r.reqId);
        reqByGroupName.set(r.groupName, arr);
    }

    const canBatch = typeof client.requirementLink?.createMany === 'function'
        && typeof client.requirementLink?.updateMany === 'function'
        && typeof client.requirementLink?.findMany === 'function';

    const existingRows = typeof client.requirementLink?.findMany === 'function'
        ? await client.requirementLink.findMany({
            where: canBatch ? { analysisId } : { analysisId, evidenceType: 'mcp-agent' },
            select: { id: true, reqId: true, filePath: true, evidenceType: true, lastCheckedAt: true }
        }).catch(() => [])
        : [];
    const existingByKey = new Map();
    const existingCliByKey = new Map();
    for (const r of existingRows) {
        const key = `${r.reqId}\u0000${r.filePath}`;
        if (r.evidenceType === 'mcp-agent' || (!canBatch && !r.evidenceType)) existingByKey.set(key, r);
        if (r.evidenceType === 'cli-check') existingCliByKey.set(key, r);
    }
    const cliTs = traceability.generatedAt || traceability.updatedAt || null;
    const cliCheckedMs = cliTs ? new Date(cliTs).getTime() : 0;

    let synced = 0;
    const desiredKeys = new Set();
    const desiredRows = [];
    const targetProjectId = projectId ?? analysis?.projectId ?? null;
    const now = new Date();
    for (const group of traceability.groups) {
        const files = Array.isArray(group.verification_files) ? group.verification_files : [];
        const status = TRACE_STATUS_MAP[group.status] || 'PENDING';
        const explicitReqIds = Array.isArray(group.requirements) && group.requirements.length > 0
            ? group.requirements.map((r) => r.reqId || r.id).filter(Boolean)
            : (reqByGroupName.get(group.name) || (group.id ? [group.id] : []));

        for (const reqId of explicitReqIds) {
            for (const filePath of files) {
                if (!filePath || typeof filePath !== 'string') continue;
                const key = `${reqId}\u0000${filePath}`;
                const mcpRow = existingByKey.get(key);
                const existingMcpTime = mcpRow ? (mcpRow.lastCheckedAt ? new Date(mcpRow.lastCheckedAt).getTime() : 0) : undefined;
                if (existingMcpTime !== undefined && existingMcpTime >= cliCheckedMs) {
                    continue;
                }
                if (!desiredKeys.has(key)) {
                    desiredKeys.add(key);
                    desiredRows.push({
                        key,
                        reqId,
                        filePath,
                        status,
                        existingId: mcpRow?.id || existingCliByKey.get(key)?.id || null
                    });
                }
            }
        }
    }

    if (canBatch) {
        const removedCliIds = [];
        for (const [key, row] of existingCliByKey.entries()) {
            if (!desiredKeys.has(key) && row.id) removedCliIds.push(row.id);
        }
        if (typeof client.requirementLink?.deleteMany === 'function' && removedCliIds.length > 0) {
            await client.requirementLink.deleteMany({ where: { id: { in: removedCliIds } } });
        }

        const toCreate = [];
        const updateIdsByStatus = new Map();
        for (const row of desiredRows) {
            if (row.existingId) {
                const list = updateIdsByStatus.get(row.status) || [];
                list.push(row.existingId);
                updateIdsByStatus.set(row.status, list);
            } else {
                toCreate.push({
                    analysisId,
                    projectId: targetProjectId,
                    reqId: row.reqId,
                    filePath: row.filePath,
                    status: row.status,
                    evidenceType: 'cli-check',
                    lastCheckedAt: now
                });
            }
            synced += 1;
        }
        for (const [status, ids] of updateIdsByStatus.entries()) {
            await client.requirementLink.updateMany({
                where: { id: { in: ids } },
                data: { projectId: targetProjectId, status, evidenceType: 'cli-check', lastCheckedAt: now }
            });
        }
        if (toCreate.length > 0) {
            await client.requirementLink.createMany({ data: toCreate, skipDuplicates: true });
        }
        return { synced };
    }

    const desiredPairs = [];
    for (const row of desiredRows) {
        desiredPairs.push({ reqId: row.reqId, filePath: row.filePath });
        await client.requirementLink.upsert({
            where: { analysisId_reqId_filePath: { analysisId, reqId: row.reqId, filePath: row.filePath } },
            create: {
                analysisId,
                projectId: targetProjectId,
                reqId: row.reqId,
                filePath: row.filePath,
                status: row.status,
                evidenceType: 'cli-check',
                lastCheckedAt: now
            },
            update: {
                projectId: targetProjectId,
                status: row.status,
                evidenceType: 'cli-check',
                lastCheckedAt: now
            }
        });
        synced += 1;
    }

    if (typeof client.requirementLink?.deleteMany === 'function') {
        await client.requirementLink.deleteMany({
            where: desiredPairs.length > 0
                ? { analysisId, evidenceType: 'cli-check', NOT: { OR: desiredPairs } }
                : { analysisId, evidenceType: 'cli-check' }
        });
    }

    return { synced };
}

/**
 * Link-level idempotent upsert for MCP agents and CLI tools so recording individual
 * requirement links never clobbers `metadata.cliTraceability` with unrelated CWD state.
 */
export async function upsertRequirementLinksForAnalysis({
    analysisId,
    userId,
    links = [],
    evidenceType = 'mcp-agent',
    client = prisma
}) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    const cleanLinks = Array.isArray(links) ? links : [];

    return client.$transaction(async (tx) => {
        // CLI sync holds the same lock while reading and replacing traceability evidence.
        await lockAnalysisRow(tx, analysisId);
        const results = [];
        for (const item of cleanLinks) {
            const reqId = String(item?.reqId || '').trim();
            const filePath = String(item?.filePath || '').trim();
            if (!reqId || !filePath) continue;

            const evidence = {
                projectId: analysis.projectId || null,
                status: TRACE_STATUS_MAP[item?.status] || 'VERIFIED',
                evidenceType,
                lastCheckedAt: new Date()
            };
            const upserted = await tx.requirementLink.upsert({
                where: { analysisId_reqId_filePath: { analysisId, reqId, filePath } },
                create: { analysisId, reqId, filePath, ...evidence },
                update: evidence
            });
            results.push(upserted);
        }
        return { analysisId, upsertedCount: results.length, links: results };
    });
}
