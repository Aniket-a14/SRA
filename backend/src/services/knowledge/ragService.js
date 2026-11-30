import { Prisma } from '../../generated/prisma/index.js';
import prisma from '../../config/prisma.js';
import { embedText } from './embeddingService.js';
import { reciprocalRankFusion } from './rerankService.js';
import logger from '../../config/logger.js';
import { traverseGraph } from './graphService.js';
import { resolveProjectAccess } from '../../utils/ownership.js';

// Global token limit for context injection (Layer 5 policy)
// Increased to 32k tokens to leverage Gemini 2.5 Pro/Flash capacity while staying within Free Tier TPM limits.
const CONTEXT_TOKEN_LIMIT = 32768;
const DEFAULT_RETRIEVAL_LIMIT = 5;
const SIMILARITY_THRESHOLD = 0.25;

/**
 * Retrieves granular knowledge chunks based on hybrid semantic + lexical search and RRF reranking.
 * Scoped strictly to the requesting user's own projects and chunks.
 */
export const retrieveContext = async (queryText, options = {}) => {
    const { userId, projectId = null, limit = DEFAULT_RETRIEVAL_LIMIT } = options;

    if (!userId) {
        throw new Error('retrieveContext requires a userId — retrieval is scoped to the requesting user');
    }

    try {
        if (process.env.MOCK_AI === 'true') {
            return [];
        }

        const parsedLimit = Number(limit);
        const safeLimit = Number.isFinite(parsedLimit)
            ? Math.max(1, Math.floor(parsedLimit))
            : DEFAULT_RETRIEVAL_LIMIT;

        const overfetchLimit = safeLimit * 3;
        const authorizedProjectId = projectId
            ? ((await resolveProjectAccess(projectId, userId).catch(() => null)) ? projectId : null)
            : null;

        // 1. Dense Semantic Vector Search + 2. Stored tsvector GIN Lexical Search
        const embedding = await embedText(queryText);
        const vectorStr = `[${embedding.join(',')}]`;
        const cleanedQuery = queryText.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();

        const runDenseSearch = async (db) => {
            if (typeof db.$executeRawUnsafe === 'function') {
                // Enable pgvector 0.8+ iterative HNSW scan inside a savepoint so global HNSW
                // indexes do not drop filtered tenant matches; gracefully no-ops on older pgvector.
                await db.$executeRawUnsafe('SAVEPOINT hnsw_iter_scan').catch(() => {});
                await db.$executeRawUnsafe("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
                    .then(() => db.$executeRawUnsafe('RELEASE SAVEPOINT hnsw_iter_scan').catch(() => {}))
                    .catch(() => db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT hnsw_iter_scan').catch(() => {}));
            }
            return db.$queryRaw`
                SELECT
                    kc.id,
                    kc.type,
                    kc.content,
                    kc.tags,
                    kc."qualityScore",
                    1 - (kc.embedding <=> ${vectorStr}::vector) as similarity,
                    COALESCE(p.name, a.title, 'Historical Project') as source_title
                FROM "KnowledgeChunk" kc
                JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                LEFT JOIN "Project" p ON a."projectId" = p.id
                WHERE kc.embedding IS NOT NULL
                AND (
                    (${authorizedProjectId}::text IS NOT NULL AND a."projectId" = ${authorizedProjectId}::text)
                    OR (
                        ${authorizedProjectId}::text IS NULL
                        AND (
                            (a."projectId" IS NULL AND a."userId" = ${userId})
                            OR a."projectId" IN (
                                SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL
                                UNION
                                SELECT "projectId" FROM "project_members" WHERE "userId" = ${userId}
                                UNION
                                SELECT tp.id FROM "Project" tp
                                INNER JOIN "teams" t ON tp."teamId" = t.id
                                WHERE t."ownerId" = ${userId}
                                UNION
                                SELECT tp.id FROM "Project" tp
                                INNER JOIN "team_members" tm ON tp."teamId" = tm."teamId"
                                WHERE tm."userId" = ${userId}
                            )
                        )
                    )
                )
                ORDER BY kc.embedding <=> ${vectorStr}::vector ASC
                LIMIT ${overfetchLimit};
            `;
        };

        const denseMatchesPromise = typeof prisma.$transaction === 'function'
            ? prisma.$transaction((tx) => runDenseSearch(tx))
            : runDenseSearch(prisma);

        const sparseMatchesPromise = cleanedQuery.length > 2
            ? prisma.$queryRaw`
                SELECT
                    kc.id,
                    kc.type,
                    kc.content,
                    kc.tags,
                    kc."qualityScore",
                    ts_rank_cd(kc."contentSearch", plainto_tsquery('english', ${cleanedQuery})) as "lexicalRank",
                    COALESCE(p.name, a.title, 'Historical Project') as source_title
                FROM "KnowledgeChunk" kc
                JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                LEFT JOIN "Project" p ON a."projectId" = p.id
                WHERE kc."contentSearch" @@ plainto_tsquery('english', ${cleanedQuery})
                AND (
                    (${authorizedProjectId}::text IS NOT NULL AND a."projectId" = ${authorizedProjectId}::text)
                    OR (
                        ${authorizedProjectId}::text IS NULL
                        AND (
                            (a."projectId" IS NULL AND a."userId" = ${userId})
                            OR a."projectId" IN (
                                SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL
                                UNION
                                SELECT "projectId" FROM "project_members" WHERE "userId" = ${userId}
                                UNION
                                SELECT tp.id FROM "Project" tp
                                INNER JOIN "teams" t ON tp."teamId" = t.id
                                WHERE t."ownerId" = ${userId}
                                UNION
                                SELECT tp.id FROM "Project" tp
                                INNER JOIN "team_members" tm ON tp."teamId" = tm."teamId"
                                WHERE tm."userId" = ${userId}
                            )
                        )
                    )
                )
                ORDER BY "lexicalRank" DESC
                LIMIT ${overfetchLimit};
            `.catch(() => [])
            : Promise.resolve([]);

        let [denseMatches, sparseMatches] = await Promise.all([denseMatchesPromise, sparseMatchesPromise]);

        // Exact-scan safety net when filtered HNSW on pre-0.8 pgvector returns 0 rows
        // because global top-efSearch candidates all belonged to other tenants.
        if (denseMatches.length === 0 && typeof prisma.$transaction === 'function') {
            denseMatches = await prisma.$transaction(async (tx) => {
                await tx.$executeRawUnsafe('SET LOCAL enable_indexscan = off').catch(() => {});
                return tx.$queryRaw`
                    SELECT
                        kc.id,
                        kc.type,
                        kc.content,
                        kc.tags,
                        kc."qualityScore",
                        1 - (kc.embedding <=> ${vectorStr}::vector) as similarity,
                        COALESCE(p.name, a.title, 'Historical Project') as source_title
                    FROM "KnowledgeChunk" kc
                    JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                    LEFT JOIN "Project" p ON a."projectId" = p.id
                    WHERE kc.embedding IS NOT NULL
                    AND (
                        (${authorizedProjectId}::text IS NOT NULL AND a."projectId" = ${authorizedProjectId}::text)
                        OR (
                            ${authorizedProjectId}::text IS NULL
                            AND (
                                (a."projectId" IS NULL AND a."userId" = ${userId})
                                OR a."projectId" IN (
                                    SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL
                                    UNION
                                    SELECT "projectId" FROM "project_members" WHERE "userId" = ${userId}
                                    UNION
                                    SELECT tp.id FROM "Project" tp
                                    INNER JOIN "teams" t ON tp."teamId" = t.id
                                    WHERE t."ownerId" = ${userId}
                                    UNION
                                    SELECT tp.id FROM "Project" tp
                                    INNER JOIN "team_members" tm ON tp."teamId" = tm."teamId"
                                    WHERE tm."userId" = ${userId}
                                )
                            )
                        )
                    )
                    ORDER BY kc.embedding <=> ${vectorStr}::vector ASC
                    LIMIT ${overfetchLimit};
                `;
            }).catch(() => denseMatches);
        }

        // 3. Reciprocal Rank Fusion & Reranking
        const rankedResults = reciprocalRankFusion(denseMatches, sparseMatches);

        // Filter and cap
        const vectorResults = rankedResults
            .filter(m => (m.similarity ?? 0.5) >= SIMILARITY_THRESHOLD)
            .slice(0, safeLimit)
            .map(m => ({
                type: m.type,
                content: m.content,
                similarity: m.similarity ?? 0.5,
                qualityScore: m.qualityScore,
                tags: m.tags,
                sourceTitle: m.source_title
            }));

        // 4. Graph Retrieval (If Project Context exists)
        if (projectId) {
            const stopWords = new Set(['The', 'And', 'For', 'This', 'That', 'With', 'From', 'Moreover', 'However', 'Furthermore']);
            const matches = queryText.match(/[A-Z][a-zA-Z0-9]+/g) || [];
            const potentialEntities = matches.filter(word => !stopWords.has(word));

            if (potentialEntities.length > 0) {
                const graphContext = await traverseGraph(potentialEntities, projectId, 1, prisma, userId);
                if (graphContext) {
                    vectorResults.push({
                        type: 'GRAPH_RELATIONSHIPS',
                        content: graphContext,
                        similarity: 1.0,
                        sourceTitle: 'System Knowledge Graph'
                    });
                }
            }
        }

        return vectorResults;

    } catch (error) {
        if (error.invocationDeadline) throw error;
        logger.error({ msg: "[RAG Service] Hybrid retrieval failed", error: error.message });
        return [];
    }
};

/**
 * Formats retrieved chunks into a string for LLM prompt injection with token-awareness.
 * PILLAR 2: Aggressive prioritization of high-quality chunks.
 */
export const formatRagContext = async (chunks) => {
    if (!chunks || chunks.length === 0) return "";

    let contextHeader = "\n[RELEVANT_KNOWLEDGE_BASE_CONTEXT_START]\nThe following sections from similar finalized projects are provided for reference:\n\n";
    let formattedContext = contextHeader;
    // Use character-based token estimation (~4 chars/token) to avoid N+1 API calls
    const estimateTokens = (text) => Math.ceil(text.length / 4);
    let currentTokens = estimateTokens(contextHeader);

    // Prioritization: 1. Graph, 2. Gold Standard, 3. General Similarity
    const sortedChunks = [...chunks].sort((a, b) => {
        if (a.type === 'GRAPH_RELATIONSHIPS') return -1;
        if (b.type === 'GRAPH_RELATIONSHIPS') return 1;
        return (b.qualityScore || 0) - (a.qualityScore || 0);
    });

    try {
        for (let i = 0; i < sortedChunks.length; i++) {
            const chunk = sortedChunks[i];
            const sourceInfo = chunk.sourceTitle ? ` (from ${chunk.sourceTitle})` : "";
            const qualityLabel = (chunk.qualityScore && chunk.qualityScore >= 0.85) ? " [GOLD STANDARD]" : "";

            let chunkText = `--- REFERENCE ${i + 1} (${chunk.type}${sourceInfo})${qualityLabel} ---\n`;
            let contentStr = JSON.stringify(chunk.content, null, 2);

            // Per-chunk safety cap before token check
            if (contentStr.length > 10000) {
                contentStr = contentStr.substring(0, 10000) + "... [DOC_SLICE] ...";
            }

            chunkText += contentStr + "\n\n";

            const chunkTokens = estimateTokens(chunkText);

            if (currentTokens + chunkTokens > CONTEXT_TOKEN_LIMIT) {
                formattedContext += "--- [32768 TOKEN BUDGET REACHED: ADDITIONAL CONTEXT OMITTED] ---\n";
                break;
            }

            formattedContext += chunkText;
            currentTokens += chunkTokens;
        }

    } catch (tokenError) {
        logger.warn({ msg: "[RAG Service] Token counting failed, falling back to simple slicing", error: tokenError.message });
        return chunks.map(c => JSON.stringify(c.content)).join("\n\n").substring(0, 100000);
    }

    formattedContext += "[RELEVANT_KNOWLEDGE_BASE_CONTEXT_END]\n";
    return formattedContext;
};

/**
 * Explicitly searches for high-quality requirement fragments for manual reuse.
 * Pillar 2 specialized search.
 */
/**
 * Backing search for `POST /reuse/suggest`.
 *
 * Also scoped to the caller. "Gold standard" named an intent that was never implemented:
 * nothing curated this pool, so it was simply every finalized chunk from every account
 * scoring 0.70 or better, and the endpoint returned `content` — the requirement text —
 * verbatim to whoever asked.
 *
 * @param {string} query
 * @param {string|null} type
 * @param {string} userId - required; suggestions come from the caller's own library
 */
export const searchGoldStandardFragments = async (query, type = null, userId) => {
    if (!userId) {
        throw new Error('searchGoldStandardFragments requires a userId — suggestions are scoped to the requesting user');
    }

    try {
        const embedding = await embedText(query);
        const vectorStr = `[${embedding.join(',')}]`;

        const matches = await prisma.$queryRaw`
            SELECT
                kc.id, kc.type, kc.content, kc.tags, kc."qualityScore"
            FROM "KnowledgeChunk" kc
            JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
            WHERE kc.embedding IS NOT NULL
            AND a."userId" = ${userId}
            ${type ? Prisma.sql`AND kc.type = ${type}` : Prisma.sql``}
            AND kc."qualityScore" >= 0.70
            ORDER BY kc.embedding <=> ${vectorStr}::vector ASC
            LIMIT 5;
        `;

        return matches;
    } catch (error) {
        logger.error({ msg: "[RAG Service] Gold Standard search failed", error: error.message });
        return [];
    }
};
