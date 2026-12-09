import { scrubLogText, sanitizeVercelEnvList } from './logScrubber.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import { getRedisClient } from '../../config/redis.js';

const VERCEL_API_BASE = 'https://api.vercel.com';
const REQUEST_TIMEOUT_MS = 8000;
const OVERVIEW_CACHE_TTL_S = 30;

export const VERCEL_TARGETS = [
    {
        key: 'frontend',
        label: 'Frontend (Next.js)',
        envVar: 'VERCEL_FRONTEND_PROJECT_ID',
        requiredProdKeys: ['NEXT_PUBLIC_BACKEND_URL']
    },
    {
        key: 'backend',
        label: 'Backend API (Express)',
        envVar: 'VERCEL_BACKEND_PROJECT_ID',
        requiredProdKeys: [
            'DATABASE_URL',
            'JWT_SECRET',
            'FRONTEND_URL',
            'QSTASH_TOKEN',
            'QSTASH_CURRENT_SIGNING_KEY'
        ]
    },
    {
        key: 'pdf',
        label: 'PDF Renderer',
        envVar: 'VERCEL_PDF_PROJECT_ID',
        requiredProdKeys: []
    }
];

function cleanEnvValue(raw) {
    return (raw || '').trim().replace(/^['"]|['"]$/g, '') || null;
}

function appendTeamParam(url, teamId) {
    if (!teamId) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}teamId=${encodeURIComponent(teamId)}`;
}

async function vercelFetch(path, { token, teamId, method = 'GET', body = null, fetchImpl = fetch } = {}) {
    const attemptFetch = async (useTeamId) => {
        const fullUrl = appendTeamParam(`${VERCEL_API_BASE}${path}`, useTeamId ? teamId : null);
        return await fetchImpl(fullUrl, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body ? { 'Content-Type': 'application/json' } : {})
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    };

    let response = await attemptFetch(true);
    if ((response.status === 403 || response.status === 404) && teamId) {
        const fallbackResponse = await attemptFetch(false);
        if (fallbackResponse.ok) {
            response = fallbackResponse;
        }
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '');
        const cleanDetail = scrubLogText(text, 160);
        const msg = response.status === 401 || response.status === 403
            ? `Vercel API rejected VERCEL_TOKEN (${response.status}). Ensure VERCEL_TOKEN is scoped to Full Account or the team owning these projects. ${cleanDetail}`
            : `Vercel API error (${response.status}): ${cleanDetail}`;
        const err = new Error(msg);
        // Keep upstream API failures in 4xx Failed Dependency range so errorSanitizer passes
        // the actionable ops message through rather than masking it as an AI provider error.
        err.statusCode = response.status === 401 || response.status === 403 ? 424 : (response.status >= 500 ? 424 : response.status);
        throw err;
    }

    return await response.json();
}

function normalizeDeployment(raw) {
    const meta = raw?.meta || {};
    const sha = meta.githubCommitSha || meta.gitCommitSha || raw?.gitSource?.sha || null;
    const branch = meta.githubCommitRef || meta.gitCommitRef || raw?.gitSource?.ref || null;
    const commitMsg = meta.githubCommitMessage || meta.gitCommitMessage || null;
    const createdMs = Number(raw?.createdAt || raw?.created || 0);
    const readyMs = Number(raw?.ready || 0);

    return {
        id: String(raw?.uid || raw?.id || ''),
        name: String(raw?.name || ''),
        url: raw?.url ? `https://${String(raw.url).replace(/^https?:\/\//, '')}` : null,
        state: String(raw?.readyState || raw?.state || 'UNKNOWN').toUpperCase(),
        target: raw?.target ? String(raw.target).toLowerCase() : 'preview',
        gitBranch: branch ? String(branch) : null,
        gitCommitSha: sha ? String(sha) : null,
        gitCommitShort: sha ? String(sha).slice(0, 7) : null,
        gitCommitMessage: commitMsg ? scrubLogText(commitMsg, 90) : null,
        createdAt: createdMs ? new Date(createdMs).toISOString() : null,
        readyAt: readyMs ? new Date(readyMs).toISOString() : null,
        durationMs: createdMs && readyMs && readyMs >= createdMs ? readyMs - createdMs : null,
        inspectorUrl: raw?.inspectorUrl ? String(raw.inspectorUrl) : null
    };
}

function classifyLogLevel(event) {
    const type = String(event?.type || '').toLowerCase();
    const text = String(event?.text || event?.payload?.text || event?.message || '');
    const statusCode = Number(event?.payload?.statusCode || event?.statusCode || 0);

    if (
        type === 'stderr'
        || type === 'fatal'
        || statusCode >= 500
        || /\b(error|exception|fatal|unhandled|econnrefused|crash)\b/i.test(text)
    ) {
        return 'error';
    }
    if (statusCode >= 400 || type === 'warning' || /\b(warn|warning|timeout|retry|deprecated)\b/i.test(text)) {
        return 'warning';
    }
    return 'info';
}

