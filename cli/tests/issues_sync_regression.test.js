import { describe, test, expect, jest, beforeEach } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const mockGhGet = jest.fn();
const mockGhPatch = jest.fn();
const mockGhPost = jest.fn();
const mockApiPost = jest.fn();

jest.unstable_mockModule('axios', () => ({
    default: {
        create: jest.fn(() => ({
            get: mockGhGet,
            patch: mockGhPatch,
            post: mockGhPost
        }))
    }
}));

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get: jest.fn(), post: mockApiPost, put: jest.fn() },
    describeError: (e) => e?.message || 'err'
}));

const { issues } = await import('../src/commands/issues.js');
const { configManager } = await import('../src/config/config-manager.js');

describe('Phase 6 CLI regression: GitHub issues sync pagination, PR exclusion, and spec scoping', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        configManager.reset();
    });

    test('paginates issues, skips pull requests, scopes updates by analysisId marker, and uses config.token', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-issues-sync-'));
        const prevCwd = process.cwd();
        const prevToken = process.env.GITHUB_TOKEN;
        const prevSraToken = process.env.SRA_TOKEN;
        process.chdir(tmpDir);
        configManager.configPath = path.join(tmpDir, 'sra.config.json');
        configManager.reset();
        process.env.GITHUB_TOKEN = 'ghp_test_token';
        process.env.SRA_TOKEN = 'sra_test_token';

        try {
            await fs.writeFile('sra.config.json', JSON.stringify({ analysisId: 'spec-B' }));
            await fs.writeFile('sra.spec.json', JSON.stringify({
                analysisId: 'spec-B',
                projectTitle: 'Spec B',
                formatId: 'ieee830',
                version: 3,
                features: [
                    {
                        id: 'FEAT-1',
                        name: 'Billing',
                        functionalRequirements: [
                            { id: 'FR-1', description: 'Generate monthly invoices.' },
                            { id: 'FR-2', description: 'Send receipt email.' }
                        ]
                    }
                ]
            }));

            // Page 1 has 100 items including a PR with [SRA:FR-2] and an unrelated spec-A issue for FR-1
            const page1 = [
                { number: 10, title: '[SRA:FR-1] Other Spec', body: '<!-- sra-sync:spec-A:FR-1 -->', html_url: 'https://github.com/o/r/issues/10', state: 'open' },
                { number: 11, title: '[SRA:FR-2] PR Collision', body: '<!-- sra-sync:spec-B:FR-2 -->', pull_request: { url: 'pr' }, html_url: 'https://github.com/o/r/pull/11', state: 'open' },
                ...Array.from({ length: 98 }, (_, idx) => ({
                    number: 100 + idx,
                    title: `Unrelated #${idx}`,
                    body: '',
                    html_url: `https://github.com/o/r/issues/${100 + idx}`,
                    state: 'open'
                }))
            ];
            // Page 2 has matching spec-B FR-1 issue
            const page2 = [
                { number: 205, title: '[SRA:FR-1] Old title', body: '<!-- sra-sync:spec-B:FR-1 -->', html_url: 'https://github.com/o/r/issues/205', state: 'open' }
            ];

            mockGhGet
                .mockResolvedValueOnce({ data: page1 })
                .mockResolvedValueOnce({ data: page2 });
            mockGhPatch.mockResolvedValueOnce({ data: { number: 205, html_url: 'https://github.com/o/r/issues/205', state: 'open' } });
            mockGhPost.mockResolvedValueOnce({ data: { number: 206, html_url: 'https://github.com/o/r/issues/206', state: 'open' } });
            mockApiPost.mockResolvedValueOnce({ data: { ok: true } });

            const res = await issues('sync', { repo: 'Aniket-a14/SRA' });

            expect(mockGhGet).toHaveBeenNthCalledWith(1, '/repos/Aniket-a14/SRA/issues?state=all&per_page=100&page=1');
            expect(mockGhGet).toHaveBeenNthCalledWith(2, '/repos/Aniket-a14/SRA/issues?state=all&per_page=100&page=2');
            // FR-1 matched issue #205 on page 2 (ignoring spec-A #10 on page 1) -> PATCH #205
            expect(mockGhPatch).toHaveBeenCalledWith('/repos/Aniket-a14/SRA/issues/205', expect.objectContaining({
                title: expect.stringContaining('[SRA:FR-1]')
            }));
            // FR-2 ignored PR #11 -> created new issue #206
            expect(mockGhPost).toHaveBeenCalledWith('/repos/Aniket-a14/SRA/issues', expect.objectContaining({
                title: expect.stringContaining('[SRA:FR-2]')
            }));
            // Backend work-item link callback uses config.token and normalized lowercase externalId cleanly
            expect(res.links[0].externalId).toBe('aniket-a14/sra#205');
            expect(mockApiPost).toHaveBeenCalledWith('/api/integrations/analyses/spec-B/work-items/links', {
                links: res.links
            });
        } finally {
            process.exitCode = 0;
            process.chdir(prevCwd);
            if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
            else process.env.GITHUB_TOKEN = prevToken;
            if (prevSraToken === undefined) delete process.env.SRA_TOKEN;
            else process.env.SRA_TOKEN = prevSraToken;
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
