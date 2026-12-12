import prisma from '../../config/prisma.js';
import { Prisma } from '../../generated/prisma/index.js';
import { BaseAgent } from '../../agents/BaseAgent.js';
import { getUtilityModel } from '../../config/models.js';
import logger from '../../config/logger.js';
import { readGraphStatus } from './graphStatus.js';
import { assertProjectAccess, projectAccessWhere } from '../../utils/ownership.js';
import { redactPersonalData, readBrief, briefToText } from './redactPersonalData.js';

// Graph Extraction Prompt
const GRAPH_EXTRACTION_PROMPT = `
<role>
You are an expert Systems Architect. Your goal is to extract a "Knowledge Graph" from the provided Software Requirements text.
</role>

<task>
Identify key technical entities (Nodes) and the relationships (Edges) between them based on the provided text.
</task>

<constraints>
[NODE TYPES]
1. ACTOR: Users, external systems, or roles (e.g., "Admin", "Stripe API").
2. SYSTEM: Modules, databases, components, or services (e.g., "Auth Service", "Postgres").
3. FEATURE: Specific functional requirements or capabilities (e.g., "Login", "Generate Report").
4. DATA_ENTITY: Core business objects (e.g., "User Profile", "Order", "Invoice").

[EDGE TYPES]
- USES: Actor uses a Feature.
- DEPENDS_ON: Feature depends on System/Feature.
- TRIGGERS: Action triggers another action.
- DATA_FLOW_TO: Data moves from A to B.
- UPDATES/READS: Interaction with Data Entity.

[NAMING RULES]
- Use concise, singular names (e.g., "User" not "Users").
- Avoid generic nodes like "System" or "Application".
</constraints>

<output_format>
Return strictly JSON matching this schema. No markdown wrappers.
{
  "nodes": [
    { "name": "Admin", "type": "ACTOR" },
    { "name": "Login", "type": "FEATURE" }
  ],
  "edges": [
    { "source": "Admin", "target": "Login", "relation": "USES" }
  ]
}
</output_format>

<input>
Input Text:
{{text}}
</input>
`;

/**
 * Extract a knowledge graph for a project. Runs strictly on the caller's own BYOK key.
 *
 * Failures are thrown: swallowing them told the queue the job had succeeded, so it was never
 * retried and nobody learned the graph was missing.
 *
 * @param {{ provider?: string, apiKey?: string, modelName?: string }} [providerConfig] -
 *   resolved user key; when absent (scripts, backfills) extraction is skipped rather than
 *   falling back to any platform key.
 * @returns {Promise<{ stored: true } | { skipped: true }>}
 */
export const extractGraph = async (text, projectId, prismaClient = prisma, providerConfig = null, sourceAnalysisId = null) => {
    if (process.env.MOCK_AI !== 'true' && !providerConfig?.apiKey) {
        logger.warn("Skipping Graph Extraction: no user provider key supplied.");
        return { skipped: true };
    }

    const provider = providerConfig?.provider || 'GEMINI';
    let modelName = providerConfig?.modelName;
    if (provider === 'GEMINI') {
        try { modelName = getUtilityModel(); } catch { modelName = undefined; }
    }
    // Contact details and ID numbers are not sent on; names are left, as in the search index.
    const { doc, failed } = redactPersonalData({ text: readBrief(text) });
    if (failed) {
        logger.warn('Skipping Graph Extraction: personal data could not be removed.');
        return { skipped: true };
    }

    const agent = new BaseAgent("Graph Extractor", { provider, apiKey: providerConfig?.apiKey, modelName });
    // A function, so a "$&" in the document is not read as a replacement pattern.
    const prompt = GRAPH_EXTRACTION_PROMPT.replace("{{text}}", () => briefToText(doc.text));

    const graphData = await agent.callLLM(prompt, 0.2, true);

    if (!graphData || !Array.isArray(graphData.nodes) || !Array.isArray(graphData.edges)) {
        throw new Error('Graph extraction returned an unusable result');
    }
    await storeGraph(withoutPlaceholders(graphData), projectId, prismaClient, sourceAnalysisId);
    return { stored: true };
};

