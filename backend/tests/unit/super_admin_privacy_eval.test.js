import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, jest } from '@jest/globals';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SUPER_ADMIN_DIR = path.resolve(__dirname, '../../src/services/superAdmin');

const { scrubLogText, sanitizeVercelEnvList, truncateOpaqueId } = await import('../../src/services/superAdmin/logScrubber.js');
const { getVercelOverview } = await import('../../src/services/superAdmin/vercelService.js');
const { getDbOpsOverview } = await import('../../src/services/superAdmin/dbOpsService.js');

describe('Zero-PII & Zero-User-Data Privacy Eval Suite', () => {
    it('static code boundary: telemetry modules never query banned user-content or PII columns', () => {
        const filesToCheck = ['dbOpsService.js', 'vercelService.js', 'githubService.js', 'attentionService.js'];
        const forbiddenIdentifiers = [
            'inputText',
            'resultJson',
            'stateJson',
            'encryptedKey',
            'maskedKey',
            'contentJson',
            'lastErrorText',
            'AnalysisSourceArtifact',
            'ChatMessage',
            'AnalysisComment',
            'KnowledgeChunk'
        ];

        for (const filename of filesToCheck) {
            const source = fs.readFileSync(path.join(SUPER_ADMIN_DIR, filename), 'utf8');
            for (const banned of forbiddenIdentifiers) {
                expect(source).not.toContain(banned);
            }
        }
    });

    it('scrubs secrets, API keys, query tokens, and private emails from logs and Vercel env responses', async () => {
        const canaryJwt = 'eyJhbGciOiJIUzI1NiJ9.canaryPayload1234567890.signature';
        const canaryOpenAi = 'sk-proj-CanaryOpenAiKey9988776655';
        const canaryGoogle = 'AIzaSyCanaryGoogleApiKey123456789';
        const canaryEmail = 'private.customer@secretcorp.com';
        const canaryEnvValue = 'postgresql://prod_secret:DO_NOT_LEAK@db.internal:5432/prod';

        const scrubbed = scrubLogText(
            `Error for ${canaryEmail} calling ?token=secretTok123 Authorization: Bearer ${canaryJwt} ${canaryOpenAi} ${canaryGoogle}`
        );

        expect(scrubbed).not.toContain(canaryJwt);
        expect(scrubbed).not.toContain(canaryOpenAi);
        expect(scrubbed).not.toContain(canaryGoogle);
        expect(scrubbed).not.toContain(canaryEmail);
        expect(scrubbed).not.toContain('secretTok123');
        expect(scrubbed).toContain('[redacted-email]');

        const envSummary = sanitizeVercelEnvList(
            [{ key: 'DATABASE_URL', value: canaryEnvValue, target: ['production'], type: 'encrypted', updatedAt: Date.now() }],
            ['DATABASE_URL', 'JWT_SECRET']
        );
        expect(JSON.stringify(envSummary)).not.toContain(canaryEnvValue);
        expect(envSummary.missingRequiredProdKeys).toEqual(['JWT_SECRET']);
        expect(envSummary.vars[0]).not.toHaveProperty('value');

        process.env.VERCEL_TOKEN = 'vercel_mock_token';
        process.env.VERCEL_BACKEND_PROJECT_ID = 'prj_backend';
        delete process.env.VERCEL_FRONTEND_PROJECT_ID;
        delete process.env.VERCEL_PDF_PROJECT_ID;

        const fetchImpl = jest.fn(async (url) => {
            if (url.includes('/v6/deployments')) {
                return {
                    ok: true,
                    json: async () => ({
                        deployments: [{
                            uid: 'dpl_1',
                            name: 'sra-backend',
                            readyState: 'READY',
                            target: 'production',
                            meta: { githubCommitSha: 'abcdef1234567890', githubCommitMessage: `fix for ${canaryEmail}` },
                            createdAt: Date.now() - 5000,
                            ready: Date.now()
                        }]
                    })
                };
            }
            if (url.includes('/env')) {
                return {
                    ok: true,
                    json: async () => ({
                        envs: [{ key: 'DATABASE_URL', value: canaryEnvValue, target: ['production'], type: 'encrypted' }]
                    })
                };
            }
            return {
                ok: true,
                json: async () => ([{
                    id: 'ev_1',
                    type: 'stderr',
                    created: Date.now(),
                    payload: { statusCode: 500, path: '/analyze', text: `Failed ${canaryOpenAi} user ${canaryEmail}` }
                }])
            };
        });

        const overview = await getVercelOverview({ logLevel: 'error_warning', fetchImpl });
        const serialized = JSON.stringify(overview);
        expect(serialized).not.toContain(canaryEnvValue);
        expect(serialized).not.toContain(canaryOpenAi);
        expect(serialized).not.toContain(canaryEmail);
        expect(overview.targets.find((t) => t.key === 'backend').recentErrorCount).toBe(1);
    });

    it('dbOps overview emits only opaque truncated IDs and aggregate counts', async () => {
        const fullAnalysisUuid = '11111111-2222-3333-4444-555555abcdef';
        const mockDb = {
            $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
            user: { count: jest.fn().mockResolvedValue(12) },
            session: { count: jest.fn().mockResolvedValue(4) },
            organization: { count: jest.fn().mockResolvedValue(2) },
            team: { count: jest.fn().mockResolvedValue(3) },
            project: { count: jest.fn().mockResolvedValue(9) },
            analysis: {
                groupBy: jest.fn().mockResolvedValue([{ status: 'COMPLETED', _count: { _all: 20 } }]),
                count: jest.fn().mockResolvedValue(1),
                findMany: jest.fn().mockResolvedValue([{
                    id: fullAnalysisUuid,
                    status: 'IN_PROGRESS',
                    updatedAt: new Date(Date.now() - 40 * 60 * 1000),
                    createdAt: new Date(Date.now() - 45 * 60 * 1000)
                }])
            },
            tokenUsageEvent: {
                groupBy: jest.fn().mockResolvedValue([{
                    provider: 'OPENAI',
                    _sum: { inputTokens: 3000, outputTokens: 2000, cachedTokens: 0 },
                    _count: { _all: 4 }
                }])
            },
            modelQuotaState: {
                findMany: jest.fn().mockResolvedValue([])
            },
            auditLog: {
                groupBy: jest.fn().mockResolvedValue([])
            }
        };

        const overview = await getDbOpsOverview({ db: mockDb, redisClient: null });
        const findWhereStatusIn = mockDb.analysis.findMany.mock.calls[0][0]?.where?.status?.in || [];
        expect(findWhereStatusIn).toEqual(['PENDING', 'IN_PROGRESS']);
        const tokenSumKeys = Object.keys(mockDb.tokenUsageEvent.groupBy.mock.calls[0][0]?._sum || {}).sort();
        expect(tokenSumKeys).toEqual(['cachedTokens', 'inputTokens', 'outputTokens']);
        expect(overview.tokenUsage24h.totalTokens).toBe(5000);
        const serialized = JSON.stringify(overview);
        expect(serialized).not.toContain(fullAnalysisUuid);
        expect(overview.stalledJobs[0].ref).toBe(truncateOpaqueId('anl', fullAnalysisUuid));
        expect(overview.stalledJobs[0].recoverable).toBe(true);
    });
});
