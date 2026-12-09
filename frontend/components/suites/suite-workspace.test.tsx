import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SuiteDetailWorkspace } from "./suite-detail-workspace";
import { ConnectedSuiteStrip } from "./connected-suite-strip";
import type { SuiteDetail } from "./types";
import type { Analysis } from "@/types/analysis";

const mocks = vi.hoisted(() => ({
    authFetch: vi.fn(),
    onReload: vi.fn(async () => {}),
    onOpenSuiteHref: vi.fn(),
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "tok-1", user: { id: "u1", name: "Ada" } }),
}));

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mocks.authFetch,
}));

vi.mock("sonner", () => ({
    toast: { loading: vi.fn(() => "id"), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

describe("SuiteDetailWorkspace & ConnectedSuiteStrip", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("allows authoring a manual trace link and triggering remaining AI generation", async () => {
        const suite: SuiteDetail = {
            id: "suite-1",
            name: "Telemetry Suite",
            description: "Connected specs",
            slots: [
                { slotKey: "urs", label: "User Requirements", category: "URS", formatId: "urs", status: "COMPLETED", analysisId: "an-urs", version: 1 },
                { slotKey: "frs", label: "Functional Spec", category: "FRS", formatId: "frs", status: "COMPLETED", analysisId: "an-frs", version: 1, upstreamSlots: ["urs"] },
                { slotKey: "dsw", label: "Design Workbook", category: "DS", formatId: "dsw", status: "PENDING_NODE", analysisId: null, upstreamSlots: ["frs"] },
            ],
            documents: [
                {
                    id: "an-urs",
                    title: "URS Doc",
                    suiteSlotKey: "urs",
                    documentCategory: "URS",
                    version: 1,
                    resultJson: { formatId: "urs", userNeeds: [{ id: "URS-1", description: "Log telemetry" }] },
                },
                {
                    id: "an-frs",
                    title: "FRS Doc",
                    suiteSlotKey: "frs",
                    documentCategory: "FRS",
                    version: 1,
                    resultJson: {
                        formatId: "frs",
                        functionalModules: [{ name: "Ingest", functionalRequirements: [{ id: "FRS-1", description: "Hash packets" }] }],
                    },
                },
            ],
            traces: [],
            suspectCount: 0,
        };

        mocks.authFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: {} }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
        }));

        render(
            <SuiteDetailWorkspace
                suite={suite}
                canCreate
                documentHref={(id) => `/analysis/${id}`}
                onReload={mocks.onReload}
            />
        );

        // Open manual trace form & create trace link
        fireEvent.click(screen.getByRole("button", { name: /Add trace link/i }));
        fireEvent.change(screen.getByLabelText("Upstream document"), { target: { value: "an-urs" } });
        fireEvent.change(screen.getByLabelText("Upstream requirement"), { target: { value: "URS-1" } });
        fireEvent.change(screen.getByLabelText("Downstream document"), { target: { value: "an-frs" } });
        fireEvent.change(screen.getByLabelText("Downstream requirement"), { target: { value: "FRS-1" } });
        fireEvent.click(screen.getByRole("button", { name: /Save trace link/i }));

        await waitFor(() => {
            expect(mocks.authFetch).toHaveBeenCalledWith(
                expect.stringContaining("/api/v1/suites/suite-1/traces"),
                expect.objectContaining({ method: "POST" })
            );
        });

        // Trigger Generate remaining with AI
        fireEvent.click(screen.getByRole("button", { name: /Generate remaining with AI/i }));
        await waitFor(() => {
            expect(mocks.authFetch).toHaveBeenCalledWith(
                expect.stringContaining("/api/v1/suites/suite-1/generate-all"),
                expect.objectContaining({ method: "POST" })
            );
        });
    });

    it("ConnectedSuiteStrip on standalone completed doc can derive connected suite", async () => {
        const analysis = {
            id: "an-standalone",
            status: "COMPLETED",
            title: "Pump URS",
            suiteId: null,
        } as unknown as Analysis;

        mocks.authFetch.mockImplementation(async (url: string) => {
            if (String(url).includes("/templates/blueprints")) {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            blueprints: [
                                { id: "urs-frs-dsw", name: "Core Engineering Suite (URS + FRS + DSW)", nodes: [{ slotKey: "urs", label: "URS", category: "URS" }] },
                            ],
                        },
                    }),
                    { status: 200, headers: { "Content-Type": "application/json" } }
                );
            }
            return new Response(
                JSON.stringify({ success: true, data: { suite: { id: "suite-derived-1" } } }),
                { status: 201, headers: { "Content-Type": "application/json" } }
            );
        });

        render(
            <ConnectedSuiteStrip
                analysis={analysis}
                token="tok-1"
                onOpenSuiteHref={mocks.onOpenSuiteHref}
            />
        );

        fireEvent.click(screen.getByRole("button", { name: /Derive connected docs/i }));
        await waitFor(() => expect(screen.getByRole("button", { name: /Create connected suite/i })).toBeInTheDocument());
        fireEvent.click(screen.getByRole("button", { name: /Create connected suite/i }));

        await waitFor(() => {
            expect(mocks.authFetch).toHaveBeenCalledWith(
                expect.stringContaining("/api/v1/suites/from-analysis/an-standalone"),
                expect.objectContaining({ method: "POST" })
            );
            expect(mocks.onOpenSuiteHref).toHaveBeenCalledWith("/suites/suite-derived-1");
        });
    });
});
