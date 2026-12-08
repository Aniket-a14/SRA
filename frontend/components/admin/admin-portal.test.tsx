import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AttentionPanel } from "@/components/admin/attention-panel";
import { VercelPanel } from "@/components/admin/vercel-panel";
import type { AttentionOverview, VercelOverview } from "@/lib/admin-api";

const sampleAttention: AttentionOverview = {
    checkedAt: "2026-12-09T00:00:00Z",
    healthy: false,
    callerRole: "FULL_ADMIN",
    counts: { critical: 1, warning: 0, acknowledged: 0 },
    alerts: [
        {
            fingerprint: "vercel:env-missing:backend",
            category: "VERCEL",
            severity: "CRITICAL",
            title: "Missing production env key(s) on Backend API (Express)",
            summary: "Missing: VERCEL_TOKEN",
            actionTab: "vercel",
            acknowledged: false,
            acknowledgedUntil: null,
            acknowledgedNote: null,
        },
    ],
    integrations: {
        vercelConfigured: true,
        githubConfigured: true,
        databaseStatus: "UP",
        redisStatus: "UP",
    },
    quickMetrics: {
        users: 10,
        organizations: 2,
        activeSessions: 4,
        stalledJobs: 0,
        failedAnalyses24h: 0,
        tokens24h: 1200,
    },
};

describe("Super Admin portal panels", () => {
    it("hides mutation controls from VIEWER and exposes Acknowledge 24h for FULL_ADMIN", () => {
        const onAck = vi.fn(async () => {});
        const onNav = vi.fn();
        const { rerender } = render(
            <AttentionPanel
                data={sampleAttention}
                loading={false}
                callerRole="VIEWER"
                includeAck={false}
                onToggleIncludeAck={vi.fn()}
                onAcknowledge={onAck}
                onNavigateTab={onNav}
            />
        );

        expect(screen.getByText("Missing production env key(s) on Backend API (Express)")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /Acknowledge 24h/i })).toBeNull();

        rerender(
            <AttentionPanel
                data={sampleAttention}
                loading={false}
                callerRole="FULL_ADMIN"
                includeAck={false}
                onToggleIncludeAck={vi.fn()}
                onAcknowledge={onAck}
                onNavigateTab={onNav}
            />
        );
        expect(screen.getByRole("button", { name: /Acknowledge 24h/i })).toBeInTheDocument();
    });

    it("renders Vercel env keys & targets without exposing secret values", () => {
        const vercelData: VercelOverview = {
            configured: true,
            targets: [
                {
                    key: "backend",
                    label: "Backend API (Express)",
                    configured: true,
                    deployments: [],
                    latestProduction: {
                        id: "dpl_1",
                        name: "sra-backend",
                        url: "https://sra-backend-six.vercel.app",
                        state: "READY",
                        target: "production",
                        gitBranch: "main",
                        gitCommitSha: "8ff3ec2abc",
                        gitCommitShort: "8ff3ec2",
                        gitCommitMessage: "deploy",
                        createdAt: null,
                        readyAt: null,
                        durationMs: null,
                        inspectorUrl: null,
                    },
                    env: {
                        vars: [
                            {
                                key: "DATABASE_URL",
                                targets: ["production", "preview"],
                                type: "encrypted",
                                updatedAt: null,
                                configuredInProd: true,
                            },
                        ],
                        missingRequiredProdKeys: [],
                        previewOnlyKeys: [],
                    },
                    logs: [],
                    recentErrorCount: 0,
                },
            ],
        };

        render(
            <VercelPanel
                data={vercelData}
                loading={false}
                callerRole="FULL_ADMIN"
                logLevel="error_warning"
                onChangeLogLevel={vi.fn()}
                onRedeploy={vi.fn(async () => {})}
            />
        );

        expect(screen.getByText("DATABASE_URL")).toBeInTheDocument();
        expect(screen.getByText("prod")).toBeInTheDocument();
        expect(screen.getByText("Trigger Prod Redeploy")).toBeInTheDocument();
    });
});
