import { createApiKey, listApiKeys, revokeApiKey, API_KEY_SCOPES } from '../services/auth/apiKeyService.js';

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