/** Drop nodes named after what redaction left behind ("[email]", "[phone]"), and their edges. */
const withoutPlaceholders = ({ nodes, edges }) => {
    const redacted = /\[(?:email|phone|card|ip|nationalId|personal)\]/;
    const keep = (name) => !redacted.test(String(name ?? ''));
    return {
        nodes: nodes.filter((node) => keep(node?.name)),
        edges: edges.filter((edge) => keep(edge?.source) && keep(edge?.target))
    };
};

const nodeKey = (name, type) => `${name}::${type}`;
const edgeKey = (sourceId, targetId, relation) => `${sourceId}::${targetId}::${relation}`;

const edgeSupportingAnalyses = (edge) => {
    const ids = new Set();
    if (Array.isArray(edge?.metadata?.analysisIds)) {
        for (const id of edge.metadata.analysisIds) {
            if (typeof id === 'string' && id) ids.add(id);
        }
    }
    if (edge?.sourceAnalysisId) ids.add(edge.sourceAnalysisId);
    return Array.from(ids);
};

export const storeGraph = async (graphData, projectId, prismaClient = prisma, sourceAnalysisId = null) => {
    if (!graphData || !Array.isArray(graphData.nodes) || !Array.isArray(graphData.edges)) {
        throw new Error('Invalid graph data: nodes and edges arrays are required');
    }
    try {
        await prismaClient.$transaction(async (tx) => {
            const nodeByKey = new Map(); // name::type -> ID mapping
            const nodeIdsByName = new Map(); // fallback name -> [ID, ...]
            const recordNode = (name, type, id) => {
                nodeByKey.set(nodeKey(name, type), id);
                const list = nodeIdsByName.get(name) || [];
                if (!list.includes(id)) list.push(id);
                nodeIdsByName.set(name, list);
            };
            const resolveNodeId = (name, typeHint = null) => {
                if (typeHint) {
                    const exact = nodeByKey.get(nodeKey(name, typeHint));
                    if (exact) return exact;
                }
                return nodeIdsByName.get(name)?.[0] || null;
            };

            const existingNodes = await tx.graphNode.findMany({ where: { projectId } });
            const existingNodeByKey = new Map(existingNodes.map(n => [nodeKey(n.name, n.type), n]));

            const nodesToCreateByKey = new Map();
            for (const node of graphData.nodes) {
                if (!node?.name || !node?.type) continue;
                const key = nodeKey(node.name, node.type);
                const existing = existingNodeByKey.get(key);
                if (existing) {
                    recordNode(existing.name, existing.type, existing.id);
                } else if (!nodesToCreateByKey.has(key)) {
                    nodesToCreateByKey.set(key, node);
                }
            }

            if (nodesToCreateByKey.size > 0) {
                const created = await tx.graphNode.createManyAndReturn({
                    data: Array.from(nodesToCreateByKey.values()).map(node => ({
                        projectId,
                        name: node.name,
                        type: node.type,
                        metadata: node.metadata || {}
                    }))
                });
                created.forEach(dbNode => recordNode(dbNode.name, dbNode.type, dbNode.id));
            }

            // First withdraw this analysis's earlier support, across the whole project: a re-run
            // may no longer mention the nodes of an edge that other analyses still rely on.
            const sharedEdgeIds = [];
            if (sourceAnalysisId && typeof tx.graphEdge?.update === 'function') {
                const activeEdges = await tx.graphEdge.findMany({ where: { projectId, isActive: true } });
                for (const edge of activeEdges) {
                    const supporters = edgeSupportingAnalyses(edge);
                    if (!supporters.includes(sourceAnalysisId)) continue;
                    const remaining = supporters.filter((id) => id !== sourceAnalysisId);
                    if (remaining.length > 0) {
                        sharedEdgeIds.push(edge.id);
                        await tx.graphEdge.update({
                            where: { id: edge.id },
                            data: {
                                isActive: true,
                                ...(edge.sourceAnalysisId === sourceAnalysisId ? { sourceAnalysisId: remaining[0] } : {}),
                                metadata: { ...(edge.metadata || {}), analysisIds: remaining }
                            }
                        });
                    } else if (edge.metadata?.analysisIds?.length) {
                        // Forget old supporters, or they return when someone else revives the edge.
                        await tx.graphEdge.update({
                            where: { id: edge.id },
                            data: { metadata: { ...edge.metadata, analysisIds: [] } }
                        });
                    }
                }
            }

            if (sourceAnalysisId && typeof tx.graphEdge?.updateMany === 'function') {
                await tx.graphEdge.updateMany({
                    where: {
                        projectId,
                        sourceAnalysisId,
                        isActive: true,
                        ...(sharedEdgeIds.length > 0 ? { id: { notIn: sharedEdgeIds } } : {})
                    },
                    data: { isActive: false }
                });
            }

            // Read after the withdrawal, so the loop below sees who supports each edge now.
            const nodeIds = Array.from(new Set(nodeByKey.values()));
            const existingEdges = nodeIds.length > 0
                ? await tx.graphEdge.findMany({ where: { sourceId: { in: nodeIds } } })
                : [];
            const existingEdgeMap = new Map(existingEdges.map(e => [edgeKey(e.sourceId, e.targetId, e.relation), e]));

            const edgesToCreateByKey = new Map();
            const edgeIdsToReactivate = [];
            for (const edge of graphData.edges) {
                if (!edge?.source || !edge?.target || !edge?.relation) continue;
                const sourceId = resolveNodeId(edge.source, edge.sourceType);
                const targetId = resolveNodeId(edge.target, edge.targetType);
                if (!sourceId || !targetId) continue;

                const key = edgeKey(sourceId, targetId, edge.relation);
                const existing = existingEdgeMap.get(key);
                if (existing) {
                    if (existing.isActive === false || (sourceAnalysisId && existing.sourceAnalysisId !== sourceAnalysisId)) {
                        if (existing.isActive !== false && typeof tx.graphEdge?.update === 'function' && sourceAnalysisId) {
                            const supporters = Array.from(new Set([...edgeSupportingAnalyses(existing), sourceAnalysisId]));
                            await tx.graphEdge.update({
                                where: { id: existing.id },
                                data: {
                                    isActive: true,
                                    metadata: { ...(existing.metadata || {}), analysisIds: supporters }
                                }
                            });
                        } else {
                            edgeIdsToReactivate.push(existing.id);
                        }
                    }
                    continue;
                }
                if (edgesToCreateByKey.has(key)) continue;

                edgesToCreateByKey.set(key, {
                    sourceId,
                    targetId,
                    relation: edge.relation,
                    metadata: edge.metadata || {},
                    ...(sourceAnalysisId ? { projectId, sourceAnalysisId, isActive: true } : {})
                });
            }

            if (edgeIdsToReactivate.length > 0 && typeof tx.graphEdge?.updateMany === 'function') {
                await tx.graphEdge.updateMany({
                    where: { id: { in: edgeIdsToReactivate } },
                    data: {
                        isActive: true,
                        ...(sourceAnalysisId ? { projectId, sourceAnalysisId } : {})
                    }
                });
            }

            if (edgesToCreateByKey.size > 0) {
                await tx.graphEdge.createMany({
                    data: Array.from(edgesToCreateByKey.values()),
                    ...(sourceAnalysisId ? { skipDuplicates: true } : {})
                });
            }
        }, { timeout: 15000 });
        logger.info(`[GraphService] Stored ${graphData.nodes.length} nodes and ${graphData.edges.length} edges for Project ${projectId}`);

    } catch (error) {
        logger.error({ msg: "Graph Storage Failed", error: error.message });
        throw error;
    }
};

