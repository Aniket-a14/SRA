import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseXlsxWorkbook } from "@/lib/contracts/xlsx";
import OrgSuiteDetailPage from "@/app/(org)/org/[slug]/suites/[suiteId]/page";

const mocks = vi.hoisted(() => ({
    authFetch: vi.fn(),
    token: "session-token" as string | null,
    capturedBytes: null as Uint8Array | null,
    orgDetail: {
        organization: {
            id: "org-1",
            name: "Acme Bio",
            slug: "acme-bio",
            domain: "acme-bio.com",
            ownerId: "u1",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            myRole: "OWNER" as const,
            capabilities: {
                canView: true,
                canViewAuditLogs: true,
                canCreateDocuments: true,
                canApproveBaselines: true,
                canManageTemplates: true,
                canManageTeams: true,
                canManageMembers: true,
                canManagePolicies: true,
                canManageKeys: true,
                canManageAdmins: true,
                canDeleteOrg: true,
            },
        },
        organizations: [],
        loading: false,
    },
}));

vi.mock("next/navigation", () => ({
    useParams: () => ({ slug: "acme-bio", suiteId: "suite-1" }),
    usePathname: () => "/org/acme-bio/suites/suite-1",
    useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: mocks.token, user: { id: "u1", name: "Ada", email: "ada@acme-bio.com" }, logout: vi.fn() }),
}));

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mocks.authFetch,
}));

vi.mock("@/lib/use-org-portal", () => ({
    useOrganizationDetail: () => mocks.orgDetail,
}));

vi.mock("@/lib/contracts/xlsx", async () => {
    const actual = await vi.importActual<typeof import("@/lib/contracts/xlsx")>("@/lib/contracts/xlsx");
    return {
        ...actual,
        buildXlsxWorkbook: (sheets: Parameters<typeof actual.buildXlsxWorkbook>[0]) => {
            const bytes = actual.buildXlsxWorkbook(sheets);
            mocks.capturedBytes = bytes;
            return bytes;
        },
    };
});

