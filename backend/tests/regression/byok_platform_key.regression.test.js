import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

/**
 * Zero Platform Gemini Key invariant:
 * - No file in backend/src/ imports `config/gemini.js` or reads `process.env.GEMINI_API_KEY`.
 * - Every generation, Layer-2 validation gate, auto-fix, alignment, surgical refinement,
 *   feature expansion, diagram repair, graph extraction, and optional RAG LLM rerank runs
 *   strictly on the caller's own BYOK key (or deterministic fallback).
 */
describe('BYOK: zero platform GEMINI_API_KEY anywhere in backend/src', () => {
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        return entry.name.endsWith('.js') ? [full] : [];
    });

    it('has zero imports of deleted config/gemini.js and zero process.env.GEMINI_API_KEY reads in src/', () => {
        const geminiImporters = walk(SRC)
            .filter((file) => /config\/gemini\.js/.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));

        const envReaders = walk(SRC)
            .filter((file) => /process\.env\.GEMINI_API_KEY\b/.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));

        expect(geminiImporters).toEqual([]);
        expect(envReaders).toEqual([]);
    });

    it('routes every analyzeText caller through the user key helper', () => {
        const offenders = walk(SRC)
            .filter((file) => !file.endsWith('aiService.js'))
            .filter((file) => {
                const source = fs.readFileSync(file, 'utf8');
                return /\banalyzeText\s*\(/.test(source) && !/asAiSettings\s*\(/.test(source);
            })
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));

        expect(offenders).toEqual([]);
    });
});

describe('BYOK: graph extraction & RAG rerank fail safe without platform keys', () => {
    const originalMock = process.env.MOCK_AI;

    beforeEach(() => {
        process.env.MOCK_AI = 'false';
    });

    afterEach(() => {
        process.env.MOCK_AI = originalMock;
    });

    it('skips graph extraction rather than falling back to any platform key', async () => {
        jest.resetModules();
        const warn = jest.fn();
        jest.unstable_mockModule('../../src/config/logger.js', () => ({
            default: { warn, info: jest.fn(), error: jest.fn(), debug: jest.fn() }
        }));
        jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));

        const { extractGraph } = await import('../../src/services/knowledge/graphService.js');
        await extractGraph('some requirements text', 'project-1');

        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Skipping Graph Extraction/));
    });

    it('falls back to deterministic RRF rerank when caller supplies no BYOK providerConfig', async () => {
        jest.resetModules();
        jest.unstable_mockModule('../../src/config/logger.js', () => ({
            default: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() }
        }));

        const { rerankWithModelOrFallback } = await import('../../src/services/knowledge/rerankService.js');
        const matches = [
            { id: 'c1', content: 'Auth OAuth2 PKCE flow', score: 0.9 },
            { id: 'c2', content: 'Legacy XML export', score: 0.4 }
        ];
        const ranked = await rerankWithModelOrFallback('OAuth2 PKCE', matches, { providerConfig: null });
        expect(ranked.map((m) => m.id)).toEqual(['c1', 'c2']);
    });
});
