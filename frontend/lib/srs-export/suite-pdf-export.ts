import type { AnalysisResult } from "@/types/analysis";
import type { SuiteDetail, SuiteDocumentRecord, SuiteSlotState } from "@/components/suites/types";
import { buildXlsxWorkbook } from "@/lib/contracts/xlsx";
import { resolveFormatSpec, type FormatSpec } from "@/lib/formats";
import { captureDiagrams } from "./capture";
import { sanitizeCommentLine, walkSection, type AnyData } from "./section-walker";
import {
    buildEditorialLatexPreamble,
    escapeLatex,
    formatLatexText,
    LatexRenderer,
    sanitizeHyperId,
    type DiagramBoxDimensions,
    type SuiteExportLineage,
} from "./latex-export";
import { compileLatexToPdfBlob, computePdfImageBounds, exportSrsToPdf, pngDimensionsFromDataUrl, type PdfAuthFetch } from "./pdf-export";

export interface SuitePdfExportOptions {
    token: string;
    authFetch?: PdfAuthFetch;
    generatedAt?: Date;
    organizationName?: string;
    confidentialityLabel?: string;
    authorName?: string;
    /** Optional pre-captured diagrams keyed by `${slotKey}:${diagramKey}` for test/node contexts. */
    imagesBySlot?: Record<string, Record<string, string>>;
}

function docStamp(doc: SuiteDocumentRecord): number {
    const c = doc.createdAt ? Date.parse(doc.createdAt) : Number.NaN;
    if (Number.isFinite(c)) return c;
    const u = doc.updatedAt ? Date.parse(doc.updatedAt) : Number.NaN;
    if (Number.isFinite(u)) return u;
    return 0;
}

export function selectLatestSlotDocs(suite: SuiteDetail): Array<{
    slot: SuiteSlotState;
    doc: SuiteDocumentRecord;
    spec: FormatSpec;
}> {
    const bySlot = new Map<string, SuiteDocumentRecord>();
    for (const doc of suite.documents || []) {
        const key = doc.suiteSlotKey || doc.id;
        const cur = bySlot.get(key);
        if (!cur || docStamp(doc) > docStamp(cur) || (docStamp(doc) === docStamp(cur) && (doc.version || 0) > (cur.version || 0))) {
            bySlot.set(key, doc);
        }
    }

    const ordered: Array<{ slot: SuiteSlotState; doc: SuiteDocumentRecord; spec: FormatSpec }> = [];
    for (const slot of suite.slots || []) {
        const doc = bySlot.get(slot.slotKey) || (suite.documents || []).find((d) => d.id === slot.analysisId);
        if (!doc?.resultJson) continue;
        const snapshot = (doc.resultJson as { formatSpecSnapshot?: FormatSpec })?.formatSpecSnapshot;
        const spec = resolveFormatSpec({
            formatId: (doc.resultJson as { formatId?: string })?.formatId || slot.formatId,
            formatSpecSnapshot: snapshot,
        });
        ordered.push({ slot, doc, spec });
    }
    return ordered;
}

/**
 * Build suite lineage context so an individual document PDF lists sibling suite documents
 * on its cover/control page and annotates each requirement with incoming/outgoing suite links.
 */
export function buildSuiteExportLineage(
    suite: SuiteDetail,
    slotKey?: string | null,
    docId?: string | null
): SuiteExportLineage {
    const targetSlot = (suite.slots || []).find(
        (s) => (slotKey && s.slotKey === slotKey) || (docId && s.analysisId === docId)
    );
    const connectedDocs = (suite.slots || []).map((s) => ({
        slotKey: s.slotKey,
        label: s.label,
        category: s.category,
        title: s.analysisTitle || s.label,
        version: s.version || 1,
        status: s.status,
    }));

    const relevantTraces = (suite.traces || [])
        .filter((t) => !docId || t.upstreamAnalysisId === docId || t.downstreamAnalysisId === docId)
        .map((t) => ({
            upstreamReqId: t.upstreamReqId || t.sourceReqId || "",
            downstreamReqId: t.downstreamReqId || t.targetReqId || "",
            relationType: t.relationType,
        }))
        .filter((t) => t.upstreamReqId && t.downstreamReqId);

    return {
        suiteName: suite.name,
        slotKey: targetSlot?.slotKey || slotKey || "doc",
        slotLabel: targetSlot?.label || (slotKey ? slotKey.toUpperCase() : "Specification"),
        connectedDocs,
        traces: relevantTraces,
    };
}

