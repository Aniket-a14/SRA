import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis } from "@/types/analysis";
import { DocumentCanvas } from "./document-canvas";

const mocks = vi.hoisted(() => ({
    authFetch: vi.fn(),
    flushNow: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
    toastInfo: vi.fn(),
    toastLoading: vi.fn(() => "toast-id"),
}));

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mocks.authFetch,
}));

vi.mock("sonner", () => ({
    toast: {
        loading: mocks.toastLoading,
        success: mocks.toastSuccess,
        error: mocks.toastError,
        info: mocks.toastInfo,
    },
}));

vi.mock("@/lib/collab/use-collab-document", () => ({
    useCollabDocument: ({ baseAnalysis }: { baseAnalysis: Analysis }) => ({
        doc: null,
        liveResult: baseAnalysis,
        peers: [],
        syncStatus: "connected",
        role: "OWNER",
        canEdit: true,
        canUndo: false,
        canRedo: false,
        hasUnsyncedChanges: false,
        isFinalized: false,
        docEpoch: 1,
        contentRevision: 1,
        commentsVersion: 0,
        hasRecoveryDraft: false,
        undo: vi.fn(),
        redo: vi.fn(),
        flushNow: mocks.flushNow,
        setActiveSection: vi.fn(),
        reapplyRecoveryDraft: vi.fn(),
        discardRecoveryDraft: vi.fn(),
    }),
}));

vi.mock("@/components/ui/sheet", () => ({
    Sheet: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
    DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button type="button" onClick={onClick}>{children}</button>
    ),
}));

vi.mock("@/components/ui/alert-dialog", () => ({
    AlertDialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogCancel: ({ children }: { children: React.ReactNode }) => <button type="button">{children}</button>,
    AlertDialogAction: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button type="button" onClick={onClick}>{children}</button>
    ),
}));

vi.mock("@/components/analysis/format-results", () => ({ FormatResults: () => null }));
vi.mock("@/components/analysis/sources-panel", () => ({ SourcesPanel: () => null }));
vi.mock("@/components/analysis/cli-traceability-panel", () => ({ CliTraceabilityPanel: () => null }));
vi.mock("@/components/analysis/task-inspector-dialog", () => ({ TaskInspectorDialog: () => null }));
vi.mock("@/components/analysis/print-cover-page", () => ({ PrintCoverPage: () => null }));
vi.mock("@/components/analysis/recycling-panel", () => ({ RecyclingPanel: () => null }));
vi.mock("@/components/collab/review-comments-sheet", () => ({ ReviewCommentsSheet: () => null }));
vi.mock("@/components/collab/collab-presence-bar", () => ({ CollabPresenceBar: () => null }));

describe("DocumentCanvas import-merge and evolve flows", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.flushNow.mockResolvedValue({ contentRevision: 2 });
    });

    it("awaits collab.flushNow() before import-merge, does not navigate on unchanged, and renders unapplied entries", async () => {
        const callOrder: string[] = [];
        mocks.flushNow.mockImplementation(async () => {
            callOrder.push("flushNow");
            return { contentRevision: 2 };
        });
        mocks.authFetch.mockImplementation(async (url: string) => {
            callOrder.push(url);
            return new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        preview: false,
                        unchanged: true,
                        analysis: { id: "a1" },
                        diffSummary: {
                            added: [],
                            modified: [],
                            unchangedCount: 4,
                            unapplied: [
                                {
                                    reqId: "FR-1",
                                    field: "priority",
                                    reason: "this requirement is plain text, so only its statement can change",
                                },
                            ],
                        },
                    },
                }),
                { status: 200, headers: { "Content-Type": "application/json" } }
            );
        });

        const onNavigate = vi.fn();
        render(
            <DocumentCanvas
                analysis={{ id: "a1", version: 1, status: "COMPLETED", projectTitle: "Portal", formatId: "volere" } as unknown as Analysis}
                analysisId="a1"
                token="jwt-1"
                onNavigate={onNavigate}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );

        const fileInput = screen.getByLabelText("Upload file to merge") as HTMLInputElement;
        const csvFile = new File(["Requirement ID,Description\nFR-1,Hello\n"], "edits.csv", { type: "text/csv" });
        fireEvent.change(fileInput, { target: { files: [csvFile] } });

        fireEvent.click(screen.getByRole("button", { name: "Merge as New Version" }));

        await waitFor(() => {
            expect(screen.getByText(/No changes detected — no new version was created/i)).toBeInTheDocument();
        });

        expect(callOrder[0]).toBe("flushNow");
        expect(callOrder[1]).toContain("/api/v1/analyze/a1/import-merge");
        expect(onNavigate).not.toHaveBeenCalled();
        expect(mocks.toastInfo).toHaveBeenCalledWith(expect.stringMatching(/No changes detected/i));
        expect(screen.getByText(/Unapplied \(1\)/i)).toBeInTheDocument();
        expect(screen.getByText(/FR-1 \(priority\): this requirement is plain text/i)).toBeInTheDocument();
    });

    it("awaits collab.flushNow() before evolve and displays HTTP error message when evolve fails or drops requirement IDs", async () => {
        const callOrder: string[] = [];
        mocks.flushNow.mockImplementation(async () => {
            callOrder.push("flushNow");
            return { contentRevision: 3 };
        });
        mocks.authFetch.mockImplementation(async (url: string) => {
            callOrder.push(url);
            return new Response(
                JSON.stringify({
                    success: false,
                    message: "Model output dropped untouched requirement IDs: FR-2, FR-3",
                }),
                { status: 422, headers: { "Content-Type": "application/json" } }
            );
        });

        const onNavigate = vi.fn();
        render(
            <DocumentCanvas
                analysis={{ id: "a1", version: 1, status: "COMPLETED", projectTitle: "Portal", formatId: "volere" } as unknown as Analysis}
                analysisId="a1"
                token="jwt-1"
                onNavigate={onNavigate}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );

        fireEvent.click(screen.getByRole("button", { name: "Change Request Delta" }));
        const textarea = screen.getByPlaceholderText(/Add URS-12 requiring SSO/i);
        fireEvent.change(textarea, { target: { value: "Add URS-12 for SAML SSO" } });
        fireEvent.click(screen.getByRole("button", { name: /Apply Change Request/i }));

        await waitFor(() => {
            expect(screen.getByRole("alert")).toHaveTextContent(
                "Model output dropped untouched requirement IDs: FR-2, FR-3"
            );
        });

        expect(callOrder[0]).toBe("flushNow");
        expect(callOrder[1]).toContain("/api/v1/analyze/a1/evolve");
        expect(mocks.toastError).toHaveBeenCalledWith(
            "Model output dropped untouched requirement IDs: FR-2, FR-3"
        );
        expect(onNavigate).not.toHaveBeenCalled();
    });
});