describe("OrgSuiteDetailPage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.capturedBytes = null;
        mocks.token = "session-token";
        if (!URL.createObjectURL) {
            Object.defineProperty(URL, "createObjectURL", { writable: true, value: vi.fn(() => "blob:suite") });
        } else {
            vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:suite");
        }
        if (!URL.revokeObjectURL) {
            Object.defineProperty(URL, "revokeObjectURL", { writable: true, value: vi.fn() });
        } else {
            vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        }
        vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    });

    it("does not request the suite before the session token exists", async () => {
        mocks.token = null;
        mocks.authFetch.mockResolvedValue(new Response("{}", { status: 401 }));
        render(<OrgSuiteDetailPage />);
        // The load is deferred by a microtask, so let it run before looking.
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mocks.authFetch.mock.calls.filter(([url]) => String(url).includes("suite-1"))).toEqual([]);
    });

    it("labels scaffold nodes as Draft scaffold, exports only latest doc per slot with table/matrix sheets, and reports trace resolve errors", async () => {
        const suitePayload = {
            id: "suite-1",
            name: "Bioreactor GAMP 5",
            description: "Validation pack",
            slots: [
                {
                    slotKey: "urs",
                    label: "User Requirements (URS)",
                    category: "URS",
                    formatId: "urs",
                    status: "COMPLETED",
                    analysisId: "doc-urs-new",
                    analysisTitle: "URS Latest",
                    version: 1,
                    resultQuality: "PARTIAL",
                    metadata: { scaffold: true },
                },
                {
                    slotKey: "iq",
                    label: "Installation Qualification (IQ)",
                    category: "IQ",
                    formatId: "iq",
                    upstreamSlots: ["urs"],
                    status: "COMPLETED",
                    analysisId: "doc-iq-1",
                    analysisTitle: "IQ Draft",
                    version: 1,
                    resultQuality: "PARTIAL",
                    metadata: { scaffold: true },
                },
                {
                    slotKey: "oq",
                    label: "Operational Qualification (OQ)",
                    category: "OQ",
                    formatId: "oq",
                    upstreamSlots: ["urs"],
                    status: "PENDING_NODE",
                    analysisId: null,
                },
            ],
            documents: [
                {
                    id: "doc-urs-old",
                    title: "URS Older High Version",
                    suiteSlotKey: "urs",
                    documentCategory: "URS",
                    version: 3,
                    createdAt: "2026-01-01T00:00:00Z",
                    resultJson: {
                        formatId: "urs",
                        userNeeds: [{ id: "URS-OLD", description: "Stale requirement that must not be exported" }],
                    },
                },
                {
                    id: "doc-urs-new",
                    title: "URS Latest",
                    suiteSlotKey: "urs",
                    documentCategory: "URS",
                    version: 1,
                    createdAt: "2026-02-01T00:00:00Z",
                    resultQuality: "PARTIAL",
                    metadata: { scaffold: true },
                    resultJson: {
                        formatId: "urs",
                        userNeeds: [{ id: "URS-1", description: "Latest requirement text" }],
                    },
                },
                {
                    id: "doc-iq-1",
                    title: "IQ Draft",
                    suiteSlotKey: "iq",
                    documentCategory: "IQ",
                    version: 1,
                    createdAt: "2026-02-02T00:00:00Z",
                    resultQuality: "PARTIAL",
                    metadata: { scaffold: true },
                    resultJson: {
                        formatId: "iq",
                        hardwareSoftwareInventory: [
                            { component: "PLC-A", expectedVersion: "4.2", actualVersion: "4.2", status: "Pass" },
                        ],
                        testScripts: [
                            { testId: "IQ-1", upstreamReqId: "URS-1", action: "Verify firmware", expectedResult: "4.2", passFail: "Pass", evidenceRef: "EV-1" },
                        ],
                    },
                },
            ],
            traces: [
                {
                    id: "tr-1",
                    upstreamAnalysisId: "doc-urs-new",
                    upstreamReqId: "URS-1",
                    downstreamAnalysisId: "doc-iq-1",
                    downstreamReqId: "IQ-1",
                    relationType: "VERIFIED_BY_IQ",
                    isSuspect: true,
                },
            ],
            suspectCount: 1,
        };

        mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.includes("/suites/suite-1/traces/tr-1/resolve") && init?.method === "POST") {
                return new Response(
                    JSON.stringify({ success: false, message: "Only editors can resolve suspect traces" }),
                    { status: 403, headers: { "Content-Type": "application/json" } }
                );
            }
            if (url.includes("/suites/suite-1")) {
                return new Response(JSON.stringify({ success: true, data: { suite: suitePayload } }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response(JSON.stringify({ success: true, data: { templates: [] } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            });
        });

        render(<OrgSuiteDetailPage />);

        await waitFor(() => expect(screen.getByText("Bioreactor GAMP 5")).toBeInTheDocument());

        // Draft scaffold labels on documents and buttons
        expect(screen.getAllByText(/Draft scaffold \(v1\)/i).length).toBeGreaterThanOrEqual(2);
        expect(screen.getAllByRole("button", { name: /Regenerate draft scaffold/i }).length).toBe(2);
        expect(screen.getByRole("button", { name: /^Draft scaffold$/i })).toBeInTheDocument();

        // Export suite .xlsx and verify buildSpecSheets + latest-by-createdAt selection
        fireEvent.click(screen.getByRole("button", { name: /Export suite \(\.xlsx\)/i }));
        expect(mocks.capturedBytes).not.toBeNull();

        const parsed = await parseXlsxWorkbook(mocks.capturedBytes!);
        const allSheetJson = JSON.stringify(parsed.sheets);
        expect(allSheetJson).toContain("URS-1");
        expect(allSheetJson).toContain("Latest requirement text");
        expect(allSheetJson).not.toContain("URS-OLD");
        expect(allSheetJson).not.toContain("Stale requirement");
        // Table content from IQ is included via buildSpecSheets
        expect(allSheetJson).toContain("PLC-A");
        expect(allSheetJson).toContain("Verify firmware");

        // Resolve suspect trace with 403 -> checks response and renders error message
        fireEvent.click(screen.getByRole("button", { name: "Mark Reviewed" }));
        await waitFor(() => {
            expect(screen.getByText("Only editors can resolve suspect traces")).toBeInTheDocument();
        });
    });
});
