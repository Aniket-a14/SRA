import { ChatAgent } from '../agents/ChatAgent.js';
import prisma from '../config/prisma.js';
import { createChatSnapshot } from '../utils/promptCompaction.js';
import { createNextVersion } from './versioning.js';
import { resolveProviderKey } from './providers/providerKeyService.js';
import { DEFAULT_MODELS } from './providers/index.js';
import { sanitizePromptBlock } from '../utils/promptSanitizer.js';
import { analysisAccessWhere, assertAnalysisAccess, invalidateProjectMembersCaches } from '../utils/ownership.js';
import { publishRoomEvent } from './collabService.js';
import { resolveFormatSpec } from '../formats/index.js';
import { toLayer3Status } from '../utils/layer3Status.js';
import logger from '../config/logger.js';

/**
 * Resolve the provider/model/key for a chat turn from the analysis's stored prompt
 * settings. Chat edits generate new SRS versions, so they run on the user's own key
 * exactly like the main pipeline — never the platform key. No-ops under MOCK_AI.
 */
async function resolveChatProvider(userId, currentAnalysis) {
    if (process.env.MOCK_AI === 'true') return {};
    const settings = currentAnalysis?.metadata?.promptSettings || {};
    // The project says where the document lives now; stored settings cover project-less rows.
    const organizationId = currentAnalysis?.project?.organizationId
        || currentAnalysis?.project?.team?.organizationId
        || settings.organizationId
        || null;
    const resolved = await resolveProviderKey(userId, settings.modelProvider, settings.modelName, { organizationId });
    const fallbackModels = organizationId
        ? settings.fallbackModels?.map((candidate) => ({ ...candidate, organizationId }))
        : settings.fallbackModels;
    // userId/allowModelFallback/fallbackModels were previously dropped here, which silently
    // broke quota attribution (recordUsage/recordExhausted no-op on a falsy userId) and made
    // fallback impossible for chat calls (selectNextFallbackModel requires userId).
    return { ...resolved, userId, allowModelFallback: settings.allowModelFallback === true, fallbackModels };
}

// Same heuristic-keyword-branching philosophy already used in analysisService.js's
// reflection loop (hasAppendicesFeedback/hasNFRFeedback/hasFeatureFeedback) — cheap,
// local, no extra AI call just to decide whether an AI call is worth making. False
// positives just cost one extra (parallel, non-blocking) JSON call; false negatives
// mean a genuine edit request gets answered conversationally without being applied,
// which the user will immediately notice and can rephrase.
const EDIT_INTENT_PATTERN = /\b(add|remove|delete|rename|change|update|modify|replace|include|insert|revise|rewrite|adjust|expand|shorten|reword)\b/i;

export const looksLikeEditRequest = (message) => EDIT_INTENT_PATTERN.test(message);

/**
 * Shared setup for a chat turn: ownership check, dedup lookup, rolling history,
 * and the compact SRS snapshot. Returns `{ dedupedReply }` instead of proceeding
 * further when this exact send was already processed.
 */
