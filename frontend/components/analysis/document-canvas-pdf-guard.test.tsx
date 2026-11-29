import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import * as React from "react";
import type { Analysis } from "@/types/analysis";
import { DocumentCanvas } from "./document-canvas";

const mockExportSrsToPdf = vi.fn();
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
vi.mock("@/components/analysis/dfd-generation-dialog", () => ({
    DFDGenerationDialog: () => null,
}));
vi.mock("@/components/analysis/print-cover-page", () => ({
    PrintCoverPage: () => null,
}));

describe("DocumentCanvas PDF export in-flight guard", () => {
    beforeEach(() => {
        mockExportSrsToPdf.mockReset();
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
});
