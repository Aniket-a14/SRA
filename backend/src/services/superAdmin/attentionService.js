import prisma from '../../config/prisma.js';
import { getVercelOverview } from './vercelService.js';
import { getGithubOverview } from './githubService.js';
import { getDbOpsOverview } from './dbOpsService.js';
import { listOrgOnboardingOps } from './orgOpsService.js';
import { listManualPlansEndingSoon } from '../billing/billingReminderService.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';

const SEVERITY_RANK = {
    CRITICAL: 0,
    WARNING: 1,
    INFO: 2
};

export function buildSignals({ vercel, github, dbOps, orgOps = null, quoteRequests = [], manualPlans = [] }) {
    const signals = [];

    // 1. Infrastructure & Database Probes
    if (dbOps?.probes?.database?.status !== 'UP') {
        signals.push({
            fingerprint: 'db:probe:down',
            category: 'DB_QUEUE',
            severity: 'CRITICAL',
            title: 'PostgreSQL readiness probe failed',
            summary: `Database probe reported ${dbOps?.probes?.database?.status || 'UNKNOWN'}.`,
            actionTab: 'database'
        });
    } else if ((dbOps?.probes?.database?.latencyMs || 0) > 1000) {
        signals.push({
            fingerprint: 'db:probe:latency',
            category: 'DB_QUEUE',
            severity: 'WARNING',
            title: 'Elevated PostgreSQL latency',
            summary: `Health probe took ${dbOps.probes.database.latencyMs}ms (>1000ms threshold).`,
            actionTab: 'database'
        });
    }

    if (process.env.NODE_ENV === 'production' && dbOps?.probes?.redis !== 'UP') {
        signals.push({
            fingerprint: 'db:redis:degraded',
            category: 'DB_QUEUE',
            severity: 'CRITICAL',
            title: 'Redis cache/rate-limit dependency degraded',
            summary: `Redis probe state is ${dbOps?.probes?.redis || 'UNKNOWN'} in production.`,
            actionTab: 'database'
        });
    }

    if (dbOps?.probes?.embeddings === 'LEXICAL_FALLBACK') {
        signals.push({
            fingerprint: 'db:embeddings:lexical',
            category: 'DB_QUEUE',
            severity: 'WARNING',
            title: 'Embeddings router running on lexical fallback',
            summary: 'All vector providers are unconfigured or exhausted; hybrid RAG is using Postgres lexical search.',
            actionTab: 'database'
        });
    }

    // 2. Stalled & Failing Jobs
    if ((dbOps?.stalledJobs?.length || 0) > 0) {
        const recoverableCount = dbOps.stalledJobs.filter((j) => j.recoverable).length;
        signals.push({
            fingerprint: 'db:jobs:stalled',
            category: 'DB_QUEUE',
            severity: recoverableCount > 0 ? 'CRITICAL' : 'WARNING',
            title: `${dbOps.stalledJobs.length} stalled pipeline job(s) (>15m)`,
            summary: `${recoverableCount} eligible for safe recovery (>=30m inactive in queue/processing).`,
            actionTab: 'database'
        });
    }

    if ((dbOps?.inventory?.failedAnalyses24h || 0) >= 5) {
        signals.push({
            fingerprint: 'db:jobs:failed-24h',
            category: 'DB_QUEUE',
            severity: 'WARNING',
            title: `${dbOps.inventory.failedAnalyses24h} failed analyses in the last 24h`,
            summary: 'Elevated analysis failure rate detected across the platform.',
            actionTab: 'database'
        });
    }

    // 3. Model Quota Exhaustion
    for (const q of dbOps?.activeQuotaPressure || []) {
        signals.push({
            fingerprint: `quota:${q.provider}:${q.modelName}:${q.exhaustionKind}`,
            category: 'QUOTA',
            severity: 'WARNING',
            title: `Provider quota exhausted: ${q.provider} / ${q.modelName}`,
            summary: `${q.affectedBuckets} active bucket(s) hit ${q.exhaustionKind}. Earliest reset: ${q.earliestResetAt || 'unknown'}.`,
            actionTab: 'database'
        });
    }

    // 4. Auth / Webhook Security Bursts
    if ((dbOps?.inventory?.lockedAccounts || 0) > 0) {
        signals.push({
            fingerprint: 'security_locked_accounts',
            category: 'AUTH',
            severity: 'WARNING',
            title: `${dbOps.inventory.lockedAccounts} account(s) currently rate-locked`,
            summary: 'Password lockout threshold triggered recently.',
            actionTab: 'database'
        });
    }

    const totalFailures1h = (dbOps?.securityAnomalies1h || []).reduce((acc, a) => acc + a.count, 0);
    if (totalFailures1h >= 10) {
        signals.push({
            fingerprint: 'security_failure_burst_1h',
            category: 'AUTH',
            severity: 'WARNING',
            title: `${totalFailures1h} auth/security failure events in the last hour`,
            summary: 'Check Database & Queues anomaly summary for event action breakdown.',
            actionTab: 'database'
        });
    }

    // 5. Vercel Targets (Production Deploys, Missing Env Keys, >=2 Prod 5xx Errors)
    for (const target of vercel?.targets || []) {
        if (!target.configured) continue;

        if (target.fetchError) {
            signals.push({
                fingerprint: `vercel:fetch:${target.key}`,
                category: 'VERCEL',
                severity: 'WARNING',
                title: `Could not reach Vercel telemetry for ${target.label}`,
                summary: target.fetchError,
                actionTab: 'vercel'
            });
            continue;
        }

        const prodState = target.latestProduction?.state;
        if (prodState && ['ERROR', 'CANCELED'].includes(prodState)) {
            signals.push({
                fingerprint: `vercel:prod-deploy:${target.key}:${target.latestProduction?.id || 'latest'}`,
                category: 'VERCEL',
                severity: 'CRITICAL',
                title: `Vercel production deploy ${prodState}: ${target.label}`,
                summary: `Commit ${target.latestProduction?.gitCommitShort || 'unknown'} failed on ${target.label}.`,
                actionTab: 'vercel',
                externalUrl: target.latestProduction?.inspectorUrl || null
            });
        }

        if ((target.env?.missingRequiredProdKeys?.length || 0) > 0) {
            signals.push({
                fingerprint: `vercel:env-missing:${target.key}`,
                category: 'VERCEL',
                severity: 'CRITICAL',
                title: `Missing production env key(s) on ${target.label}`,
                summary: `Missing: ${target.env.missingRequiredProdKeys.join(', ')}`,
                actionTab: 'vercel'
            });
        }

        if ((target.recentErrorCount || 0) >= 2) {
            signals.push({
                fingerprint: `vercel:5xx:${target.key}`,
                category: 'VERCEL',
                severity: 'WARNING',
                title: `${target.recentErrorCount} production error logs on ${target.label} (6h)`,
                summary: 'Inspect scrubbed runtime error logs under the Vercel tab.',
                actionTab: 'vercel'
            });
        }
    }

    // 6. GitHub Main Workflows & SHA Parity Drift
    if (github?.configured) {
        if (github.fetchError) {
            signals.push({
                fingerprint: 'github:fetch-error',
                category: 'GITHUB',
                severity: 'WARNING',
                title: 'GitHub telemetry fetch error',
                summary: github.fetchError,
                actionTab: 'github'
            });
        }

        const seenCriticalWorkflows = new Set();
        for (const run of github.workflows || []) {
            if (!run.isCriticalMain || seenCriticalWorkflows.has(run.workflowFile)) continue;
            seenCriticalWorkflows.add(run.workflowFile);
            if (run.status === 'completed' && ['failure', 'timed_out', 'cancelled'].includes(run.conclusion || '')) {
                signals.push({
                    fingerprint: `github:main-wf:${run.workflowFile}:${run.id}`,
                    category: 'GITHUB',
                    severity: 'CRITICAL',
                    title: `GitHub main workflow failed: ${run.name}`,
                    summary: `Conclusion: ${run.conclusion} on commit ${run.shortSha || 'main'}.`,
                    actionTab: 'github',
                    externalUrl: run.htmlUrl || null
                });
            }
        }

        for (const drift of github.shaDrift || []) {
            signals.push({
                fingerprint: `github:sha-drift:${drift.targetKey}:${drift.mainShortSha}`,
                category: 'GITHUB',
                severity: 'WARNING',
                title: `Production SHA drift on ${drift.label}`,
                summary: `Vercel prod is on ${drift.deployedShortSha}, GitHub main is at ${drift.mainShortSha}.`,
                actionTab: 'github'
            });
        }
    }

    // 7. Organization Billing & Setup Readiness (zero-content)
    const twentyFourHoursAgoMs = Date.now() - 24 * 60 * 60 * 1000;
    for (const org of orgOps?.organizations || []) {
        if (org.billing?.status === 'PAST_DUE') {
            signals.push({
                fingerprint: `billing:org:past-due:${org.id}`,
                category: 'BILLING',
                severity: 'CRITICAL',
                title: `Organization payment past due: ${org.slug}`,
                summary: `${org.billing.planTier} subscription payment requires attention.`,
                actionTab: 'orgs'
            });
        }
        if (
            org.billing?.status === 'ACTIVE'
            && (org.billing?.onboardingStatus === 'NEEDS_SETUP' || org.readiness?.provisioningStatus === 'PENDING_DEDICATED_TEI')
        ) {
            signals.push({
                fingerprint: `billing:org:needs-setup:${org.id}`,
                category: 'BILLING',
                severity: 'WARNING',
                title: `Active organization needs setup: ${org.slug}`,
                summary: `Plan ${org.billing.planTier} (${org.billing.seatLimit} seats), TEI status: ${org.readiness?.provisioningStatus || 'PENDING'}.`,
                actionTab: 'orgs'
            });
        }
        const createdMs = Date.parse(org.createdAt || '');
        if (!org.readiness?.hasProviderKey && Number.isFinite(createdMs) && createdMs < twentyFourHoursAgoMs) {
            signals.push({
                fingerprint: `billing:org:no-keys-24h:${org.id}`,
                category: 'BILLING',
                severity: 'INFO',
                title: `Organization has no AI key after 24h: ${org.slug}`,
                summary: 'Setup guide or recovery invite may help their team complete initial setup.',
                actionTab: 'orgs'
            });
        }
    }

    // 8. Quote requests from owners whose order was over the online limit
    for (const quote of quoteRequests) {
        const server = quote.serverRegion ? `, ${quote.serverRegion} server` : '';
        // No address or note here: the Attention list carries no customer detail. Both are on the
        // organization's page in the Organizations tab.
        signals.push({
            fingerprint: `billing:org:quote:${quote.id}`,
            category: 'BILLING',
            severity: 'WARNING',
            title: `Quote requested: ${quote.organization?.slug || 'organization'}`,
            summary: `${quote.people} people, ${quote.cycle}${server}, about $${(quote.totalCents / 100).toLocaleString('en-US')}. Open the organization to see who to reply to.`,
            actionTab: 'orgs'
        });
    }

    // 9. Plans set by hand that end soon (Team, with an end date) or come up for their yearly review
    // (Organization). Named by account ref or slug only: the list carries no customer address.
    for (const plan of manualPlans) {
        const isOrg = plan.kind === 'ORG_REVIEW';
        const soon = plan.daysLeft <= 3;
        const when = plan.daysLeft > 0
            ? `${isOrg ? 'review due' : 'ends'} in ${plan.daysLeft} day${plan.daysLeft === 1 ? '' : 's'}`
            : (isOrg ? 'review is due today' : 'has ended and is in its 2 day grace period');
        signals.push({
            // One entry per plan and period, so acknowledging it holds until the next period.
            fingerprint: `billing:manual:${plan.kind}:${plan.ref}:${new Date(plan.endsAt).toISOString().slice(0, 10)}`,
            category: 'BILLING',
            severity: soon ? 'WARNING' : 'INFO',
            title: isOrg ? `Hand-managed organization review: ${plan.ref}` : `Hand-managed Team plan ends soon: account ${plan.ref}`,
            summary: `${isOrg ? 'Plan' : 'Team plan'} ${when}.${plan.note ? ` Note when set up: ${plan.note}` : ''}`,
            actionTab: isOrg ? 'orgs' : 'setup'
        });
    }

    return signals.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));
}