/**
 * Generate a single combined, hyperlinked LaTeX Master Dossier across all generated documents
 * in a suite. Every requirement emits a `\hypertarget` and every row in the Master RTM &
 * requirement cross-reference emits clickable `\hyperlink` navigation between documents.
 */
export function exportCombinedSuiteDossierTex(
    suite: SuiteDetail,
    options: Omit<SuitePdfExportOptions, "token"> = {}
): { tex: string; filename: string; assets: Record<string, string> } {
    const generatedAt = options.generatedAt || new Date();
    const safeSuiteTitle = (suite.name || "Specification Suite").trim();
    const slugTitle = safeSuiteTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "suite";
    const docDate = generatedAt.toISOString().slice(0, 10);
    const orderedDocs = selectLatestSlotDocs(suite);

    const assets: Record<string, string> = {};
    const lines: string[] = [];

    lines.push("% ==========================================================================");
    lines.push(`% MASTER INTERCONNECTED SPECIFICATION DOSSIER: ${sanitizeCommentLine(safeSuiteTitle)}`);
    lines.push(`% Included Specifications: ${orderedDocs.map((d) => sanitizeCommentLine(d.slot.label)).join(", ")}`);
    lines.push(`% Date: ${docDate}`);
    lines.push("% ==========================================================================");
    lines.push(
        ...buildEditorialLatexPreamble(
            safeSuiteTitle,
            `${orderedDocs.length} Linked Specifications`,
            "Interconnected Master Specification Dossier",
            options.confidentialityLabel
        )
    );
    lines.push("\\begin{document}");
    lines.push("");

    // Master Editorial Cover Page
    lines.push("% --- MASTER DOSSIER COVER PAGE ---");
    lines.push("\\hypersetup{pageanchor=false}");
    lines.push("\\begin{titlepage}");
    lines.push("    \\raggedright");
    lines.push("    \\vspace*{1.0cm}");
    lines.push(
        `    {\\footnotesize\\ttfamily\\color{specmuted}${escapeLatex(
            ["MASTER SUITE DOSSIER", suite.nodesJson?.blueprintSlug?.toUpperCase() || "CONNECTED SUITE", options.confidentialityLabel?.toUpperCase()]
                .filter(Boolean)
                .join("  /  ")
        )} \\par}`
    );
    lines.push("    \\vspace{0.5cm}");
    lines.push(`    {\\displayfont\\fontsize{30}{35}\\selectfont\\color{specink}${escapeLatex(safeSuiteTitle)} \\par}`);
    lines.push("    \\vspace{0.3cm}");
    lines.push("    {\\large\\color{specmuted}Combined Cross-Linked Specification Dossier \\& Traceability Matrix \\par}");
    lines.push("    \\vspace{0.7cm}");
    lines.push("    {\\color{specborder}\\rule{\\linewidth}{0.8pt}}");

    if (suite.description) {
        lines.push("    \\vspace{0.7cm}");
        lines.push("    {\\footnotesize\\ttfamily\\color{specmuted}SUITE SCOPE}\\par\\vspace{4pt}");
        lines.push(`    {\\normalsize ${formatLatexText(suite.description)}\\par}`);
    }

    lines.push("    \\vspace{0.8cm}");
    lines.push("    {\\footnotesize\\ttfamily\\color{specmuted}INCLUDED SPECIFICATIONS}\\par\\vspace{4pt}");
    lines.push("    \\begin{tabularx}{\\linewidth}{@{}p{0.14\\linewidth} p{0.16\\linewidth} X l l@{}}");
    lines.push("        \\toprule");
    lines.push("        \\textbf{Slot} & \\textbf{Category} & \\textbf{Specification} & \\textbf{Standard} & \\textbf{Version} \\\\");
    lines.push("        \\midrule");
    for (const item of orderedDocs) {
        lines.push(
            `        \\texttt{${escapeLatex(item.slot.slotKey.toUpperCase())}} & ${escapeLatex(item.slot.category)} & \\hyperlink{slot-${sanitizeHyperId(item.slot.slotKey)}}{${escapeLatex(item.doc.title || item.slot.label)}} & \\texttt{${escapeLatex(item.spec.id.toUpperCase())}} & v${item.doc.version || 1} \\\\`
        );
    }
    lines.push("        \\bottomrule");
    lines.push("    \\end{tabularx}");

    lines.push("    \\vfill");
    lines.push("    \\begin{tabularx}{\\linewidth}{@{}p{0.28\\linewidth} X@{}}");
    lines.push("        \\toprule");
    if (options.organizationName) {
        lines.push(`        \\textbf{Organization} & ${escapeLatex(options.organizationName)} \\\\`);
    }
    if (options.authorName) {
        lines.push(`        \\textbf{Prepared By} & ${escapeLatex(options.authorName)} \\\\`);
    }
    lines.push(`        \\textbf{Traceability Links} & ${(suite.traces || []).length} (${suite.suspectCount || 0} flagged for review) \\\\`);
    lines.push(`        \\textbf{Issue Date} & ${generatedAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} \\\\`);
    lines.push("        \\bottomrule");
    lines.push("    \\end{tabularx}");
    lines.push("\\end{titlepage}");
    lines.push("\\hypersetup{pageanchor=true}");
    lines.push("\\pagestyle{fancy}");
    lines.push("\\pagenumbering{arabic}");
    lines.push("");
    lines.push("\\tableofcontents");
    lines.push("\\clearpage");

    // Master Cross-Document Traceability Matrix with Hyperlink jumps
    const traces = suite.traces || [];
    const docById = new Map((suite.documents || []).map((d) => [d.id, d]));
    lines.push("\\section*{Master Cross-Document Traceability Matrix}");
    lines.push("\\addcontentsline{toc}{section}{Master Cross-Document Traceability Matrix}");
    if (traces.length === 0) {
        lines.push("\\textit{No cross-document trace links have been recorded yet.}\\par\\vspace{10pt}");
    } else {
        lines.push("Clickable source and target identifiers below jump directly to each specification requirement in this dossier.\\par\\vspace{6pt}");
        lines.push("\\begin{longtable}{@{} p{0.18\\linewidth} p{0.20\\linewidth} p{0.16\\linewidth} p{0.22\\linewidth} p{0.14\\linewidth} @{}}");
        lines.push("\\toprule");
        lines.push("\\textbf{Upstream Doc} & \\textbf{Upstream Req} & \\textbf{Relation} & \\textbf{Downstream Req} & \\textbf{Sync Status} \\\\");
        lines.push("\\midrule");
        lines.push("\\endhead");
        lines.push("\\bottomrule");
        lines.push("\\endfoot");
        for (const tr of traces) {
            const upReq = tr.upstreamReqId || tr.sourceReqId || "";
            const downReq = tr.downstreamReqId || tr.targetReqId || "";
            const upDoc = docById.get(tr.upstreamAnalysisId);
            const upLabel = upDoc?.suiteSlotKey?.toUpperCase() || upDoc?.documentCategory || "SRC";
            const statusText = tr.isSuspect ? "\\textbf{SUSPECT}" : "In sync";
            lines.push(
                `${escapeLatex(upLabel)} & \\hyperlink{${sanitizeHyperId(upReq)}}{\\texttt{${escapeLatex(upReq)}}} & \\texttt{${escapeLatex(tr.relationType)}} & \\hyperlink{${sanitizeHyperId(downReq)}}{\\texttt{${escapeLatex(downReq)}}} & ${statusText} \\\\`
            );
        }
        lines.push("\\end{longtable}");
    }

    // Individual specification chapters
    for (const [idx, item] of orderedDocs.entries()) {
        const { slot, doc, spec } = item;
        const resultData = (doc.resultJson || {}) as unknown as AnalysisResult;
        const anyData = resultData as unknown as AnyData;
        const slotImages = options.imagesBySlot?.[slot.slotKey] || {};

        const diagramFiles: Record<string, string> = {};
        const diagramDimensions: Record<string, DiagramBoxDimensions> = {};
        for (const [diagKey, dataUrl] of Object.entries(slotImages)) {
            if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/png;base64,")) {
                const safeDiag = diagKey.replace(/[^a-zA-Z0-9_-]/g, "_");
                const relPath = `diagrams/${slot.slotKey}_${safeDiag}.png`;
                assets[relPath] = dataUrl;
                diagramFiles[diagKey] = relPath;
                const intrinsic = pngDimensionsFromDataUrl(dataUrl);
                if (intrinsic) diagramDimensions[diagKey] = computePdfImageBounds(intrinsic.width, intrinsic.height);
            }
        }

        const lineage = buildSuiteExportLineage(suite, slot.slotKey, doc.id);
        const docTitle = (doc.title || slot.label || safeSuiteTitle).trim();
        const acronym = docTitle.split(/\s+/).map((w) => w[0]).join("").toUpperCase() || "SRA";
        const renderer = new LatexRenderer(acronym, diagramFiles, diagramDimensions, lineage, true, "");

        lines.push("\\clearpage");
        lines.push(`\\hypertarget{slot-${sanitizeHyperId(slot.slotKey)}}{}`);
        lines.push(`\\section*{Part ${idx + 1}: ${escapeLatex(slot.label)} (${escapeLatex(spec.name)})}`);
        lines.push(`\\addcontentsline{toc}{section}{Part ${idx + 1}: ${escapeLatex(slot.label)}}`);
        lines.push(
            `{\\footnotesize\\ttfamily\\color{specmuted}DOCUMENT SLOT: ${escapeLatex(slot.slotKey.toUpperCase())}  |  CATEGORY: ${escapeLatex(slot.category)}  |  VERSION: v${doc.version || 1}}\\par\\vspace{8pt}`
        );

        for (const section of spec.sections) {
            lines.push(...walkSection(section, anyData, renderer, spec));
        }
    }

    lines.push("\\end{document}");

    return {
        tex: lines.join("\n"),
        filename: `${slugTitle}-master-dossier.tex`,
        assets,
    };
}

