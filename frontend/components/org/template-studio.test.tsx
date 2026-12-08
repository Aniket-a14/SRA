import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { TemplateStudio } from "@/components/org/template-studio";

const mockAuthFetch = vi.fn();

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}));

describe("TemplateStudio (Visual FormatSpecV2 Builder & Compiler)", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset();
    });

    it("adds custom sections, updates attributes, previews JSON, and publishes organization template", async () => {
        const onCreated = vi.fn();
        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            status: 201,
            json: async () => ({
                status: "success",
                data: {
                    template: {
                        id: "tpl-99",
                        name: "Pharma Validation IQ",
                        version: 1,
                        category: "IQ",
                    },
                },
            }),
        });

        render(<TemplateStudio organizationId="org-1" scope="ORGANIZATION" onCreated={onCreated} />);

        fireEvent.change(screen.getByDisplayValue("Company GAMP 5 URS"), {
            target: { value: "Pharma Validation IQ" },
        });
        fireEvent.change(screen.getByLabelText("Document Category"), {
            target: { value: "IQ" },
        });
        fireEvent.click(screen.getByText("+ Custom Table"));
        fireEvent.click(screen.getByText("Inspect FormatSpecV2 JSON"));

        expect(screen.getByText(/"idPrefix": "IQ"/)).toBeInTheDocument();

        fireEvent.click(screen.getByText("Publish Organization Template"));

        await waitFor(() => {
            expect(mockAuthFetch).toHaveBeenCalledTimes(1);
            expect(onCreated).toHaveBeenCalledWith(
                expect.objectContaining({ id: "tpl-99", category: "IQ" })
            );
        });

        const [url, init] = mockAuthFetch.mock.calls[0];
        expect(url).toContain("/api/v1/templates");
        expect(init.method).toBe("POST");
        const body = JSON.parse(init.body);
        expect(body.organizationId).toBe("org-1");
        expect(body.formatSpecJson.sections.length).toBe(5);
    });
});