function normalizeLogEvents(rawEvents, levelFilter = 'error_warning') {
    const events = Array.isArray(rawEvents)
        ? rawEvents
        : (Array.isArray(rawEvents?.logs) ? rawEvents.logs : []);

    const sixHoursAgoMs = Date.now() - 6 * 60 * 60 * 1000;
    let recentErrorCount = 0;

    const normalized = [];
    for (const ev of events) {
        const tsMs = Number(ev?.created || ev?.timestamp || ev?.date || 0);
        const level = classifyLogLevel(ev);
        const statusCode = Number(ev?.payload?.statusCode || ev?.statusCode || 0) || null;
        if (level === 'error' && (!tsMs || tsMs >= sixHoursAgoMs)) {
            recentErrorCount += 1;
        }
        if (levelFilter === 'error_warning' && level === 'info') {
            continue;
        }
        if (levelFilter === 'error' && level !== 'error') {
            continue;
        }

        const rawMsg = ev?.text || ev?.payload?.text || ev?.message || '';
        const cleaned = scrubLogText(rawMsg, 320);
        if (!cleaned && !statusCode) continue;

        normalized.push({
            id: String(ev?.id || `${tsMs}-${normalized.length}`),
            timestamp: tsMs ? new Date(tsMs).toISOString() : null,
            level,
            type: String(ev?.type || 'log'),
            statusCode,
            path: ev?.payload?.path ? scrubLogText(ev.payload.path, 120) : null,
            message: cleaned
        });
    }

    return {
        logs: normalized.slice(0, 60),
        recentErrorCount
    };
}

async function fetchTargetOverview(targetConfig, { token, teamId, logLevel = 'error_warning', fetchImpl = fetch }) {
    const projectId = cleanEnvValue(process.env[targetConfig.envVar]);
    if (!projectId) {
        return {
            key: targetConfig.key,
            label: targetConfig.label,
            configured: false,
            envVar: targetConfig.envVar,
            deployments: [],
            latestProduction: null,
            env: { vars: [], missingRequiredProdKeys: [], previewOnlyKeys: [] },
            logs: [],
            recentErrorCount: 0,
            fetchError: null
        };
    }

    try {
        const [deploymentsRes, envsRes] = await Promise.all([
            vercelFetch(`/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=10`, { token, teamId, fetchImpl }),
            vercelFetch(`/v9/projects/${encodeURIComponent(projectId)}/env`, { token, teamId, fetchImpl })
        ]);

        const deployments = (deploymentsRes?.deployments || []).map(normalizeDeployment);
        const latestProduction = deployments.find((d) => d.target === 'production') || deployments[0] || null;
        const env = sanitizeVercelEnvList(envsRes?.envs || [], targetConfig.requiredProdKeys);

        let logs = [];
        let recentErrorCount = 0;
        let logsError = null;
        if (latestProduction?.id) {
            try {
                const rawEvents = await vercelFetch(
                    `/v3/deployments/${encodeURIComponent(latestProduction.id)}/events?direction=backward&limit=80`,
                    { token, teamId, fetchImpl }
                );
                const parsed = normalizeLogEvents(rawEvents, logLevel);
                logs = parsed.logs;
                recentErrorCount = parsed.recentErrorCount;
            } catch (logErr) {
                logsError = scrubLogText(logErr.message, 160);
            }
        }

        return {
            key: targetConfig.key,
            label: targetConfig.label,
            configured: true,
            projectId,
            deployments,
            latestProduction,
            env,
            logs,
            recentErrorCount,
            logsError,
            fetchError: null
        };
    } catch (error) {
        return {
            key: targetConfig.key,
            label: targetConfig.label,
            configured: true,
            projectId,
            deployments: [],
            latestProduction: null,
            env: { vars: [], missingRequiredProdKeys: [], previewOnlyKeys: [] },
            logs: [],
            recentErrorCount: 0,
            fetchError: scrubLogText(error.message, 180)
        };
    }
}

function getVercelToken() {
    return cleanEnvValue(process.env.VERCEL_TOKEN) || cleanEnvValue(process.env.VERCEL_API_TOKEN);
}

/**
 * Fetches overview for all configured Vercel targets (frontend, backend, pdf).
 */