/**
 * Compile and return the combined hyperlinked Master PDF Dossier for a suite.
 */
export async function exportCombinedSuiteDossierPdf(
    suite: SuiteDetail,
    options: SuitePdfExportOptions
): Promise<{ blob: Blob; filename: string; tex: string }> {
    const orderedDocs = selectLatestSlotDocs(suite);
    if (orderedDocs.length === 0) {
        throw new Error("Generate or attach at least one specification before exporting the dossier PDF.");
    }

    const imagesBySlot: Record<string, Record<string, string>> = { ...(options.imagesBySlot || {}) };
    if (typeof document !== "undefined") {
        for (const item of orderedDocs) {
            if (imagesBySlot[item.slot.slotKey]) continue;
            try {
                imagesBySlot[item.slot.slotKey] = await captureDiagrams(item.doc.resultJson as unknown as AnalysisResult);
            } catch {
                imagesBySlot[item.slot.slotKey] = {};
            }
        }
    }

    const { tex, filename: texName, assets } = exportCombinedSuiteDossierTex(suite, {
        ...options,
        imagesBySlot,
    });
    const pdfFilename = texName.replace(/\.tex$/i, ".pdf");
    const blob = await compileLatexToPdfBlob({
        tex,
        filename: pdfFilename,
        assets,
        token: options.token,
        authFetch: options.authFetch,
        errorLabel: `${suite.name} Master Dossier`,
    });

    return { blob, filename: pdfFilename, tex };
}

