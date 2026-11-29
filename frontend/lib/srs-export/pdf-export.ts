import type { AnalysisResult } from "@/types/analysis";
import { getFormatSpec, resolveFormatId } from "@/lib/formats";
import { extractErrorMessage } from "../api-response";
import { captureDiagrams } from "./capture";
import { exportSrsToLatex, type DiagramBoxDimensions } from "./latex-export";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "";

export type PdfAuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface ExportPdfOptions {
    token: string;
    authFetch?: PdfAuthFetch;
    /** Pre-captured diagram data URLs; when omitted in a browser, diagrams are captured automatically. */
    images?: Record<string, string>;
    generatedAt?: Date;
}

/** Read intrinsic pixel width/height from a PNG data URL's IHDR header. */
export function pngDimensionsFromDataUrl(dataUrl: string): { width: number; height: number } | null {
    try {
        const b64 = dataUrl.split(",")[1];
        if (!b64) return null;
        const bin = atob(b64.slice(0, 64));
        if (bin.length < 24 || bin.charCodeAt(0) !== 0x89 || bin.charCodeAt(1) !== 0x50) return null;
        const readU32 = (o: number) =>
            ((bin.charCodeAt(o) << 24) | (bin.charCodeAt(o + 1) << 16) | (bin.charCodeAt(o + 2) << 8) | bin.charCodeAt(o + 3)) >>> 0;
        const width = readU32(16);
        const height = readU32(20);
        return width > 0 && height > 0 ? { width, height } : null;
    } catch {
        return null;
    }
}

/**
 * Compute balanced LaTeX figure dimensions (in inches) for an A4 1-inch-margin page
 * (~6.27in x 9.69in content area) so diagrams are neither stretched blurry edge-to-edge
 * nor shrunk too small to read.
 */
export function computePdfImageBounds(widthPx: number, heightPx: number): DiagramBoxDimensions {
    const MIN_W_IN = 3.1;
    const MAX_W_IN = 5.9;
    const MIN_H_IN = 1.6;
    const MAX_H_IN = 4.4;
    const TARGET_DPI = 192; // Matches 2x capture density

    const aspect = heightPx / widthPx;
    let w = Math.max(MIN_W_IN, Math.min(MAX_W_IN, widthPx / TARGET_DPI));
    let h = w * aspect;

    if (h < MIN_H_IN && w < MAX_W_IN) {
        w = Math.min(MAX_W_IN, MIN_H_IN / aspect);
        h = w * aspect;
    }
    if (h > MAX_H_IN) {
        h = MAX_H_IN;
        w = h / aspect;
    }

    return {
        widthIn: Number(Math.max(1.2, Math.min(MAX_W_IN, w)).toFixed(2)),
        heightIn: Number(Math.max(0.8, Math.min(MAX_H_IN, h)).toFixed(2)),
    };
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
    const diagramDimensions: Record<string, DiagramBoxDimensions> = {};
    if (captured) {
        for (const [key, dataUrl] of Object.entries(captured)) {
            if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,")) {
                const safeKey = key.replace(/[^a-zA-Z0-9_-]/g, "_");
                const relPath = `diagrams/${safeKey}.png`;
                assets[relPath] = dataUrl;
                diagramFiles[key] = relPath;
                const intrinsic = pngDimensionsFromDataUrl(dataUrl);
                if (intrinsic) {
                    diagramDimensions[key] = computePdfImageBounds(intrinsic.width, intrinsic.height);
                }
            }
        }
    }

    const { tex, filename: texFilename } = exportSrsToLatex(
        data,
        title,
        resolvedId,
        generatedAt,
        { diagramFiles, diagramDimensions }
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
            message = extractErrorMessage(errJson, message);
        } catch {
            // Non-JSON error body; keep status message.
        }
        throw new Error(`${spec.name}: ${message}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const blob = new Blob([arrayBuffer], { type: "application/pdf" });
    return { blob, filename: pdfFilename, tex };
}
