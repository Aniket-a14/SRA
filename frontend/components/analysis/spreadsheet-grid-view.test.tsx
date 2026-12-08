import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { hydrateYDocFromResultJson, yDocToResultJson } from "@/lib/contracts/collab";
import { SpreadsheetGridView } from "./spreadsheet-grid-view";
import type { AnalysisResult } from "@/types/analysis";

describe("SpreadsheetGridView", () => {
    it("renders requirements & custom table sheets and writes edits live into Yjs Y.Doc", () => {
        const docSnap = {
            formatId: "urs",
            projectTitle: "Cleanroom HVAC URS",
            overview: { purpose: "Maintain ISO Class 5 airflow." },
            userNeeds: [
                {
                    id: "URS-1",
                    description: "System shall maintain +15 Pa differential pressure.",
                    rationale: "ISO 14644 compliance",
                    verificationMethod: "Test",
                    priority: "Must",
                },
                {
                    id: "URS-2",
                    description: "System shall alarm within 5s of pressure drop.",
                    rationale: "Operator safety",
                    verificationMethod: "Demonstration",
                    priority: "Should",
                },
            ],
            acceptanceCriteria: [
                { id: "URS-1", criterion: "Zero alarms for 24h", verificationMethod: "Test" },
            ],
        } as unknown as AnalysisResult;

        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), docSnap as unknown as Record<string, unknown>, "urs");

        render(
            <SpreadsheetGridView
                analysis={docSnap}
                projectTitle="Cleanroom HVAC URS"
                collabDoc={yDoc}
                canEdit={true}
            />,
        );

        expect(screen.getByText("URS-1")).toBeInTheDocument();
        expect(screen.getByText("URS-2")).toBeInTheDocument();

        // Filter to Demonstration only -> hides URS-1
        fireEvent.change(screen.getByLabelText("Filter by verification method"), { target: { value: "Demonstration" } });
        expect(screen.queryByText("URS-1")).toBeNull();
        expect(screen.getByText("URS-2")).toBeInTheDocument();

        // Edit URS-2 description live via Yjs
        const descInput = screen.getByLabelText("URS-2 Description") as HTMLTextAreaElement;
        fireEvent.change(descInput, { target: { value: "System shall sound alarm within 2s of pressure drop." } });

        const synced = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "urs") as {
            userNeeds: Array<{ description: string }>;
        };
        expect(synced.userNeeds[1].description).toBe(
            "System shall sound alarm within 2s of pressure drop.",
        );
    });

    it("matches requirement Yjs records by reqId Y.Text rather than description equality when descriptions match", () => {
        const docSnap = {
            formatId: "urs",
            projectTitle: "Duplicate Text URS",
            userNeeds: [
                { id: "URS-1", description: "The system shall log every event.", verificationMethod: "Test" },
                { id: "URS-2", description: "The system shall log every event.", verificationMethod: "Test" },
            ],
        } as unknown as AnalysisResult;

        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), docSnap as unknown as Record<string, unknown>, "urs");

        render(
            <SpreadsheetGridView
                analysis={docSnap}
                projectTitle="Duplicate Text URS"
                collabDoc={yDoc}
                canEdit={true}
            />,
        );

        const urs2Desc = screen.getByLabelText("URS-2 Description") as HTMLTextAreaElement;
        fireEvent.change(urs2Desc, { target: { value: "The system shall sign audit events." } });

        const synced = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "urs") as {
            userNeeds: Array<{ id: string; description: string }>;
        };
        expect(synced.userNeeds[0].description).toBe("The system shall log every event.");
        expect(synced.userNeeds[1].description).toBe("The system shall sign audit events.");
    });

    it("edits the unfiltered Yjs row when a table or traceability-matrix tab is filtered", () => {
        const docSnap = {
            formatId: "ds",
            projectTitle: "Filtered Table DS",
            designComponents: [],
            dataDictionary: [
                { entity: "Alpha", field: "id", dataType: "uuid", constraints: "PK", retentionPolicy: "5y" },
                { entity: "Beta", field: "value", dataType: "float", constraints: "not null", retentionPolicy: "10y" },
            ],
            securityControls: [],
            traceability: [
                { sourceReqId: "FRS-1", targetReqId: "DS-1", verificationId: "TC-1", coverageStatus: "Covered", notes: "first" },
                { sourceReqId: "FRS-2", targetReqId: "DS-2", verificationId: "TC-2", coverageStatus: "Pending", notes: "second" },
            ],
        } as unknown as AnalysisResult;

        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), docSnap as unknown as Record<string, unknown>, "ds");

        render(
            <SpreadsheetGridView
                analysis={docSnap}
                projectTitle="Filtered Table DS"
                collabDoc={yDoc}
                canEdit={true}
            />,
        );

        // Switch to Data Dictionary table tab and filter so only the second row ("Beta") is visible
        fireEvent.click(screen.getByRole("button", { name: "Data Model and Schema Dictionary" }));
        fireEvent.change(screen.getByLabelText("Filter spreadsheet rows"), { target: { value: "Beta" } });

        const betaFieldInput = screen.getByDisplayValue("value") as HTMLInputElement;
        fireEvent.change(betaFieldInput, { target: { value: "pressure_pa" } });

        const afterTableEdit = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "ds") as {
            dataDictionary: Array<{ entity: string; field: string }>;
            traceability: Array<{ sourceReqId: string; notes: string }>;
        };
        expect(afterTableEdit.dataDictionary[0].field).toBe("id");
        expect(afterTableEdit.dataDictionary[1].field).toBe("pressure_pa");

        // Switch to Traceability Matrix tab and filter so only the second row ("FRS-2") is visible
        fireEvent.click(screen.getByRole("button", { name: /Traceability/i }));
        fireEvent.change(screen.getByLabelText("Filter spreadsheet rows"), { target: { value: "FRS-2" } });

        const secondNotesInput = screen.getByDisplayValue("second") as HTMLInputElement;
        fireEvent.change(secondNotesInput, { target: { value: "verified-second" } });

        const afterMatrixEdit = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "ds") as {
            traceability: Array<{ sourceReqId: string; notes: string }>;
        };
        expect(afterMatrixEdit.traceability[0].notes).toBe("first");
        expect(afterMatrixEdit.traceability[1].notes).toBe("verified-second");
    });

    it("maps pasted TSV headers by column label to column id when pasting into a table", () => {
        const docSnap = {
            formatId: "iq",
            projectTitle: "Paste Test IQ",
            hardwareSoftwareInventory: [],
            testScripts: [],
            discrepancyLog: [],
        } as unknown as AnalysisResult;

        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), docSnap as unknown as Record<string, unknown>, "iq");

        render(
            <SpreadsheetGridView
                analysis={docSnap}
                projectTitle="Paste Test IQ"
                collabDoc={yDoc}
                canEdit={true}
            />,
        );

        fireEvent.click(screen.getByRole("button", { name: "Installation Verification Test Scripts" }));
        const grid = screen.getByTestId("spreadsheet-grid-view");
        fireEvent.paste(grid, {
            clipboardData: {
                getData: () => "Test ID\tDesign Spec Ref\tVerification Step\tExpected Result\tPass / Fail\nIQ-10\tDS-1\tMeasure supply\t24V DC\tPass",
            },
        });

        const synced = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "iq") as {
            testScripts: Array<Record<string, string>>;
        };
        expect(synced.testScripts).toHaveLength(1);
        expect(synced.testScripts[0]).toMatchObject({
            testId: "IQ-10",
            upstreamReqId: "DS-1",
            action: "Measure supply",
            expectedResult: "24V DC",
            passFail: "Pass",
        });
    });

    it("edits the right record when IDs repeat, need sanitising, or are missing", () => {
        const docSnap = {
            formatId: "urs",
            projectTitle: "Odd IDs",
            userNeeds: [
                { id: "URS-1", description: "First statement." },
                { id: "URS-1", description: "Second statement." },
                { id: "URS 7", description: "Spaced identifier." },
                { description: "No identifier at all." },
            ],
        } as unknown as AnalysisResult;
        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), docSnap as unknown as Record<string, unknown>, "urs");
        render(<SpreadsheetGridView analysis={docSnap} projectTitle="Odd IDs" collabDoc={yDoc} canEdit={true} />);

        const edit = (current: string, next: string) =>
            fireEvent.change(screen.getByDisplayValue(current), { target: { value: next } });
        edit("Second statement.", "Second edited.");
        edit("Spaced identifier.", "Spaced edited.");
        edit("No identifier at all.", "Unnamed edited.");

        const synced = yDocToResultJson(yDoc, docSnap as unknown as Record<string, unknown>, "urs") as {
            userNeeds: Array<{ description: string }>;
        };
        expect(synced.userNeeds.map((r) => r.description)).toEqual([
            "First statement.",
            "Second edited.",
            "Spaced edited.",
            "Unnamed edited.",
        ]);
    });
});
