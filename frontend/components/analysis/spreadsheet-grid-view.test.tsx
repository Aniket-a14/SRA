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
});