/**
 * Open quote requests that still need an answer. One leaves this list once the organization has a
 * plan (paid online, or set up by hand), and after 30 days so an old one cannot sit here forever.
 */
export async function listOpenQuoteRequests(db) {
    if (typeof db.organizationQuoteRequest?.findMany !== 'function') return [];
    const rows = await db.organizationQuoteRequest.findMany({
        where: { status: 'OPEN', createdAt: { gt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
            id: true, cycle: true, people: true, serverRegion: true, totalCents: true,
            organization: { select: { slug: true, billing: { select: { status: true } } } }
        }
    });
    return rows.filter((row) => !['ACTIVE', 'MANUAL'].includes(row.organization?.billing?.status));
}

/**
 * Builds the high-signal "Attention Needed" triage queue by evaluating Vercel, GitHub, and DB ops.
 */
export async function getAttentionOverview({
    includeAcknowledged = false,
    bypassCache = false,
    db = prisma
} = {}) {
    const [vercel, dbOps, orgOps, activeAcks, quoteRequests, manualPlans] = await Promise.all([
        getVercelOverview({ bypassCache }),
        getDbOpsOverview({ db }),
        typeof db.organization?.findMany === 'function'
            ? listOrgOnboardingOps({ db }).catch(() => null)
            : Promise.resolve(null),
        db.adminAlertAcknowledgement.findMany({
            where: { expiresAt: { gt: new Date() } },
            select: { fingerprint: true, expiresAt: true, note: true }
        }),
        listOpenQuoteRequests(db).catch(() => []),
        typeof db.user?.findMany === 'function' && typeof db.organization?.findMany === 'function'
            ? listManualPlansEndingSoon({ db }).catch(() => [])
            : Promise.resolve([])
    ]);

    const github = await getGithubOverview({ vercelOverview: vercel, bypassCache });
    const ackMap = new Map(activeAcks.map((a) => [a.fingerprint, a]));

    const allSignals = buildSignals({ vercel, github, dbOps, orgOps, quoteRequests, manualPlans }).map((sig) => {
        const ack = ackMap.get(sig.fingerprint);
        return {
            ...sig,
            acknowledged: Boolean(ack),
            acknowledgedUntil: ack ? ack.expiresAt.toISOString() : null,
            acknowledgedNote: ack?.note || null
        };
    });

    const visibleSignals = includeAcknowledged
        ? allSignals
        : allSignals.filter((s) => !s.acknowledged);

    const counts = {
        critical: visibleSignals.filter((s) => s.severity === 'CRITICAL').length,
        warning: visibleSignals.filter((s) => s.severity === 'WARNING').length,
        acknowledged: allSignals.filter((s) => s.acknowledged).length
    };

    return {
        checkedAt: new Date().toISOString(),
        healthy: counts.critical === 0 && counts.warning === 0,
        counts,
        alerts: visibleSignals,
        integrations: {
            vercelConfigured: vercel.configured,
            githubConfigured: github.configured,
            databaseStatus: dbOps.probes.database.status,
            redisStatus: dbOps.probes.redis
        },
        quickMetrics: {
            users: dbOps.inventory.users,
            organizations: dbOps.inventory.organizations,
            activeSessions: dbOps.inventory.activeSessions,
            stalledJobs: dbOps.stalledJobs.length,
            failedAnalyses24h: dbOps.inventory.failedAnalyses24h,
            tokens24h: dbOps.tokenUsage24h.totalTokens
        }
    };
}

/**
 * Acknowledges/snoozes an active alert fingerprint so the inbox stays focused.
 */
export async function acknowledgeAlert({
    fingerprint,
    category = 'SYSTEM',
    hours = 24,
    note = null,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const safeHours = Math.max(1, Math.min(168, Number(hours) || 24));
    const expiresAt = new Date(Date.now() + safeHours * 60 * 60 * 1000);

    const row = await db.adminAlertAcknowledgement.upsert({
        where: { fingerprint: String(fingerprint) },
        create: {
            fingerprint: String(fingerprint),
            category: String(category || 'SYSTEM').toUpperCase(),
            acknowledgedById: actorUserId,
            note: note ? String(note).slice(0, 200) : null,
            expiresAt
        },
        update: {
            acknowledgedById: actorUserId,
            note: note ? String(note).slice(0, 200) : null,
            expiresAt
        },
        select: {
            fingerprint: true,
            category: true,
            expiresAt: true,
            note: true
        }
    });

    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_ALERT_ACK',
        resource: 'AdminAlertAcknowledgement',
        resourceId: row.fingerprint,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { hours: safeHours, category: row.category }
    });

    return {
        ...row,
        expiresAt: row.expiresAt.toISOString()
    };
}
