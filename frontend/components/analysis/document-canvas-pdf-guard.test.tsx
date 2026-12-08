import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import * as React from "react";
import type { Analysis } from "@/types/analysis";
import { DocumentCanvas } from "./document-canvas";

const mockExportSrsToPdf = vi.fn();
const mockExportSrsToDocx = vi.fn();
const mockExportSrsToMarkdown = vi.fn();
const mockSaveAs = vi.fn();

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => vi.fn(),
}));

vi.mock("file-saver", () => ({
    saveAs: mockSaveAs,
}));

vi.mock("sonner", () => ({
    toast: {
        loading: vi.fn(() => "toast-id"),
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    },
}));

vi.mock("@/lib/srs-export", async () => {
    const actual = await vi.importActual<typeof import("@/lib/srs-export")>("@/lib/srs-export");
    return {
        ...actual,
        exportSrsToPdf: (...args: unknown[]) => mockExportSrsToPdf(...args),
        exportSrsToDocx: (...args: unknown[]) => mockExportSrsToDocx(...args),
        exportSrsToMarkdown: (...args: unknown[]) => mockExportSrsToMarkdown(...args),
    };
});

// Flatten Radix DropdownMenu primitives so click handlers can be invoked directly in jsdom.
vi.mock("@/components/ui/dropdown-menu", () => ({
    DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSub: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSubTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSubContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuItem: ({
        children,
        onClick,
        disabled,
    }: {
        children: React.ReactNode;
        onClick?: () => void;
        disabled?: boolean;
    }) => (
        <button type="button" disabled={disabled} onClick={onClick}>
            {children}
        </button>
    ),
}));

vi.mock("@/components/analysis/format-results", () => ({
    FormatResults: () => <div data-testid="format-results" />,
}));
vi.mock("@/components/analysis/sources-panel", () => ({
    SourcesPanel: () => null,
}));
vi.mock("@/components/analysis/cli-traceability-panel", () => ({
    CliTraceabilityPanel: () => null,
}));
vi.mock("@/components/analysis/task-inspector-dialog", () => ({
    TaskInspectorDialog: () => null,
}));
vi.mock("@/components/analysis/print-cover-page", () => ({
    PrintCoverPage: () => null,
}));
vi.mock("@/components/analysis/tabs/knowledge-graph-tab", () => ({
    KnowledgeGraphTab: ({ projectId, analysisId, canEdit }: { projectId: string; analysisId?: string; canEdit?: boolean }) => (
        <div
            data-testid="knowledge-graph-tab"
            data-project-id={projectId}
            data-analysis-id={analysisId || ""}
            data-can-edit={String(Boolean(canEdit))}
        />
    ),
}));

describe("DocumentCanvas toolbar", () => {
    // On a phone the actions did not wrap, which put Finalize and Export off screen.
    // jsdom has no layout, so this pins the classes that let the row wrap.
    it("lets the document actions wrap onto a second line", () => {
        render(
            <DocumentCanvas
                analysis={{ projectTitle: "Fleet Portal" } as unknown as Analysis}
                analysisId="a1"
                token="t"
                currentUserId="u1"
                onRefresh={vi.fn()}
                onNavigate={vi.fn()}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );
        const actions = screen.getByTestId("document-actions");
        expect(actions).toHaveClass("flex-wrap");
        expect(actions).not.toHaveClass("shrink-0");
        expect(actions.parentElement).toHaveClass("flex-wrap");
        expect(actions).toContainElement(screen.getByRole("button", { name: "Finalize" }));
    });
});

