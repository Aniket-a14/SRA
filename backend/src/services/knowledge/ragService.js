import { Prisma } from '../../generated/prisma/index.js';
import prisma from '../../config/prisma.js';
import * as embeddingSvc from './embeddingService.js';
import { normalizeQualityScore, reciprocalRankFusion, rerankWithModelOrFallback } from './rerankService.js';
import { getEmbeddingModel } from '../../config/models.js';
import logger from '../../config/logger.js';
import { traverseGraph } from './graphService.js';
import { analysisVisibilitySql, resolveProjectAccess } from '../../utils/ownership.js';
import { getPoolReadAccess, sharedPoolSql } from '../sharedKnowledgeService.js';

// Global token limit for context injection (Layer 5 policy)
// Increased to 32k tokens to leverage Gemini 2.5 Pro/Flash capacity while staying within Free Tier TPM limits.
const CONTEXT_TOKEN_LIMIT = 32768;
const DEFAULT_RETRIEVAL_LIMIT = 5;
const SIMILARITY_THRESHOLD = 0.25;
const SPARSE_STOPWORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'our', 'are', 'was',
    'were', 'will', 'shall', 'should', 'must', 'have', 'has', 'had', 'not', 'but', 'can', 'could',
    'about', 'system', 'project', 'user', 'users', 'feature', 'features', 'requirement', 'requirements'
]);

const DEFAULT_RAG_DB_MAX_WAIT_MS = 15000;
const DEFAULT_RAG_DB_TX_TIMEOUT_MS = 15000;

/**
 * Bound concurrent Postgres operations inside RAG so multi-query bursts
 * (e.g. 8 parallel feature queries on Vercel's DB_POOL_MAX=2 pool) never
 * starve interactive $transaction acquisition. Embeddings remain concurrent.
 */
function resolveRagDbConcurrency() {
    const explicit = parseInt(process.env.RAG_DB_CONCURRENCY || '', 10);
    if (Number.isInteger(explicit) && explicit > 0) return explicit;
    const poolMax = parseInt(process.env.DB_POOL_MAX || '', 10);
    if (Number.isInteger(poolMax) && poolMax > 0) return Math.max(1, poolMax - 1);
    return process.env.VERCEL === '1' ? 1 : 3;
}

let activeRagDbOps = 0;
const ragDbWaiters = [];

async function withRagDbSlot(fn) {
    const limit = resolveRagDbConcurrency();
    if (activeRagDbOps >= limit) {
        await new Promise((resolve) => ragDbWaiters.push(resolve));
    }
    activeRagDbOps += 1;
    try {
        return await fn();
    } finally {
        activeRagDbOps = Math.max(0, activeRagDbOps - 1);
        const next = ragDbWaiters.shift();
        if (next) next();
    }
}

function safeGetEmbeddingModel() {
    try {
        return getEmbeddingModel();
    } catch {
        return null;
    }
}

/**
 * Strips tsquery boolean operators/quotes while keeping hyphens and dots inside technical IDs
 * (e.g., IEEE-830, REQ-01) so websearch_to_tsquery can match specifications accurately.
 */
