import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ImportSrsPanel } from "./import-srs-panel";

const mockAuthFetch = vi.fn();

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}));

describe("ImportSrsPanel", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset();
        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                data: {
                    templates: [
                        {
                            id: "urs",
                            slug: "urs",
                            name: "User Requirements Specification (URS)",
                            category: "URS",
                            scope: "SYSTEM",
                            isSystem: true,
                            version: 1,
                        },
                    ],
                },
            }),
        });
    });

    it("previews an existing SRS upload and invokes POST /api/v1/analyze/import with inferred structure toggle", async () => {
        const onImported = vi.fn();
        render(<ImportSrsPanel organizationId="org-1" onImported={onImported} />);

        const textbox = await screen.findByPlaceholderText(/or paste Markdown/i);
        fireEvent.change(textbox, { target: { value: "URS-1: Maintain sterile pressure." } });

        fireEvent.click(screen.getByLabelText(/Infer custom schema directly/i));

        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                data: {
                    preview: true,
                    spec: { id: "inferred", name: "Inferred Spec", sections: [{ id: "reqs", title: "Reqs", kind: "requirement-group" }] },
                    idPreservationReport: {
                        sourceCount: 1,
                        preservedCount: 1,
                        preservedIds: ["URS-1"],
                        missingIds: [],
                        preservedRatio: 1,
                    },
                },
            }),
        });

        fireEvent.click(screen.getByText(/Preview Mapping/i));

        await waitFor(() => {
            expect(screen.getByText(/IDs Preserved: 1\/1/i)).toBeInTheDocument();
        });

        const importCall = mockAuthFetch.mock.calls.find(([url]) => String(url).endsWith("/api/v1/analyze/import"));
        expect(importCall).toBeDefined();
        const body = JSON.parse(String(importCall?.[1]?.body || "{}"));
        expect(body.organizationId).toBe("org-1");
        expect(body.inferCustomTemplate).toBe(true);
        expect(body.dryRun).toBe(true);
    });

    it("defaults to Auto-detect from file and omits formatId and templateId unless explicitly selected", async () => {
        const onImported = vi.fn();
        render(<ImportSrsPanel organizationId="org-1" onImported={onImported} />);

        const select = (await screen.findByLabelText(/Target Schema \/ Company Template/i)) as HTMLSelectElement;
        expect(select.value).toBe("");
        expect(screen.getByRole("option", { name: "Auto-detect from file" })).toBeInTheDocument();

        const textbox = screen.getByPlaceholderText(/or paste Markdown/i);
        fireEvent.change(textbox, { target: { value: "URS-1: Maintain sterile pressure." } });

        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                data: {
                    preview: false,
                    analysis: { id: "ana-auto-1" },
                    spec: { id: "urs", name: "URS", sections: [] },
                    idPreservationReport: {
                        sourceCount: 1,
                        preservedCount: 1,
                        preservedIds: ["URS-1"],
                        missingIds: [],
                        preservedRatio: 1,
                    },
                },
            }),
        });

        fireEvent.click(screen.getByText(/Import & Open Document/i));

        await waitFor(() => expect(onImported).toHaveBeenCalledWith("ana-auto-1"));

        const importCall = mockAuthFetch.mock.calls.find(([url]) => String(url).endsWith("/api/v1/analyze/import"));
        const body = JSON.parse(String(importCall?.[1]?.body || "{}"));
        expect(body.formatId).toBeUndefined();
        expect(body.templateId).toBeUndefined();
        expect(body.inferCustomTemplate).toBe(false);
    });
});
