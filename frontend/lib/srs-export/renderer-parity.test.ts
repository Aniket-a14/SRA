import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { exportSrsToMarkdown } from "./markdown-export";
import { exportSrsToLatex } from "./latex-export";
import { exportSrsToTypst } from "./typst-export";
import { ieee830Fixture, iso29148Fixture, volereFixture, agilePrdFixture } from "./__fixtures__/comprehensive-fixture";

const GOLDEN_DIR = path.join(__dirname, "__fixtures__", "golden");
const readOrUpdateGolden = (name: string, actual: string) => {
    const file = path.join(GOLDEN_DIR, name);
    if (process.env.UPDATE_GOLDEN === "1") {
        writeFileSync(file, actual, "utf-8");
        return actual;
    }
    return readFileSync(file, "utf-8");
};

const GOLDEN_GENERATED_AT = new Date("2026-09-14T00:00:00Z");

const cases = [
    { id: "ieee830", data: ieee830Fixture },
    { id: "iso29148", data: iso29148Fixture },
    { id: "volere", data: volereFixture },
    { id: "agile-prd", data: agilePrdFixture },
];

describe("export renderer parity with editorial golden output", () => {
    it.each(cases)("markdown: $id matches golden output byte-for-byte", ({ id, data }) => {
        const { text } = exportSrsToMarkdown(data, "Golden Title", id, GOLDEN_GENERATED_AT);
        expect(text).toBe(readOrUpdateGolden(`${id}.md`, text));
    });

    it.each(cases)("latex: $id matches golden output byte-for-byte", ({ id, data }) => {
        const { tex } = exportSrsToLatex(data, "Golden Title", id, GOLDEN_GENERATED_AT);
        expect(tex).toBe(readOrUpdateGolden(`${id}.tex`, tex));
    });

    it.each(cases)("typst: $id matches golden output byte-for-byte", ({ id, data }) => {
        const { typ } = exportSrsToTypst(data, "Golden Title", id, GOLDEN_GENERATED_AT);
        expect(typ).toBe(readOrUpdateGolden(`${id}.typ`, typ));
    });
});