describe("DocumentCanvas PDF export in-flight guard", () => {
    beforeEach(() => {
        mockExportSrsToPdf.mockReset();
        mockExportSrsToDocx.mockReset();
        mockExportSrsToMarkdown.mockReset();
        mockSaveAs.mockReset();
    });

    it("ignores duplicate PDF export clicks while a compile request is already pending", async () => {
        let resolvePdf!: (val: { blob: Blob; filename: string; tex: string }) => void;
        mockExportSrsToPdf.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolvePdf = resolve;
                })
        );

        render(
            <DocumentCanvas
                analysis={{ projectTitle: "Fleet Portal" } as unknown as Analysis}
                analysisId="a1"
                token="jwt-1"
                onNavigate={vi.fn()}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );

        const ieeeButtons = screen.getAllByRole("button", { name: /IEEE 830-1998/i });
        const pdfIeeeButton = ieeeButtons[0];

        fireEvent.click(pdfIeeeButton);
        fireEvent.click(pdfIeeeButton);

        expect(pdfIeeeButton).toBeDisabled();
        await vi.waitFor(() => expect(mockExportSrsToPdf).toHaveBeenCalledTimes(1));

        resolvePdf({ blob: new Blob(["%PDF-1.4"]), filename: "Fleet_Portal_IEEE830.pdf", tex: "" });
        await vi.waitFor(() => expect(pdfIeeeButton).not.toBeDisabled());
        expect(mockSaveAs).toHaveBeenCalledTimes(1);
        expect(mockExportSrsToPdf).toHaveBeenCalledTimes(1);
    });

    it("locks download exports directly to the generated analysis format (e.g. Volere)", async () => {
        mockExportSrsToPdf.mockResolvedValue({
            blob: new Blob(["%PDF-1.4"]),
            filename: "Fleet_Portal_VOLERE.pdf",
            tex: "",
        });
        mockExportSrsToDocx.mockResolvedValue({
            blob: new Blob(["docx"]),
            filename: "Fleet_Portal_VOLERE.docx",
        });
        mockExportSrsToMarkdown.mockReturnValue({
            text: "# Fleet Portal",
            filename: "Fleet_Portal_VOLERE.md",
        });

        render(
            <DocumentCanvas
                analysis={{ projectTitle: "Fleet Portal", formatId: "volere" } as unknown as Analysis}
                analysisId="a1"
                token="jwt-1"
                onNavigate={vi.fn()}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );

        expect(screen.getByText("Format: Volere")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: /IEEE 830-1998/i })).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "Download PDF (Volere)" }));
        await vi.waitFor(() =>
            expect(mockExportSrsToPdf).toHaveBeenCalledWith(
                expect.objectContaining({ formatId: "volere" }),
                "Fleet Portal",
                "volere",
                expect.objectContaining({ token: "jwt-1" })
            )
        );

        fireEvent.click(screen.getByRole("button", { name: "Download Word (.docx)" }));
        await vi.waitFor(() =>
            expect(mockExportSrsToDocx).toHaveBeenCalledWith(
                expect.objectContaining({ formatId: "volere" }),
                "Fleet Portal",
                "volere"
            )
        );

        fireEvent.click(screen.getByRole("button", { name: "Download Markdown (.md)" }));
        await vi.waitFor(() =>
            expect(mockExportSrsToMarkdown).toHaveBeenCalledWith(
                expect.objectContaining({ formatId: "volere" }),
                "Fleet Portal",
                "volere"
            )
        );
    });

    it("switches between Specification and Knowledge Graph on non-IEEE formats", async () => {
        render(
            <DocumentCanvas
                analysis={{ projectTitle: "Fleet Portal", formatId: "volere", projectId: "p1" } as unknown as Analysis}
                analysisId="a1"
                token="jwt-1"
                onNavigate={vi.fn()}
                isFinalizing={false}
                onFinalize={vi.fn()}
                onImproveClick={vi.fn()}
            />
        );

        expect(screen.getByTestId("format-results")).toBeInTheDocument();
        const graphToggle = screen.getByRole("button", { name: /Knowledge Graph/i });
        fireEvent.click(graphToggle);

        const graphView = await screen.findByTestId("knowledge-graph-tab");
        expect(graphView).toHaveAttribute("data-project-id", "p1");
        expect(graphView).toHaveAttribute("data-analysis-id", "a1");
        expect(graphView).toHaveAttribute("data-can-edit", "false");

        fireEvent.click(screen.getByRole("button", { name: /Specification/i }));
        expect(screen.getByTestId("format-results")).toBeInTheDocument();
    });
});