async function loadChatContext(userId, analysisId, clientMessageId) {
    const { analysis: currentAnalysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');

    // Dedup: if this exact send was already processed (double-click, retried fetch,
    // browser back/forward replaying the request), return the stored reply instead
    // of re-invoking the AI and creating a duplicate turn.
    if (clientMessageId) {
        const existingTurn = await prisma.chatMessage.findUnique({ where: { clientMessageId } });
        if (existingTurn) {
            if ((existingTurn.userId && existingTurn.userId !== userId)
                || (existingTurn.analysisId && existingTurn.analysisId !== currentAnalysis.id)) {
                const conflictErr = new Error('Message ID is already associated with another turn.');
                conflictErr.statusCode = 409;
                conflictErr.code = 'CHAT_ID_CONFLICT';
                throw conflictErr;
            }
            const existingReply = await prisma.chatMessage.findFirst({
                where: { analysisId: existingTurn.analysisId, role: 'assistant', createdAt: { gte: existingTurn.createdAt } },
                orderBy: { createdAt: 'asc' }
            });
            if (existingReply) {
                return { dedupedReply: { reply: existingReply.content || '', newAnalysisId: null } };
            }
            if (Date.now() - new Date(existingTurn.createdAt).getTime() < CHAT_LOCK_TTL_MS) {
                const inFlightErr = new Error('This message is still being processed. Wait a moment and retry.');
                inFlightErr.statusCode = 409;
                inFlightErr.code = 'CHAT_IN_FLIGHT';
                throw inFlightErr;
            }
            return { dedupedReply: { reply: '', newAnalysisId: null } };
        }
    }

    const rootId = currentAnalysis.rootId || currentAnalysis.id;
    const chainAnalyses = await prisma.analysis.findMany({
        where: {
            AND: [
                { OR: [{ id: rootId }, { rootId: rootId }] },
                analysisAccessWhere(userId)
            ]
        },
        select: { id: true }
    });
    const chainIds = chainAnalyses.map(a => a.id);

    const history = await prisma.chatMessage.findMany({
        where: { analysisId: { in: chainIds } },
        orderBy: { createdAt: 'asc' },
        take: 20 // last 20 messages for rolling context window
    });
    // sanitizePromptBlock defangs delimiter forgery (a stored user turn containing
    // literal `</chat_history>`/`<current_analysis_json>`-shaped text that could escape
    // this block once re-interpolated into the prompt below) — same treatment the main
    // analysis pipeline already gives ragContext/systemPromptExtension. It does NOT stop
    // an attacker's own message content from containing a fake "assistant: ..." line —
    // that's a content-level impersonation the model's own instructions have to refuse,
    // not something a string sanitizer can structurally prevent without a real per-turn
    // delimiter format (a larger change than this fixes).
    const historyText = history.map(msg => `${msg.role}: ${sanitizePromptBlock(msg.content)}`).join('\n');

    // Compact SRS snapshot — avoids serialising the full 50KB+ resultJson into every
    // chat turn. createChatSnapshot targets ~6-8K tokens max.
    const srsSnapshot = createChatSnapshot(currentAnalysis.resultJson || {});

    return { currentAnalysis, historyText, srsSnapshot };
}

/** Configured default Gemini model, or null when none is set (mock/test runs). */
function configuredGeminiModel() {
    try {
        return DEFAULT_MODELS.GEMINI;
    } catch {
        return null;
    }
}

/**
 * Persists the turn (dedup-safe) and, if an edit was produced, creates a new
 * versioned analysis record. Shared tail end of both processChat and processChatStream.
 */
import { getRedisClient } from '../config/redis.js';
import { publishProgress } from './progressService.js';

const CHAT_LOCK_TTL_MS = 45000;
const inProcessChatLocks = new Set();

/**
 * Acquire single-flight mutex for chat turns across distributed Redis or intra-process memory.
 * Fails closed (`acquired: false`) when an identical `clientMessageId` is already in flight.
 */
export async function acquireChatLock(clientMessageId, userId = null) {
    if (!clientMessageId) {
        return { acquired: true, backend: 'none', lockKey: null, release: async () => {} };
    }

    const scopedKey = userId ? `${userId}:${clientMessageId}` : clientMessageId;
    const redis = getRedisClient();
    const lockKey = `lock:chat:${scopedKey}`;
    if (redis) {
        try {
            const acquired = await redis.set(lockKey, 'in_flight', 'PX', CHAT_LOCK_TTL_MS, 'NX');
            if (!acquired) {
                return { acquired: false, backend: 'redis', lockKey, release: async () => {} };
            }
            return {
                acquired: true,
                backend: 'redis',
                lockKey,
                release: async () => { await redis.del(lockKey).catch(() => {}); }
            };
        } catch (err) {
            logger.warn({ msg: '[Chat Service] Redis lock failed; falling back to in-process + DB lock guard', error: err.message });
        }
    }

    if (inProcessChatLocks.has(scopedKey)) {
        return { acquired: false, backend: 'memory', lockKey, release: async () => {} };
    }
    inProcessChatLocks.add(scopedKey);
    return {
        acquired: true,
        backend: 'memory',
        lockKey,
        release: async () => { inProcessChatLocks.delete(scopedKey); }
    };
}

export async function releaseChatLock(lock) {
    if (!lock) return;
    if (typeof lock === 'object' && typeof lock.release === 'function') {
        await lock.release();
        return;
    }
    if (typeof lock === 'string') {
        const redis = getRedisClient();
        if (!redis) return;
        try {
            await redis.del(lock);
        } catch (_err) {
            // Ignore lock release error on teardown
        }
    }
}

/**
 * Persists the user message immediately upon turn arrival before AI invocation.
 */
async function persistUserMessage(userId, analysisId, userMessage, clientMessageId) {
    if (clientMessageId) {
        return await prisma.chatMessage.upsert({
            where: { clientMessageId },
            create: { analysisId, userId, role: 'user', content: userMessage, clientMessageId },
            update: {}
        });
    }
    return await prisma.chatMessage.create({
        data: { analysisId, userId, role: 'user', content: userMessage }
    });
}

/**
 * Extracts sparse section patches (preferred) or legacy updatedAnalysis objects and merges
 * them non-destructively onto `currentResult` so untouched sections across all formats stay intact.
 */
function mergeChatEdit(currentResult = {}, editCandidate = null) {
    if (!editCandidate || typeof editCandidate !== 'object' || Array.isArray(editCandidate)) {
        return null;
    }
    const entries = Object.entries(editCandidate).filter(([, value]) => value !== undefined);
    if (entries.length === 0) return null;
    return {
        ...(currentResult && typeof currentResult === 'object' ? currentResult : {}),
        ...Object.fromEntries(entries)
    };
}

/**
 * Persists the assistant reply and, if an edit was produced, creates a new
 * versioned analysis record. Emits real-time progress to synchronize all devices.
 */
async function finalizeChatTurn(userId, currentAnalysis, userMessage, clientMessageId, replyText, editPayload) {
    // User message was already created up front; create assistant reply
    await prisma.chatMessage.create({
        data: { analysisId: currentAnalysis.id, userId, role: 'assistant', content: replyText }
    });

    let newAnalysisId = null;
    const mergedResult = mergeChatEdit(currentAnalysis.resultJson, editPayload);

    if (mergedResult) {
        const prevResult = currentAnalysis.resultJson && typeof currentAnalysis.resultJson === 'object'
            ? currentAnalysis.resultJson
            : {};
        if (prevResult.formatId || prevResult.qualityAudit || prevResult.layer3Status || prevResult.alignmentResult) {
            const docSpec = resolveFormatSpec(mergedResult);
            if (docSpec.legacyPipeline) {
                try {
                    const { lintRequirements } = await import('./qualityService.js');
                    const lintAudit = lintRequirements({ ...mergedResult });
                    mergedResult.qualityAudit = {
                        ...lintAudit,
                        evaluatedBy: 'chat_linter',
                        stale: false
                    };
                } catch (lintErr) {
                    logger.warn({ msg: 'Chat linter failed; marking qualityAudit stale', error: lintErr.message });
                    if (mergedResult.qualityAudit && typeof mergedResult.qualityAudit === 'object') {
                        mergedResult.qualityAudit = {
                            ...mergedResult.qualityAudit,
                            stale: true,
                            staleReason: 'Modified via chat edit; re-validate to refresh audit'
                        };
                    }
                }
            } else if (mergedResult.qualityAudit && typeof mergedResult.qualityAudit === 'object') {
                mergedResult.qualityAudit = {
                    ...mergedResult.qualityAudit,
                    stale: true,
                    staleReason: 'Modified via chat edit; re-validate to refresh audit'
                };
            }
            // Invalidate pre-edit semantic alignment so stale PASS badges do not persist across mutated text
            mergedResult.layer3Status = toLayer3Status(null);
            delete mergedResult.alignmentResult;
        }

        const effectiveRootId = currentAnalysis.rootId || currentAnalysis.id;

        await prisma.$transaction(async (tx) => {
            const newAnalysis = await createNextVersion(tx, effectiveRootId, (version) => ({
                userId,
                inputText: currentAnalysis.inputText,
                resultJson: mergedResult,
                version,
                title: mergedResult.projectTitle || currentAnalysis.title || `Version ${version}`,
                rootId: effectiveRootId,
                parentId: currentAnalysis.id,
                projectId: currentAnalysis.projectId ?? null,
                metadata: {
                    ...(currentAnalysis.metadata && typeof currentAnalysis.metadata === 'object' ? currentAnalysis.metadata : {}),
                    trigger: 'chat',
                    source: 'ai',
                    promptSettings: {
                        ...(currentAnalysis.metadata?.promptSettings || {}),
                        modelName: currentAnalysis.metadata?.promptSettings?.modelName
                            || configuredGeminiModel(),
                        modelProvider: currentAnalysis.metadata?.promptSettings?.modelProvider || 'google'
                    }
                }
            }));
            newAnalysisId = newAnalysis.id;
        });

        await invalidateProjectMembersCaches(currentAnalysis.projectId, userId);
        logger.info(`[Chat Service] Created new analysis version ${newAnalysisId} from chat edit.`);
    }

    // Broadcast real-time event for any open tabs / devices
    await publishProgress(currentAnalysis.id, {
        stage: 'chat_completed',
        newAnalysisId,
        replyPreview: replyText.slice(0, 100)
    });
    if (newAnalysisId) {
        await publishRoomEvent(currentAnalysis.id, {
            type: 'head_changed',
            analysisId: currentAnalysis.id,
            newAnalysisId,
            actorId: userId
        });
    }

    return newAnalysisId;
}

function createChatConflictError() {
    const err = new Error('A response for this message is already in progress. Please wait a moment.');
    err.statusCode = 409;
    err.code = 'CHAT_IN_FLIGHT';
    return err;
}

/**
 * Processes a single chat turn for an analysis session.
 */
export async function processChat(userId, analysisId, userMessage, clientMessageId = null) {
    const lock = await acquireChatLock(clientMessageId, userId);
    if (!lock.acquired) {
        const context = await loadChatContext(userId, analysisId, clientMessageId);
        if (context.dedupedReply) return context.dedupedReply;
        throw createChatConflictError();
    }
    try {
        const context = await loadChatContext(userId, analysisId, clientMessageId);
        if (context.dedupedReply) return context.dedupedReply;
        const { currentAnalysis, historyText, srsSnapshot } = context;

        // Persist user message immediately before AI generation
        await persistUserMessage(userId, currentAnalysis.id, userMessage, clientMessageId);

        const chatAgent = new ChatAgent(await resolveChatProvider(userId, currentAnalysis));
        let parsedResponse;

        if (process.env.MOCK_AI === 'true') {
            parsedResponse = {
                reply: 'Mocked AI Reply',
                updatedAnalysis: {
                    projectTitle: 'Mocked V2',
                    functionalRequirements: ['New Reqs'],
                    nonFunctionalRequirements: [],
                    userStories: []
                }
            };
        } else {
            // Sanitized only for the prompt — persistUserMessage/finalizeChatTurn above and
            // below still store/echo the user's literal, unmangled message.
            parsedResponse = await chatAgent.chat(srsSnapshot, historyText, sanitizePromptBlock(userMessage));
        }

        const editPatch = parsedResponse?.sectionPatches ?? parsedResponse?.updatedAnalysis ?? null;
        const newAnalysisId = await finalizeChatTurn(userId, currentAnalysis, userMessage, clientMessageId, parsedResponse.reply, editPatch);

        return {
            reply: parsedResponse.reply,
            newAnalysisId
        };
    } finally {
        await releaseChatLock(lock);
    }
}

/**
 * Streaming variant of processChat: decouples AI generation from HTTP connection lifetimes.
 * If the user closes the tab mid-stream, generation continues in the background and
 * persists the complete assistant response and versioned document to PostgreSQL.
 */
export async function processChatStream(userId, analysisId, userMessage, clientMessageId = null, onChunk = () => {}, _signal = null) {
    const lock = await acquireChatLock(clientMessageId, userId);
    if (!lock.acquired) {
        const context = await loadChatContext(userId, analysisId, clientMessageId);
        if (context.dedupedReply) {
            if (context.dedupedReply.reply) onChunk(context.dedupedReply.reply);
            return context.dedupedReply;
        }
        throw createChatConflictError();
    }
    try {
        const context = await loadChatContext(userId, analysisId, clientMessageId);
        if (context.dedupedReply) {
            if (context.dedupedReply.reply) onChunk(context.dedupedReply.reply);
            return context.dedupedReply;
        }
        const { currentAnalysis, historyText, srsSnapshot } = context;

        // Persist user message immediately before AI generation starts
        await persistUserMessage(userId, currentAnalysis.id, userMessage, clientMessageId);

        const chatAgent = new ChatAgent(await resolveChatProvider(userId, currentAnalysis));
        const shouldProposeEdit = looksLikeEditRequest(userMessage);

        if (process.env.MOCK_AI === 'true') {
            const mockReply = 'Mocked AI Reply';
            for (const word of mockReply.split(' ')) onChunk(`${word} `);
            const updatedAnalysis = shouldProposeEdit ? {
                projectTitle: 'Mocked V2',
                functionalRequirements: ['New Reqs'],
                nonFunctionalRequirements: [],
                userStories: []
            } : null;
            const newAnalysisId = await finalizeChatTurn(userId, currentAnalysis, userMessage, clientMessageId, mockReply, updatedAnalysis);
            return { reply: mockReply, newAnalysisId };
        }

        // Sanitized only for the prompt — persistUserMessage above and finalizeChatTurn
        // below still store/echo the user's literal, unmangled message; looksLikeEditRequest
        // above is a local regex check, not a prompt, so it stays on the raw message too.
        const sanitizedUserMessage = sanitizePromptBlock(userMessage);

        // Fire the edit-detection/production call in parallel
        const editPromise = shouldProposeEdit
            ? chatAgent.proposeEdit(srsSnapshot, historyText, sanitizedUserMessage).catch(err => {
                logger.warn({ msg: '[Chat Service] proposeEdit failed (non-fatal — reply still streams)', error: err.message });
                return { updatedAnalysis: null };
            })
            : Promise.resolve({ updatedAnalysis: null });

        let fullReply = '';
        try {
            for await (const chunk of chatAgent.chatStream(srsSnapshot, historyText, sanitizedUserMessage)) {
                fullReply += chunk;
                try {
                    onChunk(chunk);
                } catch {
                    // Client disconnected from stream; continue server-side generation
                }
            }
        } catch (streamErr) {
            logger.error({ msg: '[Chat Service] Stream generation encountered error', error: streamErr.message });
            throw streamErr;
        }

        const editResult = await editPromise;
        const editPatch = editResult?.sectionPatches ?? editResult?.updatedAnalysis ?? null;
        const newAnalysisId = await finalizeChatTurn(userId, currentAnalysis, userMessage, clientMessageId, fullReply, editPatch);

        return { reply: fullReply, newAnalysisId };
    } finally {
        await releaseChatLock(lock);
    }
}
