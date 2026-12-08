import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';

/** How many times the queue redelivers a failed graph job. */
export const GRAPH_JOB_RETRIES = 2;

/** A build still "running" after this long lost its worker and will not report back. */
const STALE_AFTER_MS = 10 * 60 * 1000;

const NO_KEY_REASON = 'Add an AI provider key in Settings.';

/**
 * Merge keys into an analysis's metadata in a single statement.
 *
 * A graph build runs for a long time beside people editing the same row. Writing back a copy
 * of the metadata read before the build would erase whatever changed meanwhile, and a Prisma
 * update would move `updatedAt`, which sign-off reads as "the document changed".
 */
export const mergeAnalysisMetadata = async (analysisId, patch) => {
    await prisma.$executeRaw`UPDATE "Analysis" SET "metadata" = COALESCE("metadata", '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb WHERE "id" = ${analysisId}`;
};

/** Record where a graph build stands. Never throws: the status is not worth failing a build for. */
export const markGraphStatus = async (analysisId, state, reason = null) => {
    if (!analysisId) return;
    try {
        await mergeAnalysisMetadata(analysisId, {
            graphStatus: { analysisId, state, reason, at: new Date().toISOString() }
        });
    } catch (error) {
        logger.warn({ msg: 'Could not record knowledge graph status', analysisId, state, error: error.message });
    }
};

export const readGraphStatus = (metadata, analysisId) => {
    const status = metadata?.graphStatus;
    if (!status || status.analysisId !== analysisId) return null;

    const unfinished = status.state === 'RUNNING' || status.state === 'RETRYING';
    if (unfinished && Date.now() - Date.parse(status.at) > STALE_AFTER_MS) {
        return { state: 'FAILED', reason: 'It took too long to finish.', at: status.at };
    }
    return { state: status.state, reason: status.reason ?? null, at: status.at };
};

/** A reason a person can act on. Provider messages can name accounts, so none are repeated. */
export const describeGraphFailure = (error) => {
    const status = error?.statusCode ?? error?.status;
    const message = String(error?.message || '');
    if (status === 401 || status === 403 || /api[ _-]?key|unauthorized|permission denied/i.test(message)) {
        return 'Your AI provider did not accept the key. Check it in Settings.';
    }
    if (status === 429 || /\b429\b|quota|rate.?limit/i.test(message)) {
        return 'Your AI provider\'s usage limit was reached. Try again later.';
    }
    return 'The AI service did not return a usable result.';
};

/**
 * Run one attempt at a build and record how it went. Failures are rethrown so the queue can
 * try again.
 */
export const trackGraphExtraction = async (analysisId, run, { finalAttempt = true } = {}) => {
    let outcome;
    try {
        outcome = await run();
    } catch (error) {
        await markGraphStatus(analysisId, finalAttempt ? 'FAILED' : 'RETRYING', describeGraphFailure(error));
        throw error;
    }
    await markGraphStatus(analysisId, outcome?.skipped ? 'FAILED' : 'READY', outcome?.skipped ? NO_KEY_REASON : null);
    return outcome;
};
