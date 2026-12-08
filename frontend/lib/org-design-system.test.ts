/**
 * Organization mode must look like the rest of SRA. It first shipped with a theme of its own
 * (a separate stylesheet, blue accents, boxed cards) and read as a different product. This
 * scans the organization sources so that cannot come back unnoticed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const ORG_DIRS = ["app/(org)", "components/org"];

/** Green and amber carry status in the rest of the app. Every other hue is off-brand here. */
const FORBIDDEN: Array<[string, RegExp]> = [
    ["a private theme variable", /--org-[a-z]/],
    ["a private theme class", /\borg-(card|badge|tabular|theme)\b/],
    [
        "an off-brand Tailwind color",
        /\b(bg|text|border|ring|from|via|to|accent|fill|stroke|divide|outline)-(blue|sky|indigo|violet|purple|fuchsia|pink|rose|red|orange|yellow|lime|emerald|teal|cyan|slate|gray|zinc|neutral|stone)-\d{2,3}\b/,
    ],
    ["pure white or black instead of a token", /\b(bg|text|border)-(white|black)\b/],
    ["a hardcoded color", /#[0-9a-fA-F]{6}\b|\b(rgb|hsl|oklch)a?\(/],
];

function sources(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) return sources(full);
        return /\.(tsx|ts|css)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
    });
}

const violations = (text: string) => FORBIDDEN.filter(([, pattern]) => pattern.test(text)).map(([reason]) => reason);

describe("organization pages use the app's design system", () => {
    const files = ORG_DIRS.flatMap((dir) => sources(path.join(ROOT, dir)));

    it("finds the organization sources", () => {
        expect(files.length).toBeGreaterThan(15);
    });

    it("has no stylesheet of its own", () => {
        expect(files.filter((file) => file.endsWith(".css"))).toEqual([]);
    });

    it("uses only the shared tokens", () => {
        const offending = files.flatMap((file) =>
            readFileSync(file, "utf8")
                .split("\n")
                .flatMap((line, index) =>
                    violations(line).map((reason) => `${path.relative(ROOT, file)}:${index + 1} ${reason}`)
                )
        );
        expect(offending).toEqual([]);
    });

    it("rejects the markup that was shipped before", () => {
        expect(violations('<div className="org-card p-6">')).not.toEqual([]);
        expect(violations('className="bg-[var(--org-accent)] text-white"')).not.toEqual([]);
        expect(violations('className="border-red-300 bg-red-50"')).not.toEqual([]);
        expect(violations("--org-ink: #0f172a;")).not.toEqual([]);
        expect(violations('className="border-border bg-card/40 text-amber-600"')).toEqual([]);
    });
});