export async function getVercelOverview({
    logLevel = 'error_warning',
    bypassCache = false,
    redisClient = getRedisClient(),
    fetchImpl = fetch
} = {}) {
    const token = getVercelToken();
    const teamId = cleanEnvValue(process.env.VERCEL_TEAM_ID);

    if (!token) {
        return {
            configured: false,
            targets: VERCEL_TARGETS.map((t) => ({
                key: t.key,
                label: t.label,
                configured: false,
                envVar: t.envVar,
                deployments: [],
                latestProduction: null,
                env: { vars: [], missingRequiredProdKeys: [], previewOnlyKeys: [] },
                logs: [],
                recentErrorCount: 0,
                fetchError: null
            }))
        };
    }

    const cacheKey = `admin:vercel:overview:${logLevel}`;
    if (!bypassCache && redisClient) {
        try {
            const cached = await redisClient.get(cacheKey);
            if (cached) return JSON.parse(cached);
        } catch {
            // Fall through to live Vercel API when Redis cache read fails
        }
    }

    const targets = await Promise.all(
        VERCEL_TARGETS.map((target) => fetchTargetOverview(target, { token, teamId, logLevel, fetchImpl }))
    );

    const payload = {
        configured: true,
        targets
    };
    if (redisClient) {
        try {
            await redisClient.set(cacheKey, JSON.stringify(payload), 'EX', OVERVIEW_CACHE_TTL_S);
        } catch {
            // Best-effort telemetry cache
        }
    }
    return payload;
}

/**
 * Fetches scrubbed deployment logs for a specific project target and deployment ID.
 */
export async function getVercelDeploymentLogs({
    targetKey = 'backend',
    deploymentId = null,
    level = 'error_warning',
    fetchImpl = fetch
} = {}) {
    const token = getVercelToken();
    const teamId = cleanEnvValue(process.env.VERCEL_TEAM_ID);
    if (!token) {
        return { configured: false, logs: [], recentErrorCount: 0 };
    }

    const target = VERCEL_TARGETS.find((t) => t.key === targetKey);
    const projectId = target ? cleanEnvValue(process.env[target.envVar]) : null;
    if (!projectId) {
        return { configured: false, logs: [], recentErrorCount: 0 };
    }

    let resolvedDeploymentId = deploymentId;
    if (!resolvedDeploymentId) {
        const deps = await vercelFetch(`/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=5`, { token, teamId, fetchImpl });
        const list = (deps?.deployments || []).map(normalizeDeployment);
        resolvedDeploymentId = (list.find((d) => d.target === 'production') || list[0])?.id || null;
    }

    if (!resolvedDeploymentId) {
        return { configured: true, deploymentId: null, logs: [], recentErrorCount: 0 };
    }

    const rawEvents = await vercelFetch(
        `/v3/deployments/${encodeURIComponent(resolvedDeploymentId)}/events?direction=backward&limit=100`,
        { token, teamId, fetchImpl }
    );
    const parsed = normalizeLogEvents(rawEvents, level);
    return {
        configured: true,
        targetKey,
        deploymentId: resolvedDeploymentId,
        ...parsed
    };
}

/**
 * Triggers a production redeploy from the latest production deployment for a target.
 */
export async function triggerVercelRedeploy({
    targetKey,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    fetchImpl = fetch
}) {
    const token = getVercelToken();
    const teamId = cleanEnvValue(process.env.VERCEL_TEAM_ID);
    const target = VERCEL_TARGETS.find((t) => t.key === targetKey);
    if (!target) {
        const error = new Error('Unknown Vercel target.');
        error.statusCode = 400;
        throw error;
    }
    if (!token) {
        const error = new Error('VERCEL_TOKEN is not configured on the server.');
        error.statusCode = 503;
        throw error;
    }

    const projectId = cleanEnvValue(process.env[target.envVar]);
    if (!projectId) {
        const error = new Error(`${target.envVar} is not configured.`);
        error.statusCode = 503;
        throw error;
    }

    const depsRes = await vercelFetch(`/v6/deployments?projectId=${encodeURIComponent(projectId)}&target=production&limit=1`, {
        token,
        teamId,
        fetchImpl
    });
    const latest = (depsRes?.deployments || []).map(normalizeDeployment)[0];
    if (!latest?.id) {
        const error = new Error(`No previous production deployment found for ${target.label}.`);
        error.statusCode = 404;
        throw error;
    }

    const redeploy = await vercelFetch('/v13/deployments', {
        token,
        teamId,
        method: 'POST',
        body: {
            name: latest.name || target.key,
            deploymentId: latest.id,
            target: 'production'
        },
        fetchImpl
    });

    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_OPS_VERCEL_REDEPLOY',
        resource: 'VercelProject',
        resourceId: targetKey,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { targetKey, sourceDeploymentId: latest.id, newDeploymentId: redeploy?.id || redeploy?.uid || null }
    });

    return {
        targetKey,
        newDeploymentId: redeploy?.id || redeploy?.uid || null,
        url: redeploy?.url ? `https://${String(redeploy.url).replace(/^https?:\/\//, '')}` : null,
        status: String(redeploy?.readyState || redeploy?.status || 'QUEUED').toUpperCase()
    };
}
