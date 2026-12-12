import { Prisma } from '../../generated/prisma/index.js';
import prisma from '../../config/prisma.js';
import * as embeddingSvc from './embeddingService.js';
import { fuseByRelevance, normalizeQualityScore, rerankWithModelOrFallback } from './rerankService.js';
import { getEmbeddingModel } from '../../config/models.js';
import logger from '../../config/logger.js';
import { traverseGraph } from './graphService.js';
import { analysisVisibilitySql, analysisWorkspaceVisibilitySql, personalAnalysisVisibilitySql, resolveProjectAccess } from '../../utils/ownership.js';
import { getPoolReadAccess, sharedPoolSql } from '../sharedKnowledgeService.js';
import { borrowFromWorkspace } from './retrievalContext.js';
import { extractRequirementIds, followRequirementLinks, MAX_LINKED_ROWS } from './requirementLinks.js';

// Global token limit for context injection (Layer 5 policy)
// Increased to 32k tokens to leverage Gemini 2.5 Pro/Flash capacity while staying within Free Tier TPM limits.
const CONTEXT_TOKEN_LIMIT = 32768;
const MAX_CONTEXT_CHUNKS_PER_SOURCE = 8;
const MAX_DIRECT_CONTEXT_CHUNKS_PER_SOURCE = 200;
const DEFAULT_RETRIEVAL_LIMIT = 5;
const SIMILARITY_THRESHOLD = 0.25;
const MAX_LINK_INDEX_ROWS = 5000;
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
 * True when everyone who can read this project could also be shown the rest of its workspace: no
 * project guest from outside the team (or, for a project with no team, outside the organization).
 */
const noOutsideReadersSql = (project) => (project.teamId
    ? Prisma.sql`NOT EXISTS (
        SELECT 1 FROM "project_members" pm
        WHERE pm."projectId" = ${project.id}
            AND pm."userId" NOT IN (SELECT "userId" FROM "team_members" WHERE "teamId" = ${project.teamId})
            AND pm."userId" NOT IN (SELECT "ownerId" FROM "teams" WHERE id = ${project.teamId})
    )`
    : Prisma.sql`NOT EXISTS (
        SELECT 1 FROM "project_members" pm
        WHERE pm."projectId" = ${project.id}
            AND pm."userId" NOT IN (SELECT "userId" FROM "organization_members" WHERE "organizationId" = ${project.organizationId})
            AND pm."userId" NOT IN (SELECT "ownerId" FROM "organizations" WHERE id = ${project.organizationId})
    )`);

/**
 * Retrieves granular knowledge chunks based on hybrid semantic + lexical search, fused by relevance.
 * Scoped strictly to the requesting user's authorized personal, project, and team corpora.
 */
/**
 * Who may see what for one reader in one project: project access (null when denied), the
 * organization, and shared-pool access. A search of many queries resolves this once.
 */
const resolveRetrievalScope = async ({ userId, projectId = null, organizationId = null }) => {
    let resolvedOrgId = organizationId || null;
    let resolvedProject = null;
    // Fail closed when an explicit projectId is passed and caller lacks project access.
    if (projectId && (typeof prisma.project?.findUnique === 'function' || typeof prisma.project?.findFirst === 'function')) {
        const access = await resolveProjectAccess(projectId, userId).catch(() => null);
        if (!access) return { denied: true };
        resolvedProject = access.project;
        resolvedOrgId = resolvedOrgId || resolvedProject?.organizationId || resolvedProject?.team?.organizationId || null;
    }
    const poolAccess = await getPoolReadAccess(userId, resolvedOrgId);
    return { denied: false, resolvedProject, resolvedOrgId, poolAccess };
};

