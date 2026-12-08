import { describe, expect, it } from "vitest";
import { exportSrsToMarkdown } from "./markdown-export";
import { exportSrsToLatex } from "./latex-export";
import { exportSrsToTypst } from "./typst-export";
import type { AnalysisResult } from "@/types/analysis";

const doc = {
    formatId: "agile-prd",
    projectTitle: "Cold Chain",
    userStories: [{ role: "As a clinician", action: "I want to receive alerts", benefit: "so that I can act." }],
} as unknown as AnalysisResult;

const DOUBLED = /As a\W*As a|I want\W*I want|so that\W*so that/;

describe("user story wording in exports", () => {
    it.each([
        ["markdown", () => exportSrsToMarkdown(doc, "Cold Chain", "agile-prd").text],
        ["latex", () => exportSrsToLatex(doc, "Cold Chain", "agile-prd").tex],
        ["typst", () => exportSrsToTypst(doc, "Cold Chain", "agile-prd").typ],
    ])("%s says each lead-in once", (_name, render) => {
        const out = render();
        expect(out).toContain("to receive alerts");
        expect(out).not.toMatch(DOUBLED);
    });
});
