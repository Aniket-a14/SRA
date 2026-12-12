import prisma from '../../config/prisma.js';
import * as embeddingSvc from './embeddingService.js';
import logger from '../../config/logger.js';
import { analysisVisibilitySql } from '../../utils/ownership.js';
import { readBrief, briefToText } from './redactPersonalData.js';

/**
 * Look for an existing finalized analysis close enough to reuse, referenced or drawn on.
 *
 * Scoped to the caller. Unscoped, this compared the submitted text against every finalized
 * analysis on the platform and returned the winning row's **id** plus a similarity score in
 * the `POST /analyze` response — so submitting text told you whether any other customer had
 * a near-identical specification, and handed you the identifier for it.
 *
 * @param {string} text
 * @param {string} userId - required; a reuse candidate is only ever your own prior work
 */
export const findReuseCandidate = async (text, userId, options = {}) => {
    let reuseMetadata = { found: false };

    if (!userId) {
        throw new Error('findReuseCandidate requires a userId — reuse candidates are scoped to the requesting user');
    }

    try {
        if (process.env.MOCK_AI !== 'true') {
            let embeddingVector = null;
            let embeddingModel = null;
            if (typeof embeddingSvc.embedTextWithMeta === 'function') {
                const res = await embeddingSvc.embedTextWithMeta(briefToText(readBrief(text)), {
                    userId,
                    organizationId: options?.organizationId || null,
                    purpose: 'reuse_check'
                });
                embeddingVector = res?.vector || null;
                embeddingModel = res?.embeddingModel || null;
            } else if (typeof embeddingSvc.embedText === 'function') {
                embeddingVector = await embeddingSvc.embedText(briefToText(readBrief(text)));
            }

            // Search for similar analyses (cosine distance) with iterative HNSW scan + exact fallback
            if (embeddingVector && embeddingVector.length > 0) {
                const vectorString = `[${embeddingVector.join(',')}]`;
                const visibilityClause = analysisVisibilitySql(userId, null);

                const queryReuse = async (db, exactFallback = false) => {
                    if (typeof db.$executeRawUnsafe === 'function') {
                        if (exactFallback) {
                            await db.$executeRawUnsafe('SET LOCAL enable_indexscan = off').catch(() => {});
                        } else {
                            await db.$executeRawUnsafe('SAVEPOINT hnsw_iter_scan').catch(() => {});
                            await db.$executeRawUnsafe("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
                                .then(() => db.$executeRawUnsafe('RELEASE SAVEPOINT hnsw_iter_scan').catch(() => {}))
                                .catch(() => db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT hnsw_iter_scan').catch(() => {}));
                        }
                    }
                    return db.$queryRaw`
                        SELECT a.id, 1 - (a."vectorSignature" <=> ${vectorString}::vector) as similarity
                        FROM "Analysis" a
                        WHERE a."isFinalized" = true
                        AND a."vectorSignature" IS NOT NULL
                        AND (${embeddingModel}::text IS NULL OR a."embeddingModel" = ${embeddingModel})
                        AND ${visibilityClause}
                        ORDER BY a."vectorSignature" <=> ${vectorString}::vector ASC
                        LIMIT 1;
                    `;
                };

                let matches = typeof prisma.$transaction === 'function'
                    ? await prisma.$transaction((tx) => queryReuse(tx, false))
                    : await queryReuse(prisma, false);

                if ((!matches || matches.length === 0) && typeof prisma.$transaction === 'function') {
                    matches = await prisma.$transaction((tx) => queryReuse(tx, true)).catch(() => matches);
                }

                if (matches && matches.length > 0) {
                    const match = matches[0];
                    const similarity = match.similarity;

                    if (similarity > 0.90) {
                        reuseMetadata = { found: true, id: match.id, similarity, type: 'EXACT', behavior: 'REUSE_CANDIDATE' };
                    } else if (similarity >= 0.60) {
                        reuseMetadata = { found: true, id: match.id, similarity, type: 'HIGH', behavior: 'REFERENCE' };
                    } else if (similarity >= 0.30) {
                        reuseMetadata = { found: true, id: match.id, similarity, type: 'PARTIAL', behavior: 'CONTEXT' };
                    } else if (similarity >= 0.15) {
                        reuseMetadata = { found: true, id: match.id, similarity, type: 'LOW', behavior: 'IGNORE' };
                    }
                }

                if (reuseMetadata.found) {
                    logger.info({ msg: `[Reuse] Found ${reuseMetadata.type} match`, id: reuseMetadata.id });
                }
            }
        }
    } catch (e) {
        logger.warn({ msg: "[Reuse] Search failed", error: e.message });
    }

    return reuseMetadata;
};
