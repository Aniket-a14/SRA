"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, FileSpreadsheet, Loader2, Sparkles, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { useAuthFetch } from "@/lib/hooks";
import { apiUrl, readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import type { DocumentTemplateRecord } from "@/types/organization";

interface ImportSrsPanelProps {
    projectId?: string | null;
    teamId?: string | null;
    organizationId?: string | null;
    onImported: (analysisId: string) => void;
    compact?: boolean;
}

interface PreviewResult {
    preview: boolean;
    spec: { id: string; name: string; sections: Array<{ id: string; title: string; kind: string }> };
    inferredCustomTemplate?: boolean;
    idPreservationReport: {
        sourceCount: number;
        preservedCount: number;
        preservedIds: string[];
        missingIds: string[];
        preservedRatio: number;
    };
    warnings?: string[];
}

function fileToBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const raw = String(reader.result || "");
            const idx = raw.indexOf(",");
            resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
        };
        reader.onerror = () => reject(new Error("Could not read file"));
        reader.readAsDataURL(file);
    });
}

export function ImportSrsPanel({
    projectId = null,
    teamId = null,
    organizationId = null,
    onImported,
}: ImportSrsPanelProps) {
    const authFetch = useAuthFetch();
    const [file, setFile] = useState<File | null>(null);
    const [pastedText, setPastedText] = useState("");
    const [title, setTitle] = useState("");
    const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
    const [selectedTemplate, setSelectedTemplate] = useState<string>("");
    const [inferCustom, setInferCustom] = useState(false);
    const [preview, setPreview] = useState<PreviewResult | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const q = organizationId
                    ? `?organizationId=${encodeURIComponent(organizationId)}&includeSystem=true`
                    : (teamId ? `?teamId=${encodeURIComponent(teamId)}&includeSystem=true` : "?includeSystem=true");
                const res = await authFetch(TEMPLATE_ENDPOINTS.list(q));
                const data = await readApiJson<{ templates: DocumentTemplateRecord[] }>(res);
                if (!cancelled && Array.isArray(data.templates)) {
                    setTemplates(data.templates);
                }
            } catch {
                // Non-fatal fallback to core formats
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organizationId, teamId, authFetch]);

    const runImport = async (dryRun: boolean) => {
        if (!file && !pastedText.trim()) {
            toast.error("Select an existing specification file (.xlsx, .csv, .docx, .pdf, .md, .reqif) or paste text.");
            return;
        }
        setBusy(true);
        try {
            const payload: Record<string, unknown> = {
                filename: file?.name || "pasted_specification.md",
                mimeType: file?.type || null,
                ...(file ? { base64Data: await fileToBase64(file) } : { textData: pastedText.trim() }),
                ...(projectId ? { projectId } : {}),
                ...(teamId ? { teamId } : {}),
                ...(organizationId ? { organizationId } : {}),
                ...(title.trim() ? { title: title.trim() } : {}),
                inferCustomTemplate: inferCustom,
                dryRun,
            };

            if (!inferCustom && selectedTemplate) {
                const picked = templates.find((t) => t.id === selectedTemplate);
                if (picked && !picked.isSystem) {
                    payload.templateId = picked.id;
                } else {
                    payload.formatId = selectedTemplate;
                }
            }

            const res = await authFetch(apiUrl("/api/v1/analyze/import"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const data = await readApiJson<PreviewResult & { analysis?: { id: string } }>(res);
            if (dryRun) {
                setPreview(data);
                toast.success("Preview ready — inspect extracted sections & preserved requirement IDs");
            } else if (data.analysis?.id) {
                toast.success("Specification imported successfully");
                onImported(data.analysis.id);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Import failed");
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1">
                    <span className="text-xs font-medium">Document Title (optional)</span>
                    <input
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="Auto-detected from filename / Document Control"
                        className="w-full px-3 py-2 text-xs rounded border border-foreground/15 bg-background"
                    />
                </label>

                <div className="space-y-1">
                    <span className="text-xs font-medium">Target Schema / Company Template</span>
                    <select
                        aria-label="Target Schema / Company Template"
                        disabled={inferCustom}
                        value={selectedTemplate}
                        onChange={(e) => setSelectedTemplate(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded border border-foreground/15 bg-background disabled:opacity-50"
                    >
                        <option value="">Auto-detect from file</option>
                        {templates.length > 0 ? (
                            templates.map((t) => (
                                <option key={t.id} value={t.id}>
                                    {t.name} ({t.isSystem ? t.category : `${t.scope} · v${t.version}`})
                                </option>
                            ))
                        ) : (
                            <>
                                <option value="ieee830">IEEE 830 SRS</option>
                                <option value="iso29148">ISO/IEC/IEEE 29148</option>
                                <option value="volere">Volere Shell</option>
                                <option value="agile-prd">Agile PRD</option>
                                <option value="urs">GxP URS</option>
                                <option value="frs">Functional Spec (FRS)</option>
                                <option value="ds">Design Spec (DS)</option>
                                <option value="iq">IQ Protocol</option>
                                <option value="oq">OQ Protocol</option>
                                <option value="pq">PQ Protocol</option>
                            </>
                        )}
                    </select>
                </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                    type="checkbox"
                    checked={inferCustom}
                    onChange={(e) => {
                        setInferCustom(e.target.checked);
                        setPreview(null);
                    }}
                />
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>
                    Infer custom schema directly from uploaded Excel tabs, CSV columns, or headings
                </span>
            </label>

            <div className="rounded-lg border border-dashed border-foreground/25 p-5 text-center space-y-2 bg-muted/10">
                <FileSpreadsheet className="w-7 h-7 mx-auto text-muted-foreground" />
                <div className="text-xs font-medium">
                    Upload `.xlsx`, `.csv`, `.tsv`, `.docx`, `.pdf`, `.md`, `.tex`, `.typ`, `.reqif`, `.json`, or `.yaml`
                </div>
                <input
                    type="file"
                    aria-label="Upload existing SRS file"
                    accept=".xlsx,.csv,.tsv,.docx,.pdf,.md,.txt,.tex,.typ,.reqif,.json,.yaml,.yml"
                    onChange={(e) => {
                        setFile(e.target.files?.[0] || null);
                        setPreview(null);
                    }}
                    className="mx-auto block text-xs text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded file:border file:border-foreground/15 file:text-xs file:font-medium"
                />
                {file && (
                    <div className="text-[11px] font-mono text-primary">
                        Selected: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
                    </div>
                )}
            </div>

            {!file && (
                <textarea
                    value={pastedText}
                    onChange={(e) => {
                        setPastedText(e.target.value);
                        setPreview(null);
                    }}
                    rows={4}
                    placeholder="...or paste Markdown / CSV / ReqIF content directly here to hydrate and preserve existing requirement IDs (e.g. URS-1, FR-2)..."
                    className="w-full px-3 py-2 text-xs font-mono rounded border border-foreground/15 bg-background"
                />
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => runImport(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-medium border border-foreground/20 hover:bg-muted/40 disabled:opacity-50"
                >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                    Preview Mapping &amp; ID Check
                </button>
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => runImport(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-foreground text-background hover:opacity-90 disabled:opacity-50"
                >
                    <UploadCloud className="w-3.5 h-3.5" />
                    Import &amp; Open Document
                </button>
            </div>

            {preview && (
                <div className="rounded-lg border border-foreground/15 bg-muted/20 p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                        <span className="font-semibold flex items-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                            Preview: {preview.spec.name} ({preview.spec.sections.length} sections)
                        </span>
                        <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-background border border-foreground/15">
                            IDs Preserved: {preview.idPreservationReport.preservedCount}/{preview.idPreservationReport.sourceCount}
                        </span>
                    </div>
                    {preview.idPreservationReport.missingIds.length > 0 && (
                        <div className="text-[11px] text-amber-600 font-mono">
                            Unmapped source IDs: {preview.idPreservationReport.missingIds.join(", ")}
                        </div>
                    )}
                    {Array.isArray(preview.warnings) && preview.warnings.length > 0 && (
                        <div className="text-[11px] text-amber-600">
                            {preview.warnings.join(" ")}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
