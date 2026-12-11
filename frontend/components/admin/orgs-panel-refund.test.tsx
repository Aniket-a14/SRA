import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrgsPanel } from "@/components/admin/orgs-panel";
import type { AdminOrgsOverview, RefundCheckResult } from "@/lib/admin-api";

const overview = (opts: { region?: "EU" | null; workStarted?: boolean } = {}): AdminOrgsOverview => ({
    checkedAt: "2026-12-11T03:30:00Z",
    callerRole: "FULL_ADMIN",
    summary: { total: 1, needsSetup: 0, paidActive: 1, pastDue: 0, noProviderKeys: 0 },
    organizations: [
        {
            id: "org-uuid-1",
            orgRef: "org-uuid...",
            slug: "acme-bio",
            createdAt: "2026-12-09T01:00:00Z",
            billing: {
                planTier: "ORGANIZATION",
                status: "ACTIVE",
                billingCycle: "monthly",
                seatLimit: 25,
                dedicatedServerRegion: opts.region ?? null,
                currentPeriodEnd: null,
                onboardingStatus: "ACTIVE",
                opsNotes: null,
            },
            readiness: {
                hasProviderKey: true,
                embeddingsMode: "lexical_only",
                provisioningStatus: "PENDING_DEDICATED_TEI",
                hasOpsManagedTei: false,
                hasPrivateTei: false,
                serverWorkStarted: opts.workStarted ?? false,
                membersCount: 3,
                invitesCount: 0,
                teamsCount: 1,
                projectsCount: 2,
            },
        },
    ],
});

const base = (extra: Record<string, unknown> = {}) => ({
    loading: false,
    callerRole: "FULL_ADMIN" as const,
    onUpdateBilling: vi.fn(async () => {}),
    onProvisionTei: vi.fn(async () => {}),
    onCreateSetupInvite: vi.fn(async () => "x"),
    ...extra,
});

describe("refund check in the organization panel", () => {
    it("asks for the plan window and shows the answer with the dates", async () => {
        const answer: RefundCheckResult = {
            kind: "plan",
            eligible: true,
            reason: "Inside the 14-day window.",
            firstPaymentAt: "2026-12-08T10:00:00.000Z",
            deadline: "2026-12-22T10:00:00.000Z",
            daysLeft: 11,
        };
        const onCheckRefund = vi.fn(async () => answer);
        render(<OrgsPanel data={overview()} {...base({ onCheckRefund })} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        fireEvent.click(screen.getByRole("button", { name: /Check plan refund window/i }));
        await waitFor(() => expect(onCheckRefund).toHaveBeenCalledWith("org-uuid-1", "plan"));
        const status = await screen.findByRole("status");
        expect(status).toHaveTextContent("Plan: refundable");
        expect(status).toHaveTextContent("Inside the 14-day window.");
        expect(status).toHaveTextContent("Window ends");
    });

    it("says the setup fee is not refundable once work started", async () => {
        const onCheckRefund = vi.fn(async (): Promise<RefundCheckResult> => ({
            kind: "setup",
            eligible: false,
            workStarted: true,
            reason: "Our team has started work on the server, so the setup fee is no longer refundable.",
        }));
        render(<OrgsPanel data={overview({ region: "EU" })} {...base({ onCheckRefund })} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        fireEvent.click(screen.getByRole("button", { name: /Check setup fee refund/i }));
        await waitFor(() => expect(onCheckRefund).toHaveBeenCalledWith("org-uuid-1", "setup"));
        expect(await screen.findByRole("status")).toHaveTextContent("Setup fee: not refundable");
    });

    it("shows the error instead of an answer when the check fails", async () => {
        const onCheckRefund = vi.fn(async () => {
            throw new Error("No paid subscription is tracked for this customer");
        });
        render(<OrgsPanel data={overview()} {...base({ onCheckRefund })} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        fireEvent.click(screen.getByRole("button", { name: /Check plan refund window/i }));
        await waitFor(() => expect(onCheckRefund).toHaveBeenCalled());
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("is not offered when the page does not wire it", () => {
        render(<OrgsPanel data={overview()} {...base()} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        expect(screen.queryByRole("button", { name: /Check plan refund window/i })).toBeNull();
    });
});

describe("work-started tick", () => {
    it("is hidden for an organization with no dedicated server", () => {
        render(<OrgsPanel data={overview()} {...base()} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        expect(screen.queryByLabelText("Work on the server has started")).toBeNull();
    });

    it("sends the tick only when it changed", async () => {
        const onUpdateBilling = vi.fn<(orgId: string, patch: Record<string, unknown>) => Promise<void>>(async () => {});
        render(<OrgsPanel data={overview({ region: "EU" })} {...base({ onUpdateBilling })} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        const save = () => fireEvent.click(screen.getByRole("button", { name: /Save plan & onboarding/i }));

        save();
        await waitFor(() => expect(onUpdateBilling).toHaveBeenCalledTimes(1));
        expect(onUpdateBilling.mock.calls[0][1]).not.toHaveProperty("dedicatedServerWorkStarted");

        fireEvent.click(screen.getByLabelText("Work on the server has started"));
        save();
        await waitFor(() => expect(onUpdateBilling).toHaveBeenCalledTimes(2));
        expect(onUpdateBilling.mock.calls[1][1]).toMatchObject({ dedicatedServerWorkStarted: true });
    });

    it("starts ticked when ops already recorded it, and unticking sends false", async () => {
        const onUpdateBilling = vi.fn<(orgId: string, patch: Record<string, unknown>) => Promise<void>>(async () => {});
        render(<OrgsPanel data={overview({ region: "EU", workStarted: true })} {...base({ onUpdateBilling })} />);
        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        const box = screen.getByLabelText("Work on the server has started") as HTMLInputElement;
        expect(box.checked).toBe(true);
        fireEvent.click(box);
        fireEvent.click(screen.getByRole("button", { name: /Save plan & onboarding/i }));
        await waitFor(() => expect(onUpdateBilling).toHaveBeenCalled());
        expect(onUpdateBilling.mock.calls[0][1]).toMatchObject({ dedicatedServerWorkStarted: false });
    });
});
