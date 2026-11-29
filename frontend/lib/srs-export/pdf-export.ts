import type { AnalysisResult } from "@/types/analysis";
import { getFormatSpec, resolveFormatId } from "@/lib/formats";
import { captureDiagrams } from "./capture";
import { exportSrsToLatex } from "./latex-export";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "";

export type PdfAuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ExportPdfOptions {
    token: string;
    authFetch?: PdfAuthFetch;
    /** Pre-captured diagram data URLs; when omitted in a browser, diagrams are captured automatically. */
    images?: Record<string, string>;
    generatedAt?: Date;
}

/**
 * Render an SRS analysis into LaTeX for the requested format (IEEE 830, ISO 29148,
 * Volere, or Agile PRD) — embedding any captured diagram PNGs — and compile that
 * LaTeX into a downloadable PDF via the backend Tectonic compiler.
 */
export async function exportSrsToPdf(
    data: AnalysisResult,
    title: string,
    formatId: string | undefined,
    options: ExportPdfOptions,
): Promise<{ blob: Blob; filename: string; tex: string }> {
    const { token, authFetch, generatedAt = new Date() } = options;
    if (!token) {
        throw new Error("Authentication required to compile LaTeX to PDF");
    }

    const resolvedId = formatId || resolveFormatId(data);
    const spec = getFormatSpec(resolvedId);

    let captured = options.images;
    if (!captured && typeof document !== "undefined") {
        try {
            captured = await captureDiagrams(data);
        } catch {
            captured = {};
        }
    }

    const assets: Record<string, string> = {};
    const diagramFiles: Record<string, string> = {};
    if (captured) {
        for (const [key, dataUrl] of Object.entries(captured)) {
            if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,")) {
                const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "_");
                const relPath = `diagrams/${safeKey}.png`;
                assets[relPath] = dataUrl;
                diagramFiles[key] = relPath;
            }
        }
    }

    const { tex, filename: texFilename } = exportSrsToLatex(
        data,
        title,
        resolvedId,
        generatedAt,
        { diagramFiles }
    );
    const pdfFilename = texFilename.replace(/\.tex$/i, ".pdf");

    const fetcher = authFetch || fetch;
    const res = await fetcher(`${BACKEND_URL}/analyze/export-pdf`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
            tex,
            filename: pdfFilename,
            ...(Object.keys(assets).length > 0 ? { assets } : {}),
        }),
    });

    if (!res.ok) {
        let message = `PDF compilation failed (HTTP ${res.status})`;
        try {
            const errJson = await res.json();
            if (errJson?.message) message = errJson.message;
        } catch {
            // Non-JSON error body; keep status message.
        }
        throw new Error(`${spec.name}: ${message}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const blob = new Blob([arrayBuffer], { type: "application/pdf" });
    return { blob, filename: pdfFilename, tex };
}
