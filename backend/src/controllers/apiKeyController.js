import { createApiKey, listApiKeys, revokeApiKey, API_KEY_SCOPES } from '../services/auth/apiKeyService.js';
import { issueCliAuthCode, redeemCliAuthCode } from '../services/auth/cliLoginService.js';

export const createKey = async (req, res, next) => {
    try {
        const { name, scopes, expiresInDays } = req.body;
        if (!name || typeof name !== 'string' || !name.trim()) {
            const error = new Error("Key name required");
            error.statusCode = 400;
            throw error;
        }
        if (scopes !== undefined) {
            if (!Array.isArray(scopes) || scopes.length === 0 || scopes.some((s) => !API_KEY_SCOPES.includes(s))) {
                const error = new Error(`Invalid scopes. Allowed scopes: ${API_KEY_SCOPES.join(', ')}`);
                error.statusCode = 400;
                throw error;
            }
        }
        const ttlDays = typeof expiresInDays === 'number' && Number.isFinite(expiresInDays) && expiresInDays > 0
            ? Math.min(Math.floor(expiresInDays), 3650)
            : 365;
        const key = await createApiKey(req.user.userId, name.trim(), ttlDays, scopes);
        res.status(201).json(key);
    } catch (error) {
        next(error);
    }
};

export const listKeys = async (req, res, next) => {
    try {
        const keys = await listApiKeys(req.user.userId);
        res.json(keys);
    } catch (error) {
        next(error);
    }
};

export const revokeKey = async (req, res, next) => {
    try {
        const { id } = req.params;
        await revokeApiKey(id, req.user.userId);
        res.json({ message: "Key revoked" });
    } catch (error) {
        next(error);
    }
};

/**
 * A key revoking itself, which `sra auth logout` does. No scope is needed: the only thing
 * this can do is take away the access of the credential making the request.
 */
export const revokeCurrentKey = async (req, res, next) => {
    try {
        if (!req.user.apiKeyId) {
            const error = new Error('This request is not signed with an API key');
            error.statusCode = 400;
            throw error;
        }
        await revokeApiKey(req.user.apiKeyId, req.user.userId);
        res.json({ message: "Key revoked" });
    } catch (error) {
        next(error);
    }
};

/**
 * GET /auth/cli/config: where the CLI sends the person to approve a sign-in. Public, and only a
 * URL: the CLI cannot know the website address from the API address on a self-hosted platform.
 */
export const cliLoginConfig = (req, res) => {
    const web = (process.env.FRONTEND_URL || 'http://localhost:3001').replace(/\/$/, '');
    res.json({ authorizeUrl: `${web}/cli/authorize` });
};

/** POST /auth/cli/authorize: a signed-in person approves a CLI sign-in; returns the one-time code. */
export const authorizeCliLogin = async (req, res, next) => {
    try {
        const code = await issueCliAuthCode({ userId: req.user.userId, ...req.body });
        res.status(201).json({ code });
    } catch (error) {
        next(error);
    }
};

/** POST /auth/cli/token: the CLI redeems the code with its verifier and receives the API key. */
export const redeemCliLogin = async (req, res, next) => {
    try {
        res.status(201).json(await redeemCliAuthCode(req.body));
    } catch (error) {
        next(error);
    }
};