const embedQueries = async (queries, context, label) => {
    if (typeof embeddingSvc.embedBatchWithMeta !== 'function') return [];
    try {
        const res = await embeddingSvc.embedBatchWithMeta(queries, context);
        return queries.map((_, index) => {
            const vector = res?.vectors?.[index];
            return Array.isArray(vector) && vector.length > 0 ? { vector, embeddingModel: res.embeddingModel || null } : null;
        });
    } catch (err) {
        logger.warn({ msg: `[RAG Service] Batch ${label} embedding failed; each search embeds its own query`, error: err.message });
        return [];
    }
};

/**
 * Prepare a search of many queries for one reader: access is resolved once and every query is
 * embedded in one call (two for a reader who indexes with their own key and reads the pool),
 * instead of once per query. Pass the result to retrieveContext as `options.batch` with the
 * query's position as `options.batchIndex`. A query the batch has no vector for is embedded on
 * its own, as before.
 */
export const prepareBatchRetrieval = async (queries, { userId, projectId = null, organizationId = null } = {}) => {
    if (!userId) {
        throw new Error('prepareBatchRetrieval requires a userId — retrieval is scoped to the requesting user');
    }
    const list = Array.isArray(queries) ? queries : [];
    if (process.env.MOCK_AI === 'true' || list.length === 0) {
        return { userId, projectId, scope: null, embeddings: [], poolEmbeddings: [] };
    }
    const scope = await resolveRetrievalScope({ userId, projectId, organizationId });
    if (scope.denied) return { userId, projectId, scope, embeddings: [], poolEmbeddings: [] };
    const [embeddings, poolEmbeddings] = await Promise.all([
        embedQueries(list, { organizationId: scope.resolvedOrgId, userId, purpose: 'rag_query' }, 'query'),
        // Pool chunks are embedded by the platform, so an own-key reader's queries are embedded
        // a second time by the platform, for the pool search alone (see retrieveContext).
        scope.poolAccess?.ownKey
            ? embedQueries(list, { organizationId: null, userId: null, purpose: 'rag_query' }, 'pool query')
            : []
    ]);
    return { userId, projectId, scope, embeddings, poolEmbeddings };
};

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

        // A batch prepared for this same reader and project carries the scope and the query's
        // vectors; anything else resolves them here, as a single search always has.
        const batch = options.batch && options.batch.userId === userId && options.batch.projectId === projectId && options.batch.scope
            ? options.batch
            : null;
        const batchIndex = Number.isInteger(options.batchIndex) ? options.batchIndex : -1;
        const scope = batch ? batch.scope : await resolveRetrievalScope({ userId, projectId, organizationId: options.organizationId });
        if (scope.denied) {
            return [];
        }
        const { resolvedOrgId, resolvedProject, poolAccess } = scope;
        const batchedEmbedding = batch ? batch.embeddings[batchIndex] : null;
        const batchedPoolEmbedding = batch ? batch.poolEmbeddings[batchIndex] : null;

        const startedAt = Date.now();
        const overfetchLimit = safeLimit * 3;
        const cleanedQuery = sanitizeLexicalQuery(queryText);
        const sparseQueryInput = buildSparseOrQuery(cleanedQuery);
        const trgmQuery = cleanedQuery.slice(0, 120);
        const ownVisibilitySql = projectId
            ? analysisVisibilitySql(userId, projectId)
            : personalAnalysisVisibilitySql(userId);
        // Team and organization work also looks at the workspace's other projects, searched on their
        // own so that they can never crowd this project's results out.
        const sharesWorkspace = Boolean(projectId && (resolvedProject?.teamId || resolvedProject?.organizationId));
        const workspaceVisibilitySql = sharesWorkspace ? analysisWorkspaceVisibilitySql(userId, resolvedProject) : null;
        const otherProjectsSql = sharesWorkspace
            ? Prisma.sql`${workspaceVisibilitySql} AND a."projectId" <> ${projectId}
                AND ${noOutsideReadersSql(resolvedProject)}`
            : null;
        const exactReqIds = extractRequirementIds(queryText);
        // The shared pool is a second source next to the reader's own work, not a replacement:
        // it ignores the project filter (it is other people's work) and its rows are anonymous.
        // Off, the query is exactly what it was before the pool existed.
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
        const poolEmbedPromise = batchedPoolEmbedding
            ? Promise.resolve(batchedPoolEmbedding)
            : poolAccess.ownKey && typeof embeddingSvc.embedTextWithMeta === 'function'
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
            if (batchedEmbedding) {
                vectorStr = `[${batchedEmbedding.vector.join(',')}]`;
                queryEmbeddingModel = batchedEmbedding.embeddingModel || queryEmbeddingModel;
            } else if (typeof embeddingSvc.embedTextWithMeta === 'function') {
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
                    a."projectId" as project_id,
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

        const runSparseQuery = (db, { visibility = visibilitySql, fromPool = fromPoolSql } = {}) => (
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
                        a."projectId" as project_id,
                        (
                            COALESCE(ts_rank_cd(kc."contentSearch", websearch_to_tsquery('english', ${sparseQueryInput})), 0)
                            + CASE
                                WHEN length(${trgmQuery}) >= 3 THEN similarity(COALESCE(kc."chunkText", ''), ${trgmQuery}) * 0.35
                                ELSE 0
                              END
                        ) as "lexicalRank",
                        COALESCE(p.name, a.title, 'Historical Project') as source_title,
                        ${fromPool} as from_pool
                    FROM "KnowledgeChunk" kc
                    JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                    LEFT JOIN "Project" p ON a."projectId" = p.id
                    WHERE (
                        kc."contentSearch" @@ websearch_to_tsquery('english', ${sparseQueryInput})
                        OR (length(${trgmQuery}) >= 3 AND COALESCE(kc."chunkText", '') % ${trgmQuery})
                    )
                    AND ${sparseActiveChunkSql}
                    AND ${visibility}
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

        const runExactRequirementSearch = () => exactReqIds.length
            ? runBoundedRagTx(async (db) => await db.$queryRaw`
                SELECT exact.*
                FROM (
                    SELECT kc.id, kc.hash, kc.type, kc.content, kc."chunkText", kc.tags,
                        kc."qualityScore", kc."sourceAnalysisId", a."projectId" as project_id, a.version,
                        NULL::float8 as similarity, 1::float8 as "lexicalRank",
                        COALESCE(p.name, a.title, 'Historical Project') as source_title,
                        kc.metadata->>'reqId' as req_id, COALESCE(a."rootId", a.id) as lineage,
                        false as from_pool, true as exact_req,
                        kc."chunkIndex",
                        -- Every part of the newest version's statement shares rank 1.
                        DENSE_RANK() OVER (
                            PARTITION BY COALESCE(a."rootId", a.id), kc.metadata->>'reqId'
                            ORDER BY a.version DESC, (kc.metadata->>'kind' = 'requirement') DESC
                        ) as req_version_rank
                    FROM "KnowledgeChunk" kc
                    JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                    LEFT JOIN "Project" p ON a."projectId" = p.id
                    WHERE kc."isActive" = true AND a."isFinalized" = true
                        AND kc.metadata->>'reqId' IN (${Prisma.join(exactReqIds)})
                        AND ${ownVisibilitySql}
                        -- An ID dropped by a newer version is not current, even if old rows linger.
                        AND NOT EXISTS (
                            SELECT 1 FROM "Analysis" newer
                            JOIN "KnowledgeChunk" k ON k."sourceAnalysisId" = newer.id AND k."isActive" = true
                            WHERE newer."rootId" = COALESCE(a."rootId", a.id) AND newer."isFinalized" = true
                                AND newer.version > a.version
                        )
                ) exact
                WHERE exact.req_version_rank = 1
                ORDER BY exact.version DESC, exact."chunkIndex" ASC
                LIMIT ${MAX_LINKED_ROWS};
            ` || []).catch((err) => {
                logger.warn({ msg: '[RAG Service] Exact requirement lookup failed', error: err.message });
                return [];
            })
            : Promise.resolve([]);

        // Execute dense + sparse sequentially inside one bounded DB slot so a single
        // retrieveContext never consumes two pool connections simultaneously.
        const dbResult = await withRagDbSlot(async () => {
            const denseStart = Date.now();
            let dense = vectorStr ? await runDenseTx(false) : [];
            const dMs = vectorStr ? Date.now() - denseStart : 0;

            const sparseStart = Date.now();
            const sparse = await runSparseSearch();
            const exact = await runExactRequirementSearch();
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

            let otherDense = [];
            let otherSparse = [];
            if (otherProjectsSql) {
                const scope = { visibility: otherProjectsSql, fromPool: Prisma.sql`false` };
                const skipped = (err) => {
                    logger.warn({ msg: '[RAG Service] Search of the workspace\'s other projects failed', error: err.message });
                    return [];
                };
                if (vectorStr) otherDense = await runBoundedRagTx((db) => runDenseSearch(db, false, scope)).catch(skipped);
                if (sparseQueryInput.length > 2) otherSparse = await runBoundedRagTx((db) => runSparseQuery(db, scope)).catch(skipped);
            }

            return { otherDense, otherSparse, denseMatches: dense, sparseMatches: sparse, exactMatches: exact, denseMs: dMs, sparseMs: sMs, underfillFallback: underfill };
        });

        const { otherDense, otherSparse, denseMatches, sparseMatches, exactMatches, denseMs, sparseMs, underfillFallback } = dbResult;

        // 3. Fusion by relevance & optional feature-flagged reranking
        const rankedResults = fuseByRelevance(denseMatches, sparseMatches);

        // Admit strong semantic similarity OR real lexical matches without fabricating similarity.
        const relevant = (m) => {
            const hasDenseHit = typeof m.similarity === 'number' && Number.isFinite(m.similarity) && m.similarity >= SIMILARITY_THRESHOLD;
            const hasLexicalHit = typeof m.lexicalRank === 'number' && Number.isFinite(m.lexicalRank) && m.lexicalRank > 0;
            return hasDenseHit || hasLexicalHit;
        };

        // Requirements named by ID come first, and leave at least half the places to the search.
        const exactIds = new Set(exactMatches.map((match) => match.id));
        const otherRanked = fuseByRelevance(otherDense, otherSparse);
        const searched = [...rankedResults, ...otherRanked].some((m) => !exactIds.has(m.id) && relevant(m));
        // Places are counted in requirements, so the parts of a long one take only one.
        const exactKey = (m) => (m.req_id ? `${m.lineage}\u0000${m.req_id}` : m.id);
        const placedRequirements = new Set([...new Set(exactMatches.map(exactKey))]
            .slice(0, searched ? Math.max(1, Math.floor(safeLimit / 2)) : safeLimit));
        const exactPriority = exactMatches.filter((m) => placedRequirements.has(exactKey(m)));
        const placed = new Set(exactPriority.map((match) => match.id));
        const ownCandidates = rankedResults.filter((m) => !placed.has(m.id) && relevant(m));
        const otherCandidates = otherRanked.filter((m) => !placed.has(m.id) && relevant(m));
        const remainingLimit = Math.max(0, safeLimit - placedRequirements.size);
        const extraParts = exactPriority.length - placedRequirements.size;

        const rank = async (candidates) => {
            if (remainingLimit === 0 || candidates.length === 0) return [];
            return options.rerank === false
                ? candidates.slice(0, remainingLimit)
                : rerankWithModelOrFallback(queryText, candidates, {
                    limit: remainingLimit,
                    providerConfig: options.providerConfig || null
                });
        };
        const finalRanked = [
            ...exactPriority,
            ...borrowFromWorkspace(await rank(ownCandidates), await rank(otherCandidates), remainingLimit)
        ];

        // Fail closed: with the pool on, anything not positively marked as the reader's own is
        // treated as pooled, so a NULL or missing flag can never carry a title or id out.
        const isPooled = (m) => readPool && m.from_pool !== false;

        const vectorResults = finalRanked
            .slice(0, safeLimit + extraParts)
            .map(m => ({
                id: m.id,
                hash: m.hash,
                // A pooled chunk belongs to someone else: no title, no analysis id, so neither
                // reaches a prompt, a log or a checkpoint under this reader's name.
                sourceAnalysisId: isPooled(m) ? null : m.sourceAnalysisId,
                ...(isPooled(m) ? { fromPool: true } : {}),
                type: m.type,
                ...(m.exact_req || exactIds.has(m.id) ? { exactRequirementMatch: true } : {}),
                ...(projectId && m.project_id === projectId ? { sameProject: true } : {}),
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

/** Read active finalized rows directly for authoritative history and linked suite inputs. */
export const retrieveDirectAnalysisChunks = async ({ userId, projectId = null, rootId = null, sourceAnalysisIds = [] } = {}) => {
    if (!userId) throw new Error('retrieveDirectAnalysisChunks requires a userId');
    if (!rootId && sourceAnalysisIds.length === 0) return [];
    try {
        let project = null;
        if (projectId) {
            const access = await resolveProjectAccess(projectId, userId).catch(() => null);
            if (!access) return [];
            project = access.project;
        }
        // History and linked documents live in the current project; nothing else is read for them.
        const visibility = project
            ? analysisVisibilitySql(userId, projectId)
            : personalAnalysisVisibilitySql(userId);
        const sources = [...new Set(sourceAnalysisIds.filter(Boolean))];
        const sourceFilter = sources.length
            ? Prisma.sql`a.id IN (${Prisma.join(sources)})`
            : Prisma.sql`a.id = (
                SELECT a.id FROM "Analysis" a
                WHERE (a.id = ${rootId} OR a."rootId" = ${rootId})
                    AND a."isFinalized" = true
                    AND EXISTS (SELECT 1 FROM "KnowledgeChunk" k WHERE k."sourceAnalysisId" = a.id AND k."isActive" = true)
                    AND ${visibility}
                ORDER BY a.version DESC LIMIT 1
            )`;
        const rows = await prisma.$queryRaw`
            SELECT context.id, context.hash, context.type, context.content, context."chunkText", context.tags,
                context."qualityScore", context."sourceAnalysisId", context.project_id,
                context.source_title, context.version, context.metadata
            FROM (
                SELECT kc.id, kc.hash, kc.type, kc.content, kc."chunkText", kc.tags,
                    kc."qualityScore", kc."sourceAnalysisId", a."projectId" as project_id,
                    a.title as source_title, a.version, kc.metadata,
                    ROW_NUMBER() OVER (
                        PARTITION BY a.id
                        ORDER BY CASE
                            WHEN kc.metadata->>'kind' = 'requirement' OR kc.type = 'TABLE_ROW' THEN 0
                            ELSE 1
                        END ASC, kc."chunkIndex" ASC
                    ) as source_rank
                FROM "KnowledgeChunk" kc
                JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
                WHERE a."isFinalized" = true AND kc."isActive" = true
                    AND ${sourceFilter} AND ${visibility}
            ) context
            -- Documents above 200 active chunks retain requirement/table rows first, then
            -- prose and diagrams by chunk order; remaining lower-priority rows are omitted.
            WHERE context.source_rank <= ${MAX_DIRECT_CONTEXT_CHUNKS_PER_SOURCE}
            ORDER BY context.version DESC, context.source_rank ASC;
        `;
        return rows.map((row) => ({ ...row, sourceTitle: row.source_title, sameProject: Boolean(projectId) }));
    } catch (error) {
        logger.warn({ msg: '[RAG Service] Direct finalized-document lookup failed', error: error.message });
        return [];
    }
};

/**
 * The requirements a request names by ID, and the rows linked to them by traceability. Read from
 * the current project (or the caller's own loose work, without links), straight from the index.
 */
export const retrieveNamedRequirements = async ({ userId, projectId = null, text = '' } = {}) => {
    if (!userId) throw new Error('retrieveNamedRequirements requires a userId');
    const ids = extractRequirementIds(text);
    if (ids.length === 0) return [];
    try {
        if (projectId && !(await resolveProjectAccess(projectId, userId).catch(() => null))) return [];
        const visibility = projectId
            ? analysisVisibilitySql(userId, projectId)
            : personalAnalysisVisibilitySql(userId);
        const index = await prisma.$queryRaw`
            SELECT kc.id, kc.metadata->>'reqId' as "reqId", kc.metadata->'upstreamIds' as "upstreamIds",
                kc.metadata->>'kind' as kind, COALESCE(a."rootId", a.id) as lineage, a.version
            FROM "KnowledgeChunk" kc
            JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
            WHERE kc."isActive" = true AND a."isFinalized" = true
                AND kc.metadata->>'reqId' IS NOT NULL AND ${visibility}
            ORDER BY a.version DESC, kc."chunkIndex" ASC
            LIMIT ${MAX_LINK_INDEX_ROWS};
        `;
        const found = followRequirementLinks(index, ids);
        // Loose documents have no project to link within: only what was named comes back.
        const linked = projectId ? found.linked : [];
        const chosen = [...found.named, ...linked];
        if (chosen.length === 0) return [];
        const rows = await prisma.$queryRaw`
            SELECT kc.id, kc.hash, kc.type, kc.content, kc."chunkText", kc.tags, kc."qualityScore",
                kc."sourceAnalysisId", a."projectId" as project_id, a.title as source_title
            FROM "KnowledgeChunk" kc
            JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
            WHERE kc.id IN (${Prisma.join(chosen)}) AND kc."isActive" = true AND ${visibility};
        `;
        const byId = new Map(rows.map((row) => [row.id, row]));
        const named = new Set(found.named);
        return chosen.filter((id) => byId.has(id)).map((id) => ({
            ...byId.get(id),
            sourceTitle: byId.get(id).source_title,
            sameProject: Boolean(projectId),
            ...(named.has(id) ? { exactRequirementMatch: true } : { contextCategory: 'depends' })
        }));
    } catch (error) {
        logger.warn({ msg: '[RAG Service] Named requirement lookup failed', error: error.message });
        return [];
    }
};

/**
 * Formats retrieved chunks into a string for LLM prompt injection with token-awareness.
 * PILLAR 2: Aggressive prioritization of high-quality chunks.
 */
export const formatRagContext = async (chunks) => {
    if (!chunks || chunks.length === 0) return "";

    const header = "\n[RELEVANT_KNOWLEDGE_BASE_CONTEXT_START]\nPrevious-version and linked-suite rows are authoritative: preserve their requirement IDs. Similar-work rows are examples only; borrow ideas from them, never their IDs.\n\n";
    // Use character-based token estimation (~4 chars/token) to avoid N+1 API calls
    const estimateTokens = (text) => Math.ceil(text.length / 4);

    const score = (a) => typeof a.finalScore === 'number' ? a.finalScore : (typeof a.similarity === 'number' ? a.similarity : 0);
    const sortByRelevance = (a, b) => (score(b) - score(a))
        || (normalizeQualityScore(b.qualityScore) - normalizeQualityScore(a.qualityScore));
    // Other documents are limited so one cannot fill the prompt; this project's own are not.
    const capSources = (items) => {
        const counts = new Map();
        return items.filter((chunk) => {
            if (chunk.sameProject) return true;
            const key = chunk.sourceAnalysisId || chunk.sourceTitle || chunk.id || 'unknown';
            const count = counts.get(key) || 0;
            if (count >= MAX_CONTEXT_CHUNKS_PER_SOURCE) return false;
            counts.set(key, count + 1);
            return true;
        });
    };

    const groups = { graph: [], previous: [], linked: [], named: [], depends: [], similar: [] };
    for (const chunk of chunks) {
        if (chunk.type === 'GRAPH_RELATIONSHIPS') groups.graph.push(chunk);
        else if (chunk.contextCategory === 'previous') groups.previous.push(chunk);
        else if (chunk.contextCategory === 'linked') groups.linked.push(chunk);
        else if (chunk.exactRequirementMatch) groups.named.push(chunk);
        else if (chunk.contextCategory === 'depends') groups.depends.push(chunk);
        else groups.similar.push(chunk);
    }
    const sections = [
        { label: '', items: groups.graph },
        { label: '[PREVIOUS VERSION OF THIS DOCUMENT — keep these IDs unchanged]', items: groups.previous.sort(sortByRelevance) },
        { label: '[LINKED SUITE DOCUMENTS — preserve their upstream IDs]', items: groups.linked.sort(sortByRelevance) },
        { label: '[REQUIREMENTS NAMED IN THE REQUEST — keep these IDs]', items: groups.named },
        { label: '[ROWS LINKED TO THE NAMED REQUIREMENTS — keep their IDs and check each against the change]', items: groups.depends },
        { label: '[SIMILAR WORK — borrow patterns only; do not reuse its IDs]', items: capSources(groups.similar.sort((a, b) => Number(Boolean(b.sameProject)) - Number(Boolean(a.sameProject)) || sortByRelevance(a, b))) }
    ].filter((section) => section.items.length > 0);

    try {
        const render = (chunk, number) => {
            const sourceInfo = chunk.sourceTitle ? ` (from ${chunk.sourceTitle})` : "";
            const refTag = chunk.id ? ` [REF ${String(chunk.id).slice(0, 8)}]` : "";
            const qualityLabel = normalizeQualityScore(chunk.qualityScore) >= 0.85 ? " [GOLD STANDARD]" : "";
            let contentStr = JSON.stringify(chunk.content);
            // Per-chunk safety cap before token check
            if (contentStr.length > 10000) {
                contentStr = contentStr.substring(0, 10000) + "... [DOC_SLICE] ...";
            }
            return `--- REFERENCE ${number}${refTag} (${chunk.type}${sourceInfo})${qualityLabel} ---\n${contentStr}\n\n`;
        };

        let number = 0;
        for (const section of sections) {
            section.entries = section.items.map((chunk) => render(chunk, ++number));
            section.size = section.entries.reduce((sum, entry) => sum + estimateTokens(entry), 0);
        }
        // Every section gets a fair share of the budget, and small ones hand the rest on.
        let left = CONTEXT_TOKEN_LIMIT - estimateTokens(header);
        [...sections].sort((a, b) => a.size - b.size).forEach((section, index, all) => {
            section.share = Math.min(section.size, Math.floor(left / (all.length - index)));
            left -= section.share;
        });

        let formattedContext = header;
        let omitted = false;
        for (const section of sections) {
            if (section.label) formattedContext += `\n${section.label}\n`;
            let used = 0;
            for (const entry of section.entries) {
                used += estimateTokens(entry);
                if (used > section.share) { omitted = true; break; }
                formattedContext += entry;
            }
        }
        if (omitted) formattedContext += "--- [32768 TOKEN BUDGET REACHED: ADDITIONAL CONTEXT OMITTED] ---\n";
        return `${formattedContext}[RELEVANT_KNOWLEDGE_BASE_CONTEXT_END]\n`;
    } catch (tokenError) {
        logger.warn({ msg: "[RAG Service] Token counting failed, falling back to simple slicing", error: tokenError.message });
        return chunks.map(c => JSON.stringify(c.content)).join("\n\n").substring(0, 100000);
    }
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
