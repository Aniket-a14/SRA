import { describe, it, expect } from '@jest/globals';
import {
    normalizeCliProvider,
    parseFallbackSpecs,
    buildGenerationSettings,
    buildResumeBody,
    SUPPORTED_PROVIDERS
} from '../src/lib/providers.js';

describe('CLI provider normalization & BYOK helpers', () => {
    it('supports all 5 platform providers and common aliases', () => {
        expect(SUPPORTED_PROVIDERS).toEqual(['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ']);
        expect(normalizeCliProvider('google')).toBe('GEMINI');
        expect(normalizeCliProvider('anthropic')).toBe('CLAUDE');
        expect(normalizeCliProvider('xai')).toBe('GROK');
        expect(normalizeCliProvider('groq')).toBe('GROQ');
        expect(normalizeCliProvider('unknown')).toBeNull();
    });

    it('parses repeatable and comma-separated --fallback pairs preserving colons in model ids', () => {
        expect(parseFallbackSpecs(['groq:openai/gpt-oss-120b, openai:gpt-4o:latest', 'claude:claude-sonnet-5'])).toEqual([
            { modelProvider: 'GROQ', modelName: 'openai/gpt-oss-120b' },
            { modelProvider: 'OPENAI', modelName: 'gpt-4o:latest' },
            { modelProvider: 'CLAUDE', modelName: 'claude-sonnet-5' }
        ]);

        expect(() => parseFallbackSpecs('badpair')).toThrow(/Invalid --fallback/);
        expect(() => parseFallbackSpecs('bedrock:claude')).toThrow(/Unknown fallback provider/);
    });

    it('enforces BYOK --model locally for non-Gemini providers while allowing Gemini bare', () => {
        expect(buildGenerationSettings({ provider: 'gemini', format: 'volere' })).toEqual({
            format: 'volere',
            modelProvider: 'GEMINI'
        });

        expect(() => buildGenerationSettings({ provider: 'groq' })).toThrow(/--model is required when --provider is 'GROQ'/);
        expect(() => buildGenerationSettings({ provider: 'openai' })).toThrow(/--model is required when --provider is 'OPENAI'/);
        expect(() => buildGenerationSettings({ depth: '9' })).toThrow(/Invalid --depth/);
    });

    it('builds full generation settings with fallback chain and defaults', () => {
        expect(buildGenerationSettings({
            format: 'ieee830',
            provider: 'groq',
            model: 'openai/gpt-oss-120b',
            depth: '3',
            strictness: '4',
            fallback: ['groq:openai/gpt-oss-20b']
        }, { defaultProfile: 'technical' })).toEqual({
            format: 'ieee830',
            profile: 'technical',
            modelProvider: 'GROQ',
            modelName: 'openai/gpt-oss-120b',
            depth: 3,
            strictness: 4,
            allowModelFallback: true,
            fallbackModels: [{ modelProvider: 'GROQ', modelName: 'openai/gpt-oss-20b' }]
        });
    });

    it('validates buildResumeBody identically for checkpoint resumption', () => {
        expect(buildResumeBody({})).toEqual({});
        expect(buildResumeBody({ provider: 'groq', model: 'openai/gpt-oss-20b' })).toEqual({
            modelProvider: 'GROQ',
            modelName: 'openai/gpt-oss-20b'
        });
        expect(() => buildResumeBody({ provider: 'claude' })).toThrow(/--model is required/);
    });
});
