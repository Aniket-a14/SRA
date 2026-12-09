import { scrubLogText } from './logScrubber.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import { getRedisClient } from '../../config/redis.js';

const GITHUB_API_BASE = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 8000;
const OVERVIEW_CACHE_TTL_S = 30;
const DEFAULT_GITHUB_REPO = 'Aniket-a14/SRA';

const CRITICAL_WORKFLOW_FILES = new Set([
    'vercel-ci.yml',
    'backend.yml',
    'frontend.yml',
    'supabase-migrate.yml',
    'automated-backup.yml'
]);

function parseRepoSlug() {
    const repo = (process.env.GITHUB_REPO || DEFAULT_GITHUB_REPO).trim();
    return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : DEFAULT_GITHUB_REPO;
}

async function githubFetch(path, { token, method = 'GET', fetchImpl = fetch } = {}) {
    const response = await fetchImpl(`${GITHUB_API_BASE}${path}`, {
        method,
        headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'SRA-SuperAdmin-Portal',
            ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (response.status === 204 || response.status === 201) {
        return { ok: true };
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '');
        const err = new Error(`GitHub API error (${response.status}): ${scrubLogText(text, 160)}`);
        err.statusCode = response.status === 401 || response.status === 403 || response.status >= 500 ? 424 : response.status;
        throw err;
    }

    return await response.json();
}

function isCriticalMainWorkflow(run) {
    if (run?.head_branch !== 'main') return false;
    const workflowFile = String(run?.path || '').split('/').pop();
    return CRITICAL_WORKFLOW_FILES.has(workflowFile);
}

function computeShaDrift(mainSha, vercelOverview) {
    const shaDrift = [];
    if (mainSha && vercelOverview?.configured) {
        for (const target of vercelOverview.targets || []) {
            const deployedSha = target.latestProduction?.gitCommitSha;
            if (target.configured && deployedSha && deployedSha !== mainSha) {
                shaDrift.push({
                    targetKey: target.key,
                    label: target.label,
                    deployedShortSha: deployedSha.slice(0, 7),
                    mainShortSha: mainSha.slice(0, 7)
                });
            }
        }
    }
    return shaDrift;
}

/**
 * Fetches GitHub repository status: main HEAD, workflow runs, and deployments.
 */
export async function getGithubOverview({
    vercelOverview = null,
    bypassCache = false,
    redisClient = getRedisClient(),
    fetchImpl = fetch
} = {}) {
    const token = process.env.GITHUB_TOKEN?.trim() || null;
    const repo = parseRepoSlug();

    if (!token) {
        return {
            configured: false,
            repo,
            mainHead: null,
            workflows: [],
            deployments: [],
            shaDrift: []
        };
    }

    const cacheKey = `admin:github:overview:${repo}`;
    if (!bypassCache && redisClient) {
        try {
            const cached = await redisClient.get(cacheKey);
            if (cached) {
                const parsed = JSON.parse(cached);
                return { ...parsed, shaDrift: computeShaDrift(parsed.mainHead?.sha, vercelOverview) };
            }
        } catch {
            // Fall through to live GitHub API
        }
    }

    try {
        const [commitData, runsData, deploymentsRaw] = await Promise.all([
            githubFetch(`/repos/${repo}/commits/main`, { token, fetchImpl }),
            githubFetch(`/repos/${repo}/actions/runs?per_page=25`, { token, fetchImpl }),
            githubFetch(`/repos/${repo}/deployments?per_page=10`, { token, fetchImpl }).catch(() => [])
        ]);

        const mainSha = commitData?.sha || null;
        const mainHead = mainSha
            ? {
                sha: mainSha,
                shortSha: mainSha.slice(0, 7),
                date: commitData?.commit?.committer?.date || null,
                message: scrubLogText(String(commitData?.commit?.message || '').split('\n')[0], 90)
            }
            : null;

        const workflows = (runsData?.workflow_runs || []).map((run) => {
            const workflowFile = String(run?.path || '').split('/').pop() || '';
            return {
                id: run.id,
                name: String(run.name || workflowFile || 'Workflow'),
                workflowFile,
                headBranch: String(run.head_branch || ''),
                headSha: run.head_sha ? String(run.head_sha) : null,
                shortSha: run.head_sha ? String(run.head_sha).slice(0, 7) : null,
                status: String(run.status || 'unknown'),
                conclusion: run.conclusion ? String(run.conclusion) : null,
                event: String(run.event || ''),
                isCriticalMain: isCriticalMainWorkflow(run),
                createdAt: run.created_at || null,
                updatedAt: run.updated_at || null,
                htmlUrl: run.html_url || null
            };
        });

        const deploymentsList = Array.isArray(deploymentsRaw) ? deploymentsRaw.slice(0, 8) : [];
        const deployments = await Promise.all(
            deploymentsList.map(async (dep) => {
                let latestStatus = 'pending';
                let targetUrl = null;
                try {
                    const statuses = await githubFetch(`/repos/${repo}/deployments/${dep.id}/statuses?per_page=1`, { token, fetchImpl });
                    if (Array.isArray(statuses) && statuses[0]) {
                        latestStatus = String(statuses[0].state || 'pending');
                        targetUrl = statuses[0].target_url || null;
                    }
                } catch {
                    // Best-effort status enrichment
                }
                return {
                    id: dep.id,
                    environment: String(dep.environment || 'production'),
                    ref: String(dep.ref || ''),
                    sha: dep.sha ? String(dep.sha) : null,
                    shortSha: dep.sha ? String(dep.sha).slice(0, 7) : null,
                    state: latestStatus,
                    targetUrl,
                    createdAt: dep.created_at || null
                };
            })
        );

        const shaDrift = computeShaDrift(mainSha, vercelOverview);

        const result = {
            configured: true,
            repo,
            mainHead,
            workflows,
            deployments,
            shaDrift
        };
        if (redisClient) {
            try {
                await redisClient.set(cacheKey, JSON.stringify(result), 'EX', OVERVIEW_CACHE_TTL_S);
            } catch {
                // Best-effort telemetry cache
            }
        }
        return result;
    } catch (error) {
        return {
            configured: true,
            repo,
            mainHead: null,
            workflows: [],
            deployments: [],
            shaDrift: [],
            fetchError: scrubLogText(error.message, 180)
        };
    }
}

/**
 * Re-runs failed jobs for a GitHub Actions workflow run ID.
 */
export async function rerunFailedGithubWorkflow({
    runId,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    fetchImpl = fetch
}) {
    const token = process.env.GITHUB_TOKEN?.trim();
    const repo = parseRepoSlug();
    const numericId = Number(runId);

    if (!Number.isInteger(numericId) || numericId <= 0) {
        const error = new Error('Invalid GitHub workflow run ID.');
        error.statusCode = 400;
        throw error;
    }
    if (!token) {
        const error = new Error('GITHUB_TOKEN is not configured on the server.');
        error.statusCode = 503;
        throw error;
    }

    await githubFetch(`/repos/${repo}/actions/runs/${numericId}/rerun-failed-jobs`, {
        token,
        method: 'POST',
        fetchImpl
    });

    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_OPS_GITHUB_RERUN',
        resource: 'GitHubWorkflowRun',
        resourceId: String(numericId),
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { repo, runId: numericId }
    });

    return { rerunRequested: true, runId: numericId, repo };
}
