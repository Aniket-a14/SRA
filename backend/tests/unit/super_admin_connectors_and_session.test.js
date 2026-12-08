import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const {
    computeSlidingSessionExpiry,
    getSessionMaxAgeMs,
    getSessionTtlMs
} = await import('../../src/config/sessionPolicy.js');
const { getGithubOverview } = await import('../../src/services/superAdmin/githubService.js');

describe('Persistent Session Sliding TTL Policy & GitHub Drift', () => {
    beforeEach(() => {
        delete process.env.SESSION_TTL_DAYS;
        delete process.env.SESSION_MAX_AGE_DAYS;
        delete process.env.GITHUB_TOKEN;
        delete process.env.GITHUB_REPO;
    });

    it('defaults to 30d sliding TTL with 90d hard ceiling', () => {
        expect(getSessionTtlMs()).toBe(30 * 24 * 60 * 60 * 1000);
        expect(getSessionMaxAgeMs()).toBe(90 * 24 * 60 * 60 * 1000);

        const now = new Date('2026-12-09T00:00:00Z');
        const farCeiling = new Date('2027-02-20T00:00:00Z');
        expect(computeSlidingSessionExpiry({ absoluteExpiresAt: farCeiling }, now).toISOString())
            .toBe(new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString());

        const nearCeiling = new Date('2026-12-15T00:00:00Z');
        expect(computeSlidingSessionExpiry({ absoluteExpiresAt: nearCeiling }, now).toISOString())
            .toBe(nearCeiling.toISOString());
    });

    it('detects SHA parity drift between GitHub main HEAD and Vercel prod deployments', async () => {
        process.env.GITHUB_TOKEN = 'ghp_test_token';
        process.env.GITHUB_REPO = 'Aniket-a14/SRA';

        const fetchImpl = jest.fn(async (url) => {
            if (url.endsWith('/commits/main')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        sha: '9999999abcdef123456',
                        commit: { message: 'feat: latest main', committer: { date: '2026-12-09T00:00:00Z' } }
                    })
                };
            }
            if (url.includes('/actions/runs')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        workflow_runs: [{
                            id: 55,
                            name: 'Vercel CI',
                            path: '.github/workflows/vercel-ci.yml',
                            head_branch: 'main',
                            head_sha: '9999999abcdef123456',
                            status: 'completed',
                            conclusion: 'failure',
                            event: 'push',
                            html_url: 'https://github.com/Aniket-a14/SRA/actions/runs/55'
                        }]
                    })
                };
            }
            return { ok: true, status: 200, json: async () => [] };
        });

        const overview = await getGithubOverview({
            vercelOverview: {
                configured: true,
                targets: [{
                    key: 'frontend',
                    label: 'Frontend (Next.js)',
                    configured: true,
                    latestProduction: { gitCommitSha: '1111111stalecommit' }
                }]
            },
            fetchImpl
        });

        expect(overview.configured).toBe(true);
        expect(overview.shaDrift).toEqual([{
            targetKey: 'frontend',
            label: 'Frontend (Next.js)',
            deployedShortSha: '1111111',
            mainShortSha: '9999999'
        }]);
        expect(overview.workflows[0].isCriticalMain).toBe(true);
    });
});
