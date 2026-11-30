import { jest, describe, it, expect, beforeEach } from '@jest/globals';

describe('Phase 2 architecture hardening checks', () => {
    beforeEach(() => {
        jest.resetModules();
    });

    it('geminiSchemaToZod enforces enum and numeric/array bounds', async () => {
        const { geminiSchemaToZod } = await import('../../src/utils/geminiSchemaToZod.js');
        const schema = geminiSchemaToZod({
            type: 'object',
            required: ['status', 'score', 'tags'],
            properties: {
                status: { type: 'string', enum: ['PASS', 'FAIL'] },
                score: { type: 'number', minimum: 0, maximum: 100 },
                tags: { type: 'array', items: { type: 'string', minLength: 2 }, minItems: 1 }
            }
        });

        expect(schema.safeParse({ status: 'PASS', score: 90, tags: ['ab'] }).success).toBe(true);
        expect(schema.safeParse({ status: 'MAYBE', score: 90, tags: ['ab'] }).success).toBe(false);
        expect(schema.safeParse({ status: 'PASS', score: 150, tags: ['ab'] }).success).toBe(false);
        expect(schema.safeParse({ status: 'PASS', score: 90, tags: [] }).success).toBe(false);
    });

    it('OpenAIAdapter sends native json_schema response_format when responseSchema is provided', async () => {
        const mockCreate = jest.fn().mockResolvedValue({
            data: { choices: [{ finish_reason: 'stop', message: { content: '{"score":95}' } }] },
            response: { headers: new Headers() }
        });

        jest.unstable_mockModule('openai', () => ({
            default: class MockOpenAI {
                constructor() {
                    this.chat = {
                        completions: {
                            create: (...args) => ({ withResponse: async () => mockCreate(...args) })
                        }
                    };
                }
            }
        }));

        const { OpenAIAdapter } = await import('../../src/services/providers/OpenAIAdapter.js');
        const adapter = new OpenAIAdapter('sk-test');
        await adapter.generateContent({
            prompt: 'Audit JSON',
            temperature: 0.2,
            maxOutputTokens: 500,
            jsonMode: true,
            responseSchema: { type: 'object', required: ['score'], properties: { score: { type: 'number' } } },
            modelName: 'gpt-4o-mini'
        });

        const payload = mockCreate.mock.calls[0][0];
        expect(payload.response_format).toEqual({
            type: 'json_schema',
            json_schema: {
                name: 'sra_structured_output',
                strict: false,
                schema: {
                    type: 'object',
                    properties: { score: { type: 'number' } },
                    required: ['score']
                }
            }
        });
    });

    it('verifyApiKey debounces lastUsed updates inside a 5-minute window', async () => {
        const mockFindUnique = jest.fn();
        const mockUpdate = jest.fn().mockResolvedValue({});

        jest.unstable_mockModule('../../src/config/prisma.js', () => ({
            default: {
                apiKey: { findUnique: mockFindUnique, update: mockUpdate }
            }
        }));

        const { verifyApiKey } = await import('../../src/services/auth/apiKeyService.js');

        mockFindUnique.mockResolvedValue({
            id: 'k1',
            user: { id: 'u1', deletedAt: null },
            scopes: ['read'],
            lastUsed: new Date(), // just updated
            expiresAt: new Date(Date.now() + 600000)
        });

        await verifyApiKey('sra_live_abc');
        expect(mockUpdate).not.toHaveBeenCalled();

        mockFindUnique.mockResolvedValue({
            id: 'k1',
            user: { id: 'u1', deletedAt: null },
            scopes: ['read'],
            lastUsed: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago
            expiresAt: new Date(Date.now() + 600000)
        });

        await verifyApiKey('sra_live_abc');
        expect(mockUpdate).toHaveBeenCalledTimes(1);
    });

    it('shared _providerContext propagates fallback across downstream agents', async () => {
        const { BaseAgent } = await import('../../src/agents/BaseAgent.js');
        const originalMock = process.env.MOCK_AI;
        process.env.MOCK_AI = 'false';

        try {
            const sharedCtx = {
                _shared: true,
                provider: 'GEMINI',
                modelName: 'gemini-primary',
                apiKey: 'g-key',
                userId: 'u1',
                allowModelFallback: true,
                fallbackModels: [{ provider: 'OPENAI', modelName: 'gpt-4o-mini' }]
            };

            const agentA = new BaseAgent('AgentA', sharedCtx);
            const agentB = new BaseAgent('AgentB', sharedCtx);

            expect(agentB.provider).toBe('GEMINI');

            // Simulate fallback mutation triggered by AgentA
            sharedCtx.provider = 'OPENAI';
            sharedCtx.modelName = 'gpt-4o-mini';
            sharedCtx.apiKey = 'o-key';

            agentB._syncFromProviderContext();
            expect(agentB.provider).toBe('OPENAI');
            expect(agentB.modelName).toBe('gpt-4o-mini');
            expect(agentB._apiKey).toBe('o-key');
            expect(agentA.userId).toBe('u1');
        } finally {
            process.env.MOCK_AI = originalMock;
        }
    });
});