/**
 * Compile every suite document into an individual synchronized PDF (carrying Suite Control &
 * Cross-Doc Traceability), bundle them with `.tex` sources, `Cross_Doc_RTM.xlsx`, and
 * `suite-manifest.json` into a single downloadable ZIP archive.
 */
export async function exportSuiteAllPdfsZip(
    suite: SuiteDetail,
    options: SuitePdfExportOptions
): Promise<{ blob: Blob; filename: string; fileCount: number }> {
    const orderedDocs = selectLatestSlotDocs(suite);
    if (orderedDocs.length === 0) {
        throw new Error("Generate or attach at least one specification before exporting suite PDFs.");
    }

    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();

    const manifestDocs: Array<Record<string, unknown>> = [];
    for (const [idx, item] of orderedDocs.entries()) {
        const { slot, doc, spec } = item;
        const prefix = String(idx + 1).padStart(2, "0");
        const docTitle = doc.title || `${suite.name} ${slot.label}`;
        const suiteContext = buildSuiteExportLineage(suite, slot.slotKey, doc.id);

        const { blob: pdfBlob, filename: pdfName, tex } = await exportSrsToPdf(
            doc.resultJson as unknown as AnalysisResult,
            docTitle,
            spec.id,
            {
                token: options.token,
                authFetch: options.authFetch,
                generatedAt: options.generatedAt,
                images: options.imagesBySlot?.[slot.slotKey],
                suiteContext,
                organizationName: options.organizationName,
                confidentialityLabel: options.confidentialityLabel,
                version: doc.version || 1,
                authorName: options.authorName,
            }
        );

        const baseName = `${prefix}_${slot.slotKey.toUpperCase()}_${pdfName}`;
        zip.file(`pdfs/${baseName}`, pdfBlob);
        zip.file(`latex/${baseName.replace(/\.pdf$/i, ".tex")}`, tex);

        manifestDocs.push({
            slotKey: slot.slotKey,
            label: slot.label,
            category: slot.category,
            formatId: spec.id,
            analysisId: doc.id,
            title: docTitle,
            version: doc.version || 1,
            pdfFile: `pdfs/${baseName}`,
        });
    }

    // Cross-document RTM Excel workbook
    const rtmBytes = buildXlsxWorkbook([
        {
            name: "Cross-Doc RTM",
            columns: [
                { key: "sourceReqId", header: "Upstream Req ID" },
                { key: "relationType", header: "Relation" },
                { key: "targetReqId", header: "Downstream Req ID" },
                { key: "suspect", header: "Sync Status" },
                { key: "reason", header: "Notes" },
            ],
            rows: (suite.traces || []).map((t) => ({
                sourceReqId: t.upstreamReqId || t.sourceReqId || "",
                relationType: t.relationType,
                targetReqId: t.downstreamReqId || t.targetReqId || "",
                suspect: t.isSuspect ? "SUSPECT" : "IN_SYNC",
                reason: t.suspectReason || "",
            })),
        },
    ]);
    zip.file("Cross_Doc_RTM.xlsx", rtmBytes);

    zip.file(
        "suite-manifest.json",
        JSON.stringify(
            {
                suiteId: suite.id,
                name: suite.name,
                exportedAt: (options.generatedAt || new Date()).toISOString(),
                documents: manifestDocs,
                traces: suite.traces || [],
            },
            null,
            2
        )
    );

    const blob = await zip.generateAsync({ type: "blob" });
    const slugTitle = (suite.name || "suite").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "suite";
    return {
        blob,
        filename: `${slugTitle}-all-pdfs.zip`,
        fileCount: manifestDocs.length,
    };
}
