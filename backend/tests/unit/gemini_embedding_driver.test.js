import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * The Gemini embedding driver: the request matches Google's documented batchEmbedContents format,
 * the key travels only in a header, vectors come back 768 wide and normalized (Google requires the
 * caller to normalize gemini-embedding-001 below 3072), and failures never echo the key.
 */

const { callGeminiEmbeddingDriver } = await import('../../src/services/knowledge/embeddings/drivers.js');

const vec = (n, fill) => Array.from({ length: n }, (_, i) => fill + i * 1e-4);
const ok = (embeddings) => ({ ok: true, status: 200, json: async () => ({ embeddings }), text: async () => '' });

describe('callGeminiEmbeddingDriver', () => {
    const realFetch = global.fetch;
    let fetchMock;
    beforeEach(() => { fetchMock = jest.fn(); global.fetch = fetchMock; });
    afterEach(() => { global.fetch = realFetch; });

    it('posts the documented batch request with the key in x-goog-api-key only', async () => {
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(768, 0.5) }, { values: vec(768, 0.2) }]));
        await callGeminiEmbeddingDriver({ texts: ['a', 'b'], apiKey: 'AIza-secret', taskType: 'RETRIEVAL_QUERY' });

        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents');
        expect(url).not.toContain('AIza-secret');
        expect(init.method).toBe('POST');
        expect(init.redirect).toBe('error');
        expect(init.headers['x-goog-api-key']).toBe('AIza-secret');
        expect(JSON.parse(init.body)).toEqual({
            requests: ['a', 'b'].map((text) => ({
                model: 'models/gemini-embedding-001',
                content: { parts: [{ text }] },
                taskType: 'RETRIEVAL_QUERY',
                outputDimensionality: 768
            }))
        });
    });

    it('returns 768-wide unit vectors in input order', async () => {
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(768, 0.5) }, { values: vec(768, 0.2) }]));
        const out = await callGeminiEmbeddingDriver({ texts: ['a', 'b'], apiKey: 'k' });
        expect(out).toHaveLength(2);
        for (const v of out) {
            expect(v).toHaveLength(768);
            expect(Math.sqrt(v.reduce((s, x) => s + x * x, 0))).toBeCloseTo(1, 6);
        }
        // Order kept: the first input's vector is the scaled first response.
        const raw = vec(768, 0.5);
        const norm = Math.sqrt(raw.reduce((s, x) => s + x * x, 0));
        expect(out[0][0]).toBeCloseTo(raw[0] / norm, 9);
    });

    it('splits more than 100 texts into several requests and keeps the order', async () => {
        const texts = Array.from({ length: 150 }, (_, i) => `t${i}`);
        fetchMock
            .mockResolvedValueOnce(ok(Array.from({ length: 100 }, (_, i) => ({ values: vec(768, i + 1) }))))
            .mockResolvedValueOnce(ok(Array.from({ length: 50 }, (_, i) => ({ values: vec(768, 101 + i) }))));
        const out = await callGeminiEmbeddingDriver({ texts, apiKey: 'k' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).requests[0].content.parts[0].text).toBe('t100');
        expect(out).toHaveLength(150);
    });

    it('never puts the key in an error message', async () => {
        fetchMock.mockResolvedValueOnce({ ok: false, status: 400, text: async () => 'API key AIza-secret not valid' });
        const err = await callGeminiEmbeddingDriver({ texts: ['a'], apiKey: 'AIza-secret' }).catch((e) => e);
        expect(err.statusCode).toBe(400);
        expect(err.message).not.toContain('AIza-secret');
        expect(err.message).toContain('[key]');
    });

    it('marks rate limits as retryable', async () => {
        fetchMock.mockResolvedValueOnce({ ok: false, status: 429, text: async () => 'quota' });
        const err = await callGeminiEmbeddingDriver({ texts: ['a'], apiKey: 'k' }).catch((e) => e);
        expect(err.retryable).toBe(true);
    });

    it('rejects a wrong vector count or width', async () => {
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(768, 0.1) }]));
        await expect(callGeminiEmbeddingDriver({ texts: ['a', 'b'], apiKey: 'k' })).rejects.toThrow(/Unexpected embedding count 1 for 2/);
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(3072, 0.1) }]));
        await expect(callGeminiEmbeddingDriver({ texts: ['a'], apiKey: 'k' })).rejects.toThrow(/dimension 3072; expected 768/);
    });

    it('gemini-embedding-2 gets no taskType (Google rejects it) and uses the documented text prefixes', async () => {
        fetchMock.mockResolvedValue(ok([{ values: vec(768, 0.1) }]));
        await callGeminiEmbeddingDriver({ texts: ['login rules'], apiKey: 'k', model: 'gemini-embedding-2', taskType: 'RETRIEVAL_QUERY' });
        let req = JSON.parse(fetchMock.mock.calls[0][1].body).requests[0];
        expect(req.outputDimensionality).toBe(768);
        expect(req).not.toHaveProperty('taskType');
        expect(req).not.toHaveProperty('embedContentConfig');
        expect(req.content.parts[0].text).toBe('task: search result | query: login rules');

        await callGeminiEmbeddingDriver({ texts: ['The system shall log in.'], apiKey: 'k', model: 'gemini-embedding-2', taskType: 'RETRIEVAL_DOCUMENT' });
        req = JSON.parse(fetchMock.mock.calls[1][1].body).requests[0];
        expect(req.outputDimensionality).toBe(768);
        expect(req).not.toHaveProperty('taskType');
        expect(req).not.toHaveProperty('embedContentConfig');
        expect(req.content.parts[0].text).toBe('title: none | text: The system shall log in.');
    });

    it('gemini-embedding-001 keeps taskType and sends the text unchanged', async () => {
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(768, 0.1) }]));
        await callGeminiEmbeddingDriver({ texts: ['plain'], apiKey: 'k' });
        const req = JSON.parse(fetchMock.mock.calls[0][1].body).requests[0];
        expect(req.taskType).toBe('RETRIEVAL_DOCUMENT');
        expect(req.outputDimensionality).toBe(768);
        // The live API ignores embedContentConfig for this model and answers 3072 wide.
        expect(req).not.toHaveProperty('embedContentConfig');
        expect(req.content.parts[0].text).toBe('plain');
    });

    it('refuses a model id that could change the URL path, and a missing key', async () => {
        await expect(callGeminiEmbeddingDriver({ texts: ['a'], apiKey: 'k', model: '../x' })).rejects.toThrow(/Invalid model id/);
        await expect(callGeminiEmbeddingDriver({ texts: ['a'], apiKey: '' })).rejects.toThrow(/No API key/);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('accepts a model given as models/<id>', async () => {
        fetchMock.mockResolvedValueOnce(ok([{ values: vec(768, 0.1) }]));
        await callGeminiEmbeddingDriver({ texts: ['a'], apiKey: 'k', model: 'models/gemini-embedding-2' });
        expect(fetchMock.mock.calls[0][0]).toContain('/models/gemini-embedding-2:batchEmbedContents');
    });
});