/**
 * Traverses the knowledge graph up to `depth` bidirectional hops (capped at 2) to return
 * connected dependencies for RAG context, scoped strictly to `projectId` and caller access.
 */
export const traverseGraph = async (nodeNames, projectId, depth = 2, prismaClient = prisma, userId = null) => {
    if (!nodeNames || nodeNames.length === 0 || !projectId) return "";
    if (!userId) throw new Error('traverseGraph requires a userId');

    const maxDepth = Math.min(2, Math.max(1, Number(depth) || 1));
    const cleanSeeds = [...new Set(nodeNames.map(n => String(n || '').trim()).filter(Boolean))];
    if (cleanSeeds.length === 0) return "";

    try {
        // Fast, indexed PostgreSQL recursive CTE with trigram + lowercase entity linking when $queryRaw exists.
        if (typeof prismaClient.$queryRaw === 'function') {
            if (typeof prismaClient.project?.findFirst === 'function' || typeof prismaClient.project?.findUnique === 'function') {
                const visibleProject = typeof prismaClient.project?.findFirst === 'function'
                    ? await prismaClient.project.findFirst({
                        where: { id: projectId, ...projectAccessWhere(userId) },
                        select: { id: true }
                    })
                    : await prismaClient.project.findUnique({
                        where: { id: projectId },
                        select: { id: true }
                    });
                if (!visibleProject) return "";
            }

            const seedLower = cleanSeeds.map(s => s.toLowerCase());
            const edges = await prismaClient.$queryRaw`
                WITH RECURSIVE seed_nodes AS (
                    SELECT gn.id
                    FROM "GraphNode" gn
                    WHERE gn."projectId" = ${projectId}
                      AND (
                          LOWER(gn.name) IN (${Prisma.join(seedLower)})
                          OR EXISTS (
                              SELECT 1 FROM unnest(${cleanSeeds}::text[]) AS s(term)
                              WHERE similarity(gn.name, s.term) >= 0.35
                          )
                      )
                    LIMIT 25
                ),
                walk AS (
                    SELECT
                        ge.id AS edge_id,
                        ge."sourceId" AS src_id,
                        ge."targetId" AS tgt_id,
                        ge.relation,
                        1 AS hop,
                        ARRAY[ge."sourceId", ge."targetId"] AS visited
                    FROM "GraphEdge" ge
                    JOIN "GraphNode" src ON src.id = ge."sourceId" AND src."projectId" = ${projectId}
                    JOIN "GraphNode" tgt ON tgt.id = ge."targetId" AND tgt."projectId" = ${projectId}
                    WHERE ge."isActive" = true
                      AND (ge."sourceId" IN (SELECT id FROM seed_nodes) OR ge."targetId" IN (SELECT id FROM seed_nodes))

                    UNION ALL

                    SELECT
                        ge.id AS edge_id,
                        ge."sourceId" AS src_id,
                        ge."targetId" AS tgt_id,
                        ge.relation,
                        w.hop + 1 AS hop,
                        w.visited || CASE WHEN ge."sourceId" = w.tgt_id THEN ge."targetId" ELSE ge."sourceId" END
                    FROM walk w
                    JOIN "GraphEdge" ge ON ge."isActive" = true
                      AND (
                          ge."sourceId" IN (w.src_id, w.tgt_id)
                          OR ge."targetId" IN (w.src_id, w.tgt_id)
                      )
                    JOIN "GraphNode" src ON src.id = ge."sourceId" AND src."projectId" = ${projectId}
                    JOIN "GraphNode" tgt ON tgt.id = ge."targetId" AND tgt."projectId" = ${projectId}
                    WHERE w.hop < ${maxDepth}
                      AND NOT (ge.id = w.edge_id)
                      AND NOT (ge."sourceId" = ANY(w.visited) AND ge."targetId" = ANY(w.visited))
                )
                SELECT DISTINCT
                    src.name AS "sourceName",
                    walk.relation,
                    tgt.name AS "targetName"
                FROM walk
                JOIN "GraphNode" src ON src.id = walk.src_id
                JOIN "GraphNode" tgt ON tgt.id = walk.tgt_id
                LIMIT 50;
            `;

            if (!Array.isArray(edges) || edges.length === 0) return "";
            let context = "\n[GRAPH_KNOWLEDGE_CONTEXT]\nKnown system dependencies:\n";
            edges.forEach(edge => {
                context += `- ${edge.sourceName} --[${edge.relation}]--> ${edge.targetName}\n`;
            });
            return context;
        }

        // Prisma ORM fallback (preserves mocked unit-test compatibility with bidirectional bounded BFS).
        const startNodes = await prismaClient.graphNode.findMany({
            where: {
                projectId,
                project: projectAccessWhere(userId),
                name: { in: cleanSeeds }
            }
        });

        if (!Array.isArray(startNodes) || startNodes.length === 0) return "";

        let frontierIds = new Set(startNodes.map(n => n.id));
        const seenEdgeIds = new Set();
        const collectedEdges = [];

        for (let hop = 0; hop < maxDepth && frontierIds.size > 0 && collectedEdges.length < 50; hop++) {
            const ids = Array.from(frontierIds);
            const hopEdges = await prismaClient.graphEdge.findMany({
                where: {
                    isActive: true,
                    OR: [{ sourceId: { in: ids } }, { targetId: { in: ids } }]
                },
                include: { target: true, source: true },
                take: 50 - collectedEdges.length
            });

            const nextFrontier = new Set();
            for (const edge of hopEdges) {
                if (edge.source?.projectId && edge.source.projectId !== projectId) continue;
                if (edge.target?.projectId && edge.target.projectId !== projectId) continue;
                if (seenEdgeIds.has(edge.id)) continue;
                seenEdgeIds.add(edge.id);
                collectedEdges.push(edge);
                if (!frontierIds.has(edge.sourceId)) nextFrontier.add(edge.sourceId);
                if (!frontierIds.has(edge.targetId)) nextFrontier.add(edge.targetId);
            }
            frontierIds = nextFrontier;
        }

        if (collectedEdges.length === 0) return "";

        let context = "\n[GRAPH_KNOWLEDGE_CONTEXT]\nKnown system dependencies:\n";
        collectedEdges.forEach(edge => {
            context += `- ${edge.source.name} --[${edge.relation}]--> ${edge.target.name}\n`;
        });
        return context;
    } catch (error) {
        logger.error({ msg: "Graph Traversal Failed", error: error.message });
        return "";
    }
};

