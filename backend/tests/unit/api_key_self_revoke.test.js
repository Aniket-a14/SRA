import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import express from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';

const findUnique = jest.fn();
const deleteMany = jest.fn().mockResolvedValue({ count: 1 });

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: { apiKey: { findUnique, deleteMany, update: jest.fn().mockResolvedValue({}) } }
}));
jest.unstable_mockModule('../../src/config/jwt.js', () => ({
    verifyToken: () => ({ userId: 'u1', sessionId: 's1' })
}));
jest.unstable_mockModule('../../src/services/auth/sessionService.js', () => ({
    isSessionActive: jest.fn().mockResolvedValue(true)
}));

const { authenticate } = await import('../../src/middleware/authMiddleware.js');
const { revokeCurrentKey } = await import('../../src/controllers/apiKeyController.js');

const app = express();
// Production mounts this route behind the auth router's limiter; keep the harness the same shape.
app.use(rateLimit({ windowMs: 60 * 1000, limit: 1000 }));
app.delete('/keys/current', authenticate, revokeCurrentKey);
app.use((error, _req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));

const KEY = `sra_live_${'a'.repeat(64)}`;

beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue({ id: 'key-1', expiresAt: null, scopes: ['read'], user: { id: 'u1', deletedAt: null } });
});

describe('DELETE /auth/keys/current', () => {
    it('lets even a read-only key revoke itself, and nothing else', async () => {
        const res = await request(app).delete('/keys/current').set('Authorization', `Bearer ${KEY}`);

        expect(res.status).toBe(200);
        expect(deleteMany).toHaveBeenCalledWith({ where: { id: 'key-1', userId: 'u1' } });
    });

    it('refuses a web session, which has no key to revoke', async () => {
        const res = await request(app).delete('/keys/current').set('Authorization', 'Bearer session.jwt.token');

        expect(res.status).toBe(400);
        expect(deleteMany).not.toHaveBeenCalled();
    });
});