function sanitizeLexicalQuery(queryText) {
    if (typeof queryText !== 'string') return '';
    return queryText
        .replace(/[&|!():*<>'"\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Converts a natural-language specification query into a broad boolean OR expression of
 * high-signal tokens so multi-word queries do not require all words to appear on one chunk.
 */
function buildSparseOrQuery(cleanedQuery) {
    if (!cleanedQuery) return '';
    const tokens = cleanedQuery
        .split(/\s+/)
        .map(w => w.trim())
        .filter(w => w.length > 2 && !SPARSE_STOPWORDS.has(w.toLowerCase()));
    const unique = [...new Set(tokens)].slice(0, 8);
    if (unique.length === 0) return cleanedQuery;
    if (unique.length === 1) return unique[0];
    return unique.join(' OR ');
}

/**
 * Retrieves granular knowledge chunks based on hybrid semantic + lexical search and RRF reranking.
 * Scoped strictly to the requesting user's authorized personal, project, and team corpora.
 */
export const retrieveContext = async (queryText, options = {}) => {
    const { userId, projectId = null, limit = DEFAULT_RETRIEVAL_LIMIT, includeGraph = true } = options;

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

        // Fail closed when an explicit projectId is passed and caller lacks project access.
        let resolvedOrgId = options.organizationId || null;
        if (projectId && (typeof prisma.project?.findUnique === 'function' || typeof prisma.project?.findFirst === 'function')) {
            const access = await resolveProjectAccess(projectId, userId).catch(() => null);
            if (!access) {
                return [];
            }
            resolvedOrgId = resolvedOrgId || access?.project?.organizationId || access?.project?.team?.organizationId || null;
        }

        const startedAt = Date.now();
        const overfetchLimit = safeLimit * 3;
        const cleanedQuery = sanitizeLexicalQuery(queryText);
        const sparseQueryInput = buildSparseOrQuery(cleanedQuery);
        const trgmQuery = cleanedQuery.slice(0, 120);
        const ownVisibilitySql = analysisVisibilitySql(userId, projectId);
        // The shared pool is a second source next to the reader's own work, not a replacement:
        // it ignores the project filter (it is other people's work) and its rows are anonymous.
        // Off, the query is exactly what it was before the pool existed.
        const poolAccess = await getPoolReadAccess(userId, resolvedOrgId);
        const readPool = poolAccess.allowed;
        const visibilitySql = readPool
            ? Prisma.sql`(${ownVisibilitySql} OR ${sharedPoolSql(userId)})`
            : ownVisibilitySql;
        // Own visibility is three-valued (a project-less row owned by someone else makes it NULL, not
        // false), and NOT NULL is NULL. IS NOT TRUE turns every non-true case into a definite answer.
        const fromPoolSql = readPool ? Prisma.sql`((${ownVisibilitySql}) IS NOT TRUE)` : Prisma.sql`false`;

        // Pool chunks are embedded by the platform, and dense search only matches vectors from the
        // same model. A reader who indexes with their own key would match the pool by keyword only,
        // so their query is embedded a second time by the platform, for the pool search alone.
        // Reading the pool is their own switch (usePool), and this is the only thing it sends out.
        // It starts now so it runs beside the reader's own embedding instead of after it.
        const poolEmbedPromise = poolAccess.ownKey && typeof embeddingSvc.embedTextWithMeta === 'function'
            ? Promise.resolve()
                .then(() => embeddingSvc.embedTextWithMeta(queryText, { organizationId: null, userId: null, purpose: 'rag_query' }))
                .catch((poolEmbedErr) => {
                    logger.warn({ msg: '[RAG Service] Platform query embedding for the shared pool failed; pool matches by keyword only', error: poolEmbedErr.message });
                    return null;
                })
            : null;

        const embedStart = Date.now();
        let vectorStr = null;
        let queryEmbeddingModel = safeGetEmbeddingModel();
        try {
            if (typeof embeddingSvc.embedTextWithMeta === 'function') {
                const res = await embeddingSvc.embedTextWithMeta(queryText, {
                    organizationId: resolvedOrgId,
                    userId,
                    purpose: 'rag_query'
                });
                if (Array.isArray(res?.vector) && res.vector.length > 0) {
                    vectorStr = `[${res.vector.join(',')}]`;
                    queryEmbeddingModel = res.embeddingModel || queryEmbeddingModel;
                }
            } else if (typeof embeddingSvc.embedText === 'function') {
                const embedding = await embeddingSvc.embedText(queryText);
                if (Array.isArray(embedding) && embedding.length > 0) {
                    vectorStr = `[${embedding.join(',')}]`;
                }
            }
        } catch (embedErr) {
            logger.warn({ msg: '[RAG Service] Dense embedding failed, continuing with lexical/graph fallback', error: embedErr.message });
        }

        let poolVectorStr = null;
        let poolEmbeddingModel = null;
        const poolRes = poolEmbedPromise ? await poolEmbedPromise : null;
        if (Array.isArray(poolRes?.vector) && poolRes.vector.length > 0 && poolRes.embeddingModel) {
            poolVectorStr = `[${poolRes.vector.join(',')}]`;
            poolEmbeddingModel = poolRes.embeddingModel;
        }
        const embedMs = Date.now() - embedStart;

        const sparseActiveChunkSql = Prisma.sql`kc."isActive" = true`;
        const denseActiveChunkSqlFor = (model) => Prisma.sql`
            kc."isActive" = true
            AND (${model}::text IS NULL OR kc."embeddingModel" = ${model})
        `;

        // Own work and pool by default; the second pass for own-key readers passes pool-only.
        const runDenseSearch = async (db, exactScan = false, {
            vector = vectorStr,
            model = queryEmbeddingModel,
            visibility = visibilitySql,
            fromPool = fromPoolSql
        } = {}) => {
            if (!vector) return [];
            const denseActiveChunkSql = denseActiveChunkSqlFor(model);
            if (typeof db.$executeRawUnsafe === 'function') {
                if (exactScan) {
                    await db.$executeRawUnsafe('SET LOCAL enable_indexscan = off').catch(() => {});
                } else {
                    // Enable pgvector 0.8+ iterative HNSW scan inside a savepoint so global HNSW
                    // indexes do not drop filtered tenant matches; gracefully no-ops on older pgvector.
                    await db.$executeRawUnsafe('SAVEPOINT hnsw_iter_scan').catch(() => {});
                    await db.$executeRawUnsafe("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
                        .then(() => db.$executeRawUnsafe('RELEASE SAVEPOINT hnsw_iter_scan').catch(() => {}))
                        .catch(() => db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT hnsw_iter_scan').catch(() => {}));
                }
            }
            return db.$queryRaw`
                SELECT
                    kc.id,
                    kc.hash,
                    kc.type,
                    kc.content,
                    kc."chunkText",
                    kc.tags,
                    kc."qualityScore",
                    kc."sourceAnalysisId",
                    1 - (kc.embedding <=> ${vector}::vector) as similarity,
                    COALESCE(p.name, a.title, 'Historical Project') as source_title,
                    ${fromPool} as from_pool
                FROM "KnowledgeChunk" kc
                JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                LEFT JOIN "Project" p ON a."projectId" = p.id
                WHERE kc.embedding IS NOT NULL
                AND ${denseActiveChunkSql}
                AND ${visibility}
                ORDER BY kc.embedding <=> ${vector}::vector ASC
                LIMIT ${overfetchLimit};
            `;
        };

        const runBoundedRagTx = (work) => (
            typeof prisma.$transaction === 'function'
                ? prisma.$transaction(async (tx) => {
                    if (typeof tx.$executeRawUnsafe === 'function') {
                        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${DEFAULT_RAG_DB_TX_TIMEOUT_MS}'`).catch(() => {});
                        await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3000'").catch(() => {});
                    }
                    return work(tx);
                }, { maxWait: DEFAULT_RAG_DB_MAX_WAIT_MS, timeout: DEFAULT_RAG_DB_TX_TIMEOUT_MS })
                : work(prisma)
        );

        const runDenseTx = (exactScan) => runBoundedRagTx((db) => runDenseSearch(db, exactScan));
        // Second dense pass for own-key readers: the pool only, in the platform's vector space.
        const runPoolDenseTx = () => runBoundedRagTx((db) => runDenseSearch(db, false, {
            vector: poolVectorStr,
            model: poolEmbeddingModel,
            visibility: sharedPoolSql(userId),
            fromPool: Prisma.sql`true`
        }));

        const runSparseQuery = (db) => (
            sparseQueryInput.length > 2
                ? db.$queryRaw`
                    SELECT
                        kc.id,
                        kc.hash,
                        kc.type,
                        kc.content,
                        kc."chunkText",
                        kc.tags,
                        kc."qualityScore",
                        kc."sourceAnalysisId",
                        (
                            COALESCE(ts_rank_cd(kc."contentSearch", websearch_to_tsquery('english', ${sparseQueryInput})), 0)
                            + CASE
                                WHEN length(${trgmQuery}) >= 3 THEN similarity(COALESCE(kc."chunkText", ''), ${trgmQuery}) * 0.35
                                ELSE 0
                              END
                        ) as "lexicalRank",
                        COALESCE(p.name, a.title, 'Historical Project') as source_title,
                        ${fromPoolSql} as from_pool
                    FROM "KnowledgeChunk" kc
                    JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                    LEFT JOIN "Project" p ON a."projectId" = p.id
                    WHERE (
                        kc."contentSearch" @@ websearch_to_tsquery('english', ${sparseQueryInput})
                        OR (length(${trgmQuery}) >= 3 AND COALESCE(kc."chunkText", '') % ${trgmQuery})
                    )
                    AND ${sparseActiveChunkSql}
                    AND ${visibilitySql}
                    ORDER BY "lexicalRank" DESC
                    LIMIT ${overfetchLimit};
                `
                : Promise.resolve([])
        );

        const runSparseSearch = () => (
            sparseQueryInput.length > 2
                ? runBoundedRagTx((db) => runSparseQuery(db)).catch(() => [])
                : Promise.resolve([])
        );

        // Execute dense + sparse sequentially inside one bounded DB slot so a single
        // retrieveContext never consumes two pool connections simultaneously.
        const dbResult = await withRagDbSlot(async () => {
            const denseStart = Date.now();
            let dense = vectorStr ? await runDenseTx(false) : [];
            const dMs = vectorStr ? Date.now() - denseStart : 0;

            const sparseStart = Date.now();
            const sparse = await runSparseSearch();
            const sMs = sparseQueryInput.length > 2 ? Date.now() - sparseStart : 0;

            let underfill = false;
            if (vectorStr && dense.length < safeLimit && typeof prisma.$transaction === 'function') {
                underfill = true;
                dense = await runDenseTx(true).catch(() => dense);
            }
            if (poolVectorStr) {
                const poolDense = await runPoolDenseTx().catch((err) => {
                    logger.warn({ msg: '[RAG Service] Shared pool dense search failed; pool matches by keyword only', error: err.message });
                    return [];
                });
                if (poolDense.length > 0) {
                    const best = new Map();
                    for (const m of [...dense, ...poolDense]) {
                        const prev = best.get(m.id);
                        if (!prev || (m.similarity ?? 0) > (prev.similarity ?? 0)) best.set(m.id, m);
                    }
                    dense = [...best.values()].sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
                }
            }

            return { denseMatches: dense, sparseMatches: sparse, denseMs: dMs, sparseMs: sMs, underfillFallback: underfill };
        });

        const { denseMatches, sparseMatches, denseMs, sparseMs, underfillFallback } = dbResult;

        // 3. Reciprocal Rank Fusion & Optional Feature-Flagged Reranking
        const rankedResults = reciprocalRankFusion(denseMatches, sparseMatches);

        // Admit strong semantic similarity OR real lexical matches without fabricating similarity.
        const thresholdFiltered = rankedResults.filter(m => {
            const hasDenseHit = typeof m.similarity === 'number' && Number.isFinite(m.similarity) && m.similarity >= SIMILARITY_THRESHOLD;
            const hasLexicalHit = typeof m.lexicalRank === 'number' && Number.isFinite(m.lexicalRank) && m.lexicalRank > 0;
            return hasDenseHit || hasLexicalHit;
        });

        const finalRanked = options.rerank === false
            ? thresholdFiltered.slice(0, safeLimit)
            : await rerankWithModelOrFallback(queryText, thresholdFiltered, {
                limit: safeLimit,
                providerConfig: options.providerConfig || null
            });

        // Fail closed: with the pool on, anything not positively marked as the reader's own is
        // treated as pooled, so a NULL or missing flag can never carry a title or id out.
        const isPooled = (m) => readPool && m.from_pool !== false;

        const vectorResults = finalRanked
            .slice(0, safeLimit)
            .map(m => ({
                id: m.id,
                hash: m.hash,
                // A pooled chunk belongs to someone else: no title, no analysis id, so neither
                // reaches a prompt, a log or a checkpoint under this reader's name.
                sourceAnalysisId: isPooled(m) ? null : m.sourceAnalysisId,
                ...(isPooled(m) ? { fromPool: true } : {}),
                type: m.type,
                content: m.content,
                ...(m.chunkText ? { chunkText: m.chunkText } : {}),
                similarity: typeof m.similarity === 'number' && Number.isFinite(m.similarity) ? m.similarity : null,
                lexicalRank: typeof m.lexicalRank === 'number' && Number.isFinite(m.lexicalRank) ? m.lexicalRank : null,
                qualityScore: m.qualityScore,
                normalizedQualityScore: m.normalizedQualityScore,
                finalScore: m.finalScore,
                tags: m.tags,
                sourceTitle: isPooled(m) ? null : m.source_title
            }));

        // 4. Graph Retrieval (If Project Context exists and caller requests graph context)
        if (projectId && includeGraph) {
            const stopWords = new Set(['The', 'And', 'For', 'This', 'That', 'With', 'From', 'Moreover', 'However', 'Furthermore']);
            const matches = queryText.match(/[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+)*/g) || [];
            const potentialEntities = [...new Set(
                matches.flatMap(phrase => {
                    const tokens = phrase.split(/\s+/);
                    const filtered = tokens.filter(w => !stopWords.has(w));
                    return tokens.length > 1 && filtered.length > 0 ? [phrase, ...filtered] : filtered;
                })
            )];

            if (potentialEntities.length > 0) {
                const graphContext = await traverseGraph(potentialEntities, projectId, 1, prisma, userId);
                if (graphContext) {
                    vectorResults.push({
                        id: `graph:${projectId}`,
                        type: 'GRAPH_RELATIONSHIPS',
                        content: graphContext,
                        similarity: 1.0,
                        finalScore: Number.MAX_SAFE_INTEGER,
                        qualityScore: 1.0,
                        sourceTitle: 'System Knowledge Graph'
                    });
                }
            }
        }

        const topSimilarity = vectorResults.reduce((max, r) => (
            typeof r.similarity === 'number' && r.type !== 'GRAPH_RELATIONSHIPS' && r.similarity > max ? r.similarity : max
        ), 0);

        logger.info?.({
            msg: '[RAG Service] Retrieval telemetry',
            userId,
            projectId,
            embedMs,
            denseMs,
            sparseMs,
            totalMs: Date.now() - startedAt,
            underfillFallback,
            denseCount: denseMatches.length,
            sparseCount: sparseMatches.length,
            fusedCount: rankedResults.length,
            returnedCount: vectorResults.length,
            topSimilarity
        });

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

    // Prioritization: 1. Graph relationships, 2. Fused relevance (`finalScore`), 3. Similarity / Quality tie-breakers
    const sortedChunks = [...chunks].sort((a, b) => {
        if (a.type === 'GRAPH_RELATIONSHIPS' && b.type !== 'GRAPH_RELATIONSHIPS') return -1;
        if (b.type === 'GRAPH_RELATIONSHIPS' && a.type !== 'GRAPH_RELATIONSHIPS') return 1;
        const scoreA = typeof a.finalScore === 'number' ? a.finalScore : (typeof a.similarity === 'number' ? a.similarity : 0);
        const scoreB = typeof b.finalScore === 'number' ? b.finalScore : (typeof b.similarity === 'number' ? b.similarity : 0);
        if (scoreB !== scoreA) return scoreB - scoreA;
        return normalizeQualityScore(b.qualityScore) - normalizeQualityScore(a.qualityScore);
    });

    try {
        for (let i = 0; i < sortedChunks.length; i++) {
            const chunk = sortedChunks[i];
            const sourceInfo = chunk.sourceTitle ? ` (from ${chunk.sourceTitle})` : "";
            const refTag = chunk.id ? ` [REF ${String(chunk.id).slice(0, 8)}]` : "";
            const normalizedQ = normalizeQualityScore(chunk.qualityScore);
            const qualityLabel = normalizedQ >= 0.85 ? " [GOLD STANDARD]" : "";

            let chunkText = `--- REFERENCE ${i + 1}${refTag} (${chunk.type}${sourceInfo})${qualityLabel} ---\n`;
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
export const searchGoldStandardFragments = async (query, type = null, userId, options = {}) => {
    if (!userId) {
        throw new Error('searchGoldStandardFragments requires a userId — suggestions are scoped to the requesting user');
    }

    try {
        let resolvedOrgId = options?.organizationId || null;
        if (!resolvedOrgId && options?.projectId && (typeof prisma.project?.findUnique === 'function' || typeof prisma.project?.findFirst === 'function')) {
            const access = await resolveProjectAccess(options.projectId, userId).catch(() => null);
            if (!access) return [];
            resolvedOrgId = access?.project?.organizationId || access?.project?.team?.organizationId || null;
        }

        let embedding = null;
        let activeEmbeddingModel = safeGetEmbeddingModel();
        if (typeof embeddingSvc.embedTextWithMeta === 'function') {
            const res = await embeddingSvc.embedTextWithMeta(query, {
                userId,
                organizationId: resolvedOrgId,
                purpose: 'rag_query'
            });
            embedding = res?.vector || null;
            activeEmbeddingModel = res?.embeddingModel || activeEmbeddingModel;
        } else if (typeof embeddingSvc.embedText === 'function') {
            embedding = await embeddingSvc.embedText(query);
        }
        if (!Array.isArray(embedding) || embedding.length === 0) return [];
        const vectorStr = `[${embedding.join(',')}]`;
        const visibilitySql = analysisVisibilitySql(userId, null);

        const matches = await prisma.$queryRaw`
            SELECT
                kc.id, kc.type, kc.content, kc."chunkText", kc.tags, kc."qualityScore",
                COALESCE(p.name, a.title, 'Historical Project') as "sourceTitle"
            FROM "KnowledgeChunk" kc
            JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
            LEFT JOIN "Project" p ON a."projectId" = p.id
            WHERE kc.embedding IS NOT NULL
            AND kc."isActive" = true
            -- A suggestion is appended to the document as a feature, so only statements qualify.
            AND COALESCE(kc.metadata->>'kind', 'requirement') IN ('requirement', 'feature')
            AND (${activeEmbeddingModel}::text IS NULL OR kc."embeddingModel" = ${activeEmbeddingModel})
            AND a."isFinalized" = true
            AND ${visibilitySql}
            ${type ? Prisma.sql`AND kc.type = ${type}` : Prisma.sql``}
            AND (
                CASE
                    WHEN kc."qualityScore" > 10 THEN kc."qualityScore" / 100.0
                    WHEN kc."qualityScore" > 1 THEN kc."qualityScore" / 10.0
                    ELSE kc."qualityScore"
                END
            ) >= 0.70
            ORDER BY kc.embedding <=> ${vectorStr}::vector ASC
            LIMIT 5;
        `;

        return matches;
    } catch (error) {
        logger.error({ msg: "[RAG Service] Gold Standard search failed", error: error.message });
        return [];
    }
};
