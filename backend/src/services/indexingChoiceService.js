import prisma from '../config/prisma.js';
import { auditAccountAction } from '../middleware/auditLogger.js';
import { resolveProviderKey } from './providers/providerKeyService.js';
import { callGeminiEmbeddingDriver, callOpenAiCompatDriver } from './knowledge/embeddings/drivers.js';
import { isTeamActive } from './planService.js';

/** Providers a person can pick to index their own work outside an organization. */
export const USER_INDEXING_PROVIDERS = Object.freeze(['GEMINI', 'OPENAI']);

/**
 * Which key builds a person's search index, outside any organization.
 *
 * null      the shared platform indexing (the default for everyone)
 * 'GEMINI'  their own Gemini key (gemini-embedding-001)
 * 'OPENAI'  their own OpenAI key (text-embedding-3-small)
 *
 * It is a promise about where their text goes, so choosing a provider is refused until a key for
 * it is saved and has just made a real embedding, and a chosen provider never falls back to the
 * platform. An organization's own embeddings policy overrides this for everything inside it.
 *
 * Using your own key for indexing is a paid-plan feature (Pro or Team). Personal is on the shared
 * indexing, which indexes and retrieves like everyone else's, including the shared pool. Going back
 * to the shared indexing is always allowed. Someone whose paid plan lapses keeps the choice they
 * already made working, because silently moving their text to another provider would break the
 * promise they chose it for; they just cannot pick a new one.
 */

const err = (message, statusCode, code) => {
    const e = new Error(message);
    e.statusCode = statusCode;
    if (code) e.code = code;
    return e;
};

const LABEL = { GEMINI: 'Gemini', OPENAI: 'OpenAI' };

export async function getIndexingChoice(userId, { db = prisma } = {}) {
    const [user, keys] = await Promise.all([
        db.user.findUnique({ where: { id: userId }, select: { indexingProvider: true, plan: true, planPeriodEnd: true } }),
        db.userProviderKey.findMany({
            where: { userId, provider: { in: [...USER_INDEXING_PROVIDERS] } },
            select: { provider: true, isActive: true }
        })
    ]);
    const hasKey = (provider) => keys.some((k) => k.provider === provider && k.isActive);
    const provider = user?.indexingProvider || null;
    return {
        provider,
        // A chosen provider whose key was since removed: search is keyword-only, never the platform.
        keyMissing: Boolean(provider) && !hasKey(provider),
        // Whether this plan may pick its own key. False on Personal; the shared indexing is always open.
        ownKeyAllowed: isTeamActive(user),
        options: USER_INDEXING_PROVIDERS.map((p) => ({ provider: p, keyAvailable: hasKey(p) }))
    };
}

/** One short real embedding with the saved key, so a key that cannot embed is caught now. */
async function proveKeyCanEmbed(userId, provider) {
    try {
        if (provider === 'GEMINI') {
            const keyCfg = await resolveProviderKey(userId, 'GEMINI', 'gemini-embedding-001');
            await callGeminiEmbeddingDriver({ texts: ['search check'], apiKey: keyCfg.apiKey, model: 'gemini-embedding-001', timeoutMs: 10000 });
        } else {
            const keyCfg = await resolveProviderKey(userId, 'OPENAI', 'text-embedding-3-small');
            await callOpenAiCompatDriver({
                texts: ['search check'],
                baseUrl: 'https://api.openai.com/v1',
                apiKey: keyCfg.apiKey,
                model: 'text-embedding-3-small',
                extraBody: { dimensions: 768 },
                driverLabel: 'Personal OpenAI BYOK'
            });
        }
    } catch (cause) {
        const detail = String(cause?.message || 'unknown error').replace(/\s+/g, ' ').slice(0, 160);
        throw err(`Your ${LABEL[provider]} key could not create search vectors: ${detail}`, 400, 'INDEXING_KEY_CANNOT_EMBED');
    }
}

export async function setIndexingChoice(userId, provider, { db = prisma, prove = proveKeyCanEmbed } = {}) {
    if (provider !== null && !USER_INDEXING_PROVIDERS.includes(provider)) {
        throw err('Choose Gemini, OpenAI, or the shared indexing.', 400, 'VALIDATION_FAILED');
    }
    const current = await db.user.findUnique({ where: { id: userId }, select: { indexingProvider: true, plan: true, planPeriodEnd: true } });
    if (!current) throw err('Account not found', 404, 'NOT_FOUND');
    const from = current.indexingProvider || null;
    if (from === provider) return getIndexingChoice(userId, { db });
    if (provider && !isTeamActive(current)) {
        throw err('Indexing with your own key comes with Pro, Team or Organization. The shared indexing is free and works the same way.', 403, 'PLAN_REQUIRED');
    }

    if (provider) {
        const key = await db.userProviderKey.findUnique({ where: { userId_provider: { userId, provider } }, select: { isActive: true } });
        if (!key || !key.isActive) {
            throw err(`Add your ${LABEL[provider]} key in Settings first.`, 400, 'INDEXING_KEY_MISSING');
        }
        await prove(userId, provider);
    }

    await db.user.update({ where: { id: userId }, data: { indexingProvider: provider } });
    await auditAccountAction(userId, 'INDEXING_PROVIDER_CHANGED', { from, to: provider });
    return getIndexingChoice(userId, { db });
}
