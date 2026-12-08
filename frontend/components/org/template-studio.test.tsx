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

    it("preserves input element identity and focus when editing section, column, and attribute labels", () => {
        render(<TemplateStudio organizationId="org-1" scope="ORGANIZATION" />);

        const sectionTitleInput = screen.getByLabelText("Section 1 title") as HTMLInputElement;
        sectionTitleInput.focus();
        expect(document.activeElement).toBe(sectionTitleInput);

        fireEvent.change(sectionTitleInput, { target: { value: "System Purpose" } });
        expect(screen.getByLabelText("Section 1 title")).toBe(sectionTitleInput);
        expect(document.activeElement).toBe(sectionTitleInput);

        const colLabelInput = screen.getByDisplayValue("Requirement ID") as HTMLInputElement;
        colLabelInput.focus();
        fireEvent.change(colLabelInput, { target: { value: "Req Identifier" } });
        expect(screen.getByDisplayValue("Req Identifier")).toBe(colLabelInput);
        expect(document.activeElement).toBe(colLabelInput);

        const attrLabelInput = screen.getByDisplayValue("GAMP Category") as HTMLInputElement;
        attrLabelInput.focus();
        fireEvent.change(attrLabelInput, { target: { value: "GAMP Class" } });
        expect(screen.getByDisplayValue("GAMP Class")).toBe(attrLabelInput);
        expect(document.activeElement).toBe(attrLabelInput);
    });

    it("preserves raw enum text while typing commas/spaces, parses on blur and on save without blur, and never leaks internal keys", async () => {
        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            status: 201,
            json: async () => ({
                status: "success",
                data: {
                    template: {
                        id: "tpl-enum",
                        name: "Company GAMP 5 URS",
                        version: 1,
                        category: "URS",
                    },
                },
            }),
        });

        render(<TemplateStudio organizationId="org-1" scope="ORGANIZATION" />);

        // Table column enum input: allow trailing comma and space without losing characters
        const methodEnumInput = screen.getByDisplayValue("Test, Inspection, Analysis, Demonstration") as HTMLInputElement;
        fireEvent.change(methodEnumInput, { target: { value: "Test, Demo, " } });
        expect(methodEnumInput.value).toBe("Test, Demo, ");
        fireEvent.blur(methodEnumInput);
        expect(methodEnumInput.value).toBe("Test, Demo");

        // Custom attribute enum input: type raw text and save WITHOUT blurring first
        const gampEnumInput = screen.getByDisplayValue("Cat 1, Cat 3, Cat 4, Cat 5") as HTMLInputElement;
        fireEvent.change(gampEnumInput, { target: { value: "Cat 1, Cat 4,  Cat 5, " } });
        expect(gampEnumInput.value).toBe("Cat 1, Cat 4,  Cat 5, ");

        fireEvent.click(screen.getByText("Publish Organization Template"));

        await waitFor(() => expect(mockAuthFetch).toHaveBeenCalledTimes(1));
        const body = JSON.parse(mockAuthFetch.mock.calls[0][1].body);
        const specStr = JSON.stringify(body.formatSpecJson);
        expect(specStr).not.toContain("_key");
        expect(specStr).not.toContain("_enumText");

        const verificationSec = body.formatSpecJson.sections.find((s: { id: string }) => s.id === "verificationSchedule");
        const methodCol = verificationSec.columns.find((c: { id: string }) => c.id === "verificationMethod");
        expect(methodCol.enumValues).toEqual(["Test", "Demo"]);

        const gampAttr = body.formatSpecJson.customAttributes.find((a: { id: string }) => a.id === "gampCategory");
        expect(gampAttr.enumValues).toEqual(["Cat 1", "Cat 4", "Cat 5"]);
    });
});
