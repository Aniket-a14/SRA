import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/** POST /api/analyze/sample: write scope needed; 201 when made, 200 when the user already has one. */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const openSampleDocument = jest.fn();
jest.unstable_mockModule('../../src/services/sampleDocumentService.js', () => ({ openSampleDocument, SAMPLE_SOURCE: 'sample_document' }));
const realAuth = await import('../../src/middleware/authMiddleware.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    requireScope: realAuth.requireScope,
    authenticate: (req, _res, next) => {
        req.user = { userId: 'u1', scopes: String(req.headers['x-scopes'] || '').split(',').filter(Boolean) };
        next();
    }
}));

const { default: analysisRoutes } = await import('../../src/routes/analysisRoutes.js');
const app = express();
app.use(express.json());
app.use('/api/analyze', analysisRoutes);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ error: err.message }));

describe('POST /api/analyze/sample', () => {
    it('refuses a key without the write scope', async () => {
        const res = await request(app).post('/api/analyze/sample').set('x-scopes', 'read');
        expect(res.status).toBe(403);
        expect(openSampleDocument).not.toHaveBeenCalled();
    });

    it('answers 201 when the sample is made and 200 when the user already has one', async () => {
        openSampleDocument
            .mockResolvedValueOnce({ id: 'an-1', created: true })
            .mockResolvedValueOnce({ id: 'an-1', created: false });

        const first = await request(app).post('/api/analyze/sample').set('x-scopes', 'read,write');
        expect(first.status).toBe(201);
        expect(first.body.data).toEqual({ id: 'an-1', created: true });
        expect(openSampleDocument).toHaveBeenCalledWith('u1');

        const second = await request(app).post('/api/analyze/sample').set('x-scopes', 'read,write');
        expect(second.status).toBe(200);
        expect(second.body.data).toEqual({ id: 'an-1', created: false });
    });

    it('passes a service failure to the error handler', async () => {
        openSampleDocument.mockRejectedValueOnce(Object.assign(new Error('boom'), { statusCode: 500 }));
        const res = await request(app).post('/api/analyze/sample').set('x-scopes', 'read,write');
        expect(res.status).toBe(500);
    });
});