/**
 * The knowledge graph for one project.
 *
 * `userId` is required and enforced against the owning Project. This took a projectId
 * alone, so any authenticated caller could read the entity graph of any project — and
 * that graph is derived from the SRS, so its node names and relations disclose the
 * substance of another user's document.
 *
 * The ownership check is a separate query rather than a filter on GraphNode because a
 * project with no nodes yet must 404 the same way a project belonging to someone else
 * does; filtering alone would return an empty graph for both and quietly confirm nothing.
 */
export const getFullProjectGraph = async (projectId, userId, options = {}) => {
    if (!userId) throw new Error('getFullProjectGraph requires a userId');
    const { analysisId = null } = options || {};

    await assertProjectAccess(projectId, userId, 'VIEWER');

    try {
        const nodes = await prisma.graphNode.findMany({
            where: { projectId }
        });

        const nodeIds = nodes.map(n => n.id);

        const activeEdges = nodeIds.length > 0
            ? await prisma.graphEdge.findMany({
                where: {
                    sourceId: { in: nodeIds },
                    isActive: true
                },
                include: {
                    source: { select: { name: true, type: true } },
                    target: { select: { name: true, type: true } }
                }
            })
            : [];
        // An edge belongs to every analysis that found it, not only the one that created it.
        const edges = analysisId
            ? activeEdges.filter((edge) => edgeSupportingAnalyses(edge).includes(analysisId))
            : activeEdges;

        // Whether the build for this version worked, so an empty graph can say why it is empty.
        const analysisRow = analysisId
            ? await prisma.analysis.findFirst({ where: { id: analysisId, projectId }, select: { metadata: true } })
            : null;
        const extraction = readGraphStatus(analysisRow?.metadata, analysisId);

        let scopedNodes = nodes;
        if (analysisId) {
            const connectedIds = new Set();
            edges.forEach((edge) => {
                connectedIds.add(edge.sourceId);
                connectedIds.add(edge.targetId);
            });
            scopedNodes = nodes.filter((n) => connectedIds.has(n.id));
        }

        const degreeMap = new Map();
        const byRelation = {};
        edges.forEach((edge) => {
            byRelation[edge.relation] = (byRelation[edge.relation] || 0) + 1;
            const srcDeg = degreeMap.get(edge.sourceId) || { inDegree: 0, outDegree: 0 };
            srcDeg.outDegree += 1;
            degreeMap.set(edge.sourceId, srcDeg);

            const tgtDeg = degreeMap.get(edge.targetId) || { inDegree: 0, outDegree: 0 };
            tgtDeg.inDegree += 1;
            degreeMap.set(edge.targetId, tgtDeg);
        });

        const byType = {};
        const enrichedNodes = scopedNodes.map((node) => {
            byType[node.type] = (byType[node.type] || 0) + 1;
            const deg = degreeMap.get(node.id) || { inDegree: 0, outDegree: 0 };
            return {
                ...node,
                inDegree: deg.inDegree,
                outDegree: deg.outDegree
            };
        });

        return {
            nodes: enrichedNodes,
            edges,
            ...(extraction && { extraction }),
            stats: {
                nodeCount: enrichedNodes.length,
                edgeCount: edges.length,
                byType,
                byRelation,
                scopedAnalysisId: analysisId || null
            }
        };
    } catch (error) {
        logger.error({ msg: "Error fetching project graph", error: error.message });
        throw error;
    }
};
