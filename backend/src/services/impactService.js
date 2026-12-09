import prisma from '../config/prisma.js';
import { resolveFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { assertAnalysisAccess } from '../utils/ownership.js';
import { extractAnalysisModels } from '../utils/mermaidUtils.js';
import { normalizeDfdLevels } from '../utils/dfdMermaid.js';

const tokenize = (text) => String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

function findMatchingNodes(nodes, seedRequirements) {
    const matched = [];
    for (const node of nodes) {
        const nodeNameLower = String(node.name || '').toLowerCase();
        const nodeMetaReqId = node.metadata?.reqId ? String(node.metadata.reqId) : null;
        for (const req of seedRequirements) {
            if (nodeMetaReqId && nodeMetaReqId === req.reqId) {
                matched.push({ node, seedReqId: req.reqId, matchReason: 'exact_req_id' });
                break;
            }
            const reqTextLower = `${req.groupName} ${req.text}`.toLowerCase();
            if (nodeNameLower.length >= 3 && reqTextLower.includes(nodeNameLower)) {
                matched.push({ node, seedReqId: req.reqId, matchReason: 'entity_mention' });
                break;
            }
        }
    }
    return matched;
}

/**
 * Graph-powered bounded BFS change-impact analysis.
 * Traverses active Knowledge Graph edges (`isActive = true`) up to `maxDepth`, returning
 * candidate impacted requirements, linked code files, affected diagrams, and provenance paths.
 */
export async function analyzeChangeImpact({ analysisId, userId, reqIds = [], maxDepth = 3, client = prisma }) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const depthLimit = Math.max(1, Math.min(5, Number(maxDepth) || 3));
    const doc = analysis.resultJson || {};
    const formatSpec = resolveFormatSpec(doc);
    const allRequirements = extractCanonicalRequirements(doc, formatSpec);

    const requestedSet = new Set((Array.isArray(reqIds) ? reqIds : []).map((id) => String(id).trim()).filter(Boolean));
    const seedRequirements = requestedSet.size > 0
        ? allRequirements.filter((r) => requestedSet.has(r.reqId))
        : allRequirements.slice(0, 5);

    if (requestedSet.size > 0 && seedRequirements.length === 0) {
        return {
            analysisId,
            projectId: analysis.projectId || null,
            maxDepth: depthLimit,
            disclaimer: 'Requested requirement ID(s) did not match this specification.',
            seedReqIds: [],
            unmatchedReqIds: [...requestedSet],
            impactedEntities: [],
            impactedRequirements: [],
            impactedFiles: [],
            impactedDiagrams: [],
            crossDocImpacts: []
        };
    }

    const nodes = (analysis.projectId && typeof client.graphNode?.findMany === 'function')
        ? await client.graphNode.findMany({ where: { projectId: analysis.projectId } })
        : [];
    const edges = (analysis.projectId && typeof client.graphEdge?.findMany === 'function')
        ? await client.graphEdge.findMany({
            where: { projectId: analysis.projectId, isActive: true },
            select: { id: true, sourceId: true, targetId: true, relation: true, metadata: true }
        })
        : [];

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    const adjacency = new Map();
    for (const edge of edges) {
        if (!adjacency.has(edge.sourceId)) adjacency.set(edge.sourceId, []);
        if (!adjacency.has(edge.targetId)) adjacency.set(edge.targetId, []);
        adjacency.get(edge.sourceId).push({ neighborId: edge.targetId, relation: edge.relation, direction: 'outbound' });
        adjacency.get(edge.targetId).push({ neighborId: edge.sourceId, relation: edge.relation, direction: 'inbound' });
    }

    const seedMatches = findMatchingNodes(nodes, seedRequirements);
    const visited = new Map();
    const queue = [];

    for (const m of seedMatches) {
        visited.set(m.node.id, { depth: 0, path: [m.node.name], via: [] });
        queue.push({ nodeId: m.node.id, depth: 0 });
    }

    while (queue.length > 0) {
        const { nodeId, depth } = queue.shift();
        if (depth >= depthLimit) continue;
        const current = visited.get(nodeId);
        for (const step of adjacency.get(nodeId) || []) {
            if (visited.has(step.neighborId)) continue;
            const neighborNode = nodeById.get(step.neighborId);
            if (!neighborNode) continue;
            visited.set(step.neighborId, {
                depth: depth + 1,
                path: [...current.path, neighborNode.name],
                via: [...current.via, { relation: step.relation, direction: step.direction }]
            });
            queue.push({ nodeId: step.neighborId, depth: depth + 1 });
        }
    }

    const impactedEntities = [...visited.entries()].map(([id, info]) => {
        const node = nodeById.get(id);
        return {
            nodeId: id,
            name: node?.name,
            type: node?.type,
            depth: info.depth,
            path: info.path,
            relations: info.via,
            confidence: 'candidate'
        };
    }).sort((a, b) => a.depth - b.depth || String(a.name).localeCompare(String(b.name)));

    const seedIds = new Set(seedRequirements.map((r) => r.reqId));
    const matchedSeedIds = new Set(seedRequirements.map((r) => r.reqId));
    const unmatchedReqIds = requestedSet.size > 0
        ? [...requestedSet].filter((id) => !matchedSeedIds.has(id))
        : [];

    const impactedTerms = new Set();
    impactedEntities.forEach((e) => tokenize(e.name).forEach((t) => impactedTerms.add(t)));
    seedRequirements.forEach((r) => tokenize(`${r.groupName} ${r.text}`).slice(0, 8).forEach((t) => impactedTerms.add(t)));

    const impactedRequirements = allRequirements
        .filter((req) => !requestedSet.has(req.reqId) && !seedIds.has(req.reqId))
        .filter((req) => {
            const hay = `${req.groupName} ${req.text}`.toLowerCase();
            return impactedEntities.some((e) => e.name && hay.includes(e.name.toLowerCase())) ||
                [...impactedTerms].some((term) => term.length >= 4 && hay.includes(term));
        })
        .map((req) => ({
            reqId: req.reqId,
            groupName: req.groupName,
            sectionId: req.sectionId,
            text: req.text,
            confidence: 'candidate'
        }));

    // Include relational RequirementLinks AND metadata.cliTraceability fallback files strictly for targetReqIds
    const targetReqIds = new Set([...seedRequirements.map((r) => r.reqId), ...impactedRequirements.map((r) => r.reqId)]);
    const targetGroupNames = new Set([...seedRequirements, ...impactedRequirements].map((r) => r.groupName));
    const relationalLinks = (targetReqIds.size > 0 && typeof client.requirementLink?.findMany === 'function')
        ? await client.requirementLink.findMany({
            where: { analysisId, reqId: { in: [...targetReqIds] } }
        })
        : [];

    const legacyFiles = (analysis.metadata?.cliTraceability?.groups || [])
        .filter((g) => {
            if (targetReqIds.has(g.id) || targetGroupNames.has(g.name)) return true;
            return Array.isArray(g.requirements) && g.requirements.some((r) => targetReqIds.has(r.reqId || r.id));
        })
        .flatMap((g) => {
            const matchedGroupReqs = Array.isArray(g.requirements)
                ? g.requirements.map((r) => r.reqId || r.id).filter((id) => targetReqIds.has(id))
                : [];
            const fallbackReqIds = matchedGroupReqs.length > 0
                ? matchedGroupReqs
                : (allRequirements.filter((r) => r.groupName === g.name && targetReqIds.has(r.reqId)).map((r) => r.reqId));
            const effectiveIds = fallbackReqIds.length > 0 ? fallbackReqIds : [g.id || g.name];
            return effectiveIds.flatMap((reqId) => (g.verification_files || []).map((filePath) => ({
                reqId,
                filePath,
                status: String(g.status || 'PENDING').toUpperCase(),
                source: 'metadata.cliTraceability'
            })));
        });

    const fileMap = new Map();
    for (const l of relationalLinks) {
        fileMap.set(`${l.reqId}::${l.filePath}`, { reqId: l.reqId, filePath: l.filePath, status: l.status, source: 'requirement_links' });
    }
    for (const l of legacyFiles) {
        const k = `${l.reqId}::${l.filePath}`;
        if (!fileMap.has(k)) fileMap.set(k, l);
    }

    const entityNames = impactedEntities.map((e) => e.name).filter(Boolean);
    const matchesEntity = (haystack) => {
        if (typeof haystack !== 'string' || !haystack.trim()) return false;
        const lower = haystack.toLowerCase();
        return entityNames.some((name) => lower.includes(name.toLowerCase()));
    };

    const impactedDiagrams = [];
    const models = extractAnalysisModels(doc);
    if (models && typeof models === 'object') {
        for (const key of ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram']) {
            const code = typeof models[key] === 'string' ? models[key] : models[key]?.code;
            if (matchesEntity(code) || matchesEntity(models[key]?.caption)) {
                impactedDiagrams.push(key);
            }
        }
        if (models.dataFlowDiagram) {
            const dfdLevels = normalizeDfdLevels(models.dataFlowDiagram);
            const dfdMatched = dfdLevels.some(
                (lvl) => matchesEntity(lvl.mermaidCode) || matchesEntity(lvl.title) || lvl.nodes?.some((n) => matchesEntity(n.label))
            );
            if (dfdMatched) impactedDiagrams.push('dataFlowDiagram');
        }
        if (Array.isArray(models.additionalDiagrams)) {
            models.additionalDiagrams.forEach((diag, idx) => {
                if (matchesEntity(diag?.code) || matchesEntity(diag?.title) || matchesEntity(diag?.appliesTo)) {
                    impactedDiagrams.push(diag.title || `${diag.type || 'diagram'}#${idx + 1}`);
                }
            });
        }
    } else {
        const legacyDiagrams = doc?.appendices?.diagrams || doc?.appendices || {};
        for (const [diagramKey, code] of Object.entries(legacyDiagrams)) {
            if (matchesEntity(code)) impactedDiagrams.push(diagramKey);
        }
    }

    // Traverse suite CrossDocRequirementTrace links for target requirement IDs
    const crossDocImpacts = [];
    if (targetReqIds.size > 0 && typeof client.crossDocRequirementTrace?.findMany === 'function') {
        const rawTraces = await client.crossDocRequirementTrace.findMany({
            where: {
                OR: [
                    { upstreamAnalysisId: analysisId, upstreamReqId: { in: [...targetReqIds] } },
                    { downstreamAnalysisId: analysisId, downstreamReqId: { in: [...targetReqIds] } }
                ]
            },
            include: {
                upstreamAnalysis: { select: { id: true, title: true, suiteSlotKey: true, documentCategory: true } },
                downstreamAnalysis: { select: { id: true, title: true, suiteSlotKey: true, documentCategory: true } }
            }
        });
        for (const tr of rawTraces || []) {
            const isUpstreamSeed = tr.upstreamAnalysisId === analysisId;
            const counterpart = isUpstreamSeed ? tr.downstreamAnalysis : tr.upstreamAnalysis;
            crossDocImpacts.push({
                traceId: tr.id,
                suiteId: tr.suiteId,
                direction: isUpstreamSeed ? 'downstream' : 'upstream',
                relationType: tr.relationType,
                isSuspect: Boolean(tr.isSuspect),
                suspectReason: tr.suspectReason || null,
                localReqId: isUpstreamSeed ? tr.upstreamReqId : tr.downstreamReqId,
                targetAnalysisId: counterpart?.id || (isUpstreamSeed ? tr.downstreamAnalysisId : tr.upstreamAnalysisId),
                targetTitle: counterpart?.title || null,
                targetSlotKey: counterpart?.suiteSlotKey || null,
                targetCategory: counterpart?.documentCategory || null,
                targetReqId: isUpstreamSeed ? tr.downstreamReqId : tr.upstreamReqId
            });
        }
    }

    return {
        analysisId,
        projectId: analysis.projectId || null,
        suiteId: analysis.suiteId || null,
        maxDepth: depthLimit,
        disclaimer: 'These are likely effects, not proven ones. Check them before approving a change.',
        seedReqIds: seedRequirements.map((r) => r.reqId),
        ...(unmatchedReqIds.length > 0 ? { unmatchedReqIds } : {}),
        impactedEntities,
        impactedRequirements,
        impactedFiles: [...fileMap.values()],
        impactedDiagrams,
        crossDocImpacts
    };
}
