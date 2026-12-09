import type { AnalysisResult, Diagram } from '@/types/analysis';
import { normalizeDfdLevels, type DFDInput } from '@/lib/dfd-mermaid';
import { MERMAID_BASE_CONFIG, sanitizeMermaidCode, enqueueMermaidRender, resolveAnalysisModels } from './mermaid-config';

// Helper: Convert SVG string to PNG Blob (used by the bundle exporter)
const svgToPng = (svgStr: string): Promise<Blob | null> => {
    return new Promise((resolve) => {
        const parser = new DOMParser();
        const doc = parser.parseFromString(svgStr, "image/svg+xml");
        const svgElement = doc.documentElement;

        let width = 0;
        let height = 0;

        const viewBox = svgElement.getAttribute('viewBox');
        if (viewBox) {
            const parts = viewBox.split(/\s+/).map(parseFloat);
            if (parts.length === 4) {
                width = parts[2];
                height = parts[3];
            }
        }

        if (width && height) {
            svgElement.setAttribute('width', `${width}px`);
            svgElement.setAttribute('height', `${height}px`);
        } else {
            width = parseFloat(svgElement.getAttribute('width') || '0');
            height = parseFloat(svgElement.getAttribute('height') || '0');
        }

        const serializer = new XMLSerializer();
        const finalSvgStr = serializer.serializeToString(svgElement);

        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(finalSvgStr);

        img.onload = () => {
            const canvas = document.createElement('canvas');
            const scale = 1.5;
            const finalWidth = width || img.width || 800;
            const finalHeight = height || img.height || 600;

            canvas.width = finalWidth * scale;
            canvas.height = finalHeight * scale;

            const ctx = canvas.getContext('2d');
            if (!ctx) {
                resolve(null);
                return;
            }

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.scale(scale, scale);
            ctx.drawImage(img, 0, 0, finalWidth, finalHeight);

            canvas.toBlob((blob) => {
                resolve(blob);
            }, 'image/png', 1.0);
        };

        img.onerror = (e) => {
            console.error("SVG to PNG conversion failed", e);
            resolve(null);
        };
    });
};

// Helper to extract code from string or Diagram object
const getDiagramCode = (diagram: Diagram | string | null | undefined): string => typeof diagram === 'string' ? diagram : (diagram?.code || "");

// -----------------------------------------------------------------------------
// UNIFIED DIAGRAM CAPTURE (canonical analysisModels set → PNG data URLs)
// Consumed by the DOCX exporter (lib/srs-export) and the bundle exporter below.
// -----------------------------------------------------------------------------
export const renderMermaidDiagrams = async (data: AnalysisResult): Promise<Record<string, string>> => {
    const images: Record<string, string> = {};
    const resolvedModels = resolveAnalysisModels(data) as NonNullable<AnalysisResult['appendices']>['analysisModels'] | undefined;
    if (!resolvedModels) return images;

    let container: HTMLDivElement | null = null;
    try {
        const { createRoot } = await import('react-dom/client');
        const { toPng } = await import('html-to-image');
        const { MermaidRenderer } = await import('@/components/mermaid-renderer');
        const React = await import('react');

        // 1. Create Off-Screen Container (HIDDEN but in viewport)
        const host = document.createElement('div');
        container = host;
        host.style.position = 'fixed';
        host.style.left = '0';
        host.style.top = '0';
        host.style.zIndex = '-9999'; // Behind everything
        // CRITICAL: Massive container to simply never clip content even if it's huge
        host.style.width = '10000px';
        host.style.height = '10000px';
        host.style.backgroundColor = 'white';
        // CRITICAL: Opacity 1 ensures browser renders it cheaply but fully.
        host.style.opacity = '1';
        host.style.pointerEvents = 'none';
        document.body.appendChild(host);

        // Helper: Capture any component
        const captureComponent = async (element: React.ReactElement, key: string, width = 1200, height = 800, isFlexible = false) => {
            const wrapper = document.createElement('div');

            if (isFlexible) {
                // MERMAID FIX: Let the rendered SVG define its natural bounding box without
                // forcing a huge 1200x800 white margin around compact diagrams.
                wrapper.style.display = 'inline-block';
                wrapper.style.width = 'auto';
                wrapper.style.height = 'auto';
                wrapper.style.minWidth = '240px';
                wrapper.style.minHeight = '140px';
                wrapper.style.padding = '16px';
            } else {
                // REACT FLOW FIX: Strict viewport box so fitView centers the graph cleanly
                wrapper.style.display = 'flex';
                wrapper.style.flexDirection = 'column';
                wrapper.style.width = `${width}px`;
                wrapper.style.height = `${height}px`;
            }

            wrapper.style.backgroundColor = 'white';
            wrapper.className = "export-wrapper relative";

            host.appendChild(wrapper);
            const root = createRoot(wrapper);

            root.render(element);

            // Wait for render
            await new Promise(r => setTimeout(r, 2500));

            // BRUTE FORCE STYLES: Manually paint it black
            // This bypasses CSS isolation, Shadow DOM, and library limitations.
            const svgElements = wrapper.querySelectorAll('svg');
            let contentWidth = isFlexible ? 0 : width;
            let contentHeight = isFlexible ? 0 : height;

            svgElements.forEach(svg => {
                // 1. DIMENSION SYNC (Crucial for Mermaid clipping fix without excess whitespace)
                if (isFlexible && svg.getAttribute('viewBox')) {
                    const viewBox = svg.getAttribute('viewBox')!.split(' ').map(parseFloat);
                    if (viewBox.length === 4) {
                        const [, , vbWidth, vbHeight] = viewBox;
                        svg.setAttribute('width', `${vbWidth}px`);
                        svg.setAttribute('height', `${vbHeight}px`);
                        svg.style.width = `${vbWidth}px`;
                        svg.style.height = `${vbHeight}px`;
                        contentWidth = Math.max(contentWidth, vbWidth);
                        contentHeight = Math.max(contentHeight, vbHeight);
                    }
                }

                // Text: Solid Black
                svg.querySelectorAll('text').forEach(el => {
                    const htmlEl = el as unknown as HTMLElement;
                    htmlEl.style.fill = '#141311';
                    htmlEl.style.color = '#141311';
                    htmlEl.style.fontFamily = 'Instrument Sans, system-ui, sans-serif';
                });
                // Paths/Lines: Warm Charcoal Ink
                svg.querySelectorAll('path, line, polyline').forEach(el => {
                    const htmlEl = el as unknown as HTMLElement;
                    htmlEl.style.stroke = '#1f1e1b';
                    htmlEl.style.strokeWidth = '1.75px';
                    if (el.classList.contains('react-flow__edge-path')) {
                        htmlEl.style.fill = 'none';
                    }
                });
                // Nodes: Warm Paper Fill, Charcoal Border
                svg.querySelectorAll('rect, circle, polygon').forEach(el => {
                    const fill = el.getAttribute('fill');
                    if (fill !== 'none') {
                        const htmlEl = el as unknown as HTMLElement;
                        htmlEl.style.fill = '#faf9f5';
                        htmlEl.style.stroke = '#1f1e1b';
                        htmlEl.style.strokeWidth = '1.5px';
                    }
                });
                // Markers (Arrowheads)
                svg.querySelectorAll('marker path').forEach(el => {
                    const htmlEl = el as unknown as HTMLElement;
                    htmlEl.style.fill = '#1f1e1b';
                    htmlEl.style.stroke = 'none';
                });
            });

            // Specific DFD text overrides
            wrapper.querySelectorAll('.react-flow__node').forEach(node => {
                const textDivs = node.querySelectorAll('div');
                textDivs.forEach(t => {
                    t.style.color = '#000000';
                    t.style.fontWeight = 'bold';
                });
            });

            // GENERIC HTML TEXT OVERRIDE (For Mermaid htmlLabels)
            wrapper.querySelectorAll('div, span, p, label').forEach(el => {
                const htmlEl = el as unknown as HTMLElement;
                if (htmlEl.innerText && htmlEl.innerText.trim().length > 0) {
                    htmlEl.style.color = '#141311';
                    htmlEl.style.fontFamily = 'Instrument Sans, system-ui, sans-serif';
                }
            });

            try {
                const captureWidth = isFlexible ? Math.max(280, Math.min(2600, Math.ceil(contentWidth))) + 32 : width;
                const captureHeight = isFlexible ? Math.max(160, Math.min(3600, Math.ceil(contentHeight))) + 32 : height;

                if (isFlexible) {
                    wrapper.style.width = `${captureWidth}px`;
                    wrapper.style.height = `${captureHeight}px`;
                }

                const dataUrl = await toPng(wrapper, {
                    quality: 1.0,
                    backgroundColor: 'white',
                    width: captureWidth,
                    height: captureHeight,
                    pixelRatio: 2,
                    filter: (node) => !node.classList?.contains('react-flow__controls'),
                    skipFonts: true,
                    style: { transform: 'scale(1)', opacity: '1' }
                });
                if (dataUrl) images[key] = dataUrl;
            } catch (e) {
                console.error(`[Export] Failed to capture ${key}`, e);
            }

            root.unmount();
            if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
            await new Promise(r => setTimeout(r, 100));
        };

        const models = resolvedModels;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const getCode = (d: any) => typeof d === 'string' ? d : d?.code;

        // 1. Flowchart
        const flowCode = getCode(models.flowchartDiagram);
        if (flowCode) {
            await captureComponent(
                React.createElement(MermaidRenderer, { chart: flowCode, title: "Flowchart", isExport: true }),
                'flowchart',
                1200, 800, true
            );
        }

        // 2. Sequence Diagram
        const seqCode = getCode(models.sequenceDiagram);
        if (seqCode) {
            await captureComponent(
                React.createElement(MermaidRenderer, { chart: seqCode, title: "Sequence Diagram", isExport: true }),
                'sequence',
                1200, 800, true
            );
        }

        // 3. ERD
        const erdCode = getCode(models.entityRelationshipDiagram);
        if (erdCode) {
            await captureComponent(
                React.createElement(MermaidRenderer, { chart: erdCode, title: "Entity Relationship Diagram", isExport: true }),
                'entityRelationship',
                1200, 800, true
            );
        }

        // 4. DFD (Multi-Level Mermaid)
        if (models.dataFlowDiagram) {
            const dfdLevels = normalizeDfdLevels(models.dataFlowDiagram as DFDInput | string);
            for (const lvl of dfdLevels) {
                if (!lvl.mermaidCode) continue;
                await captureComponent(
                    React.createElement(MermaidRenderer, {
                        chart: lvl.mermaidCode,
                        title: lvl.title,
                        isExport: true,
                    }),
                    lvl.exportKey,
                    1200, 800, true
                );
            }
        }

    } catch (e) {
        console.error("Unified Image Export Failed", e);
    } finally {
        if (container && container.parentNode) {
            container.parentNode.removeChild(container);
        }
    }

    return images;
};

// -----------------------------------------------------------------------------
// BUNDLE EXPORT — compiled PDF (via LaTeX), editable Word SRS, Markdown,
// LaTeX, Typst, diagram assets & raw JSON, zipped.
// -----------------------------------------------------------------------------
export const downloadBundle = async (
    data: AnalysisResult,
    title: string,
    token?: string,
    authFetch?: (url: string, init?: RequestInit) => Promise<Response>
) => {
    const { default: JSZip } = await import('jszip');
    const { saveAs } = await import('file-saver');
    const zip = new JSZip();

    // 1. Multi-format specification documents.
    try {
        const { captureDiagrams } = await import('@/lib/srs-export/capture');
        const { generateSrsDocx } = await import('@/lib/srs-export/generator');
        const { exportSrsToMarkdown } = await import('@/lib/srs-export/markdown-export');
        const { exportSrsToLatex } = await import('@/lib/srs-export/latex-export');
        const { exportSrsToPdf, pngDimensionsFromDataUrl, computePdfImageBounds } = await import('@/lib/srs-export/pdf-export');
        const { exportSrsToTypst } = await import('@/lib/srs-export/typst-export');

        const { resolveFormatId } = await import('@/lib/formats');
        const resolvedFormat = resolveFormatId(data);

        // Word DOCX
        const images = await captureDiagrams(data);
        const docBlob = await generateSrsDocx(data, title, resolvedFormat, images);
        zip.file("SRS_Report.docx", docBlob);

        // Build LaTeX figure paths + balanced dimensions matching the PNG files added below
        const modelsForTex = resolveAnalysisModels(data) as NonNullable<AnalysisResult['appendices']>['analysisModels'] | undefined;
        const bundleAdditional = Array.isArray((modelsForTex as { additionalDiagrams?: Array<{ title?: string; type?: string }> } | undefined)?.additionalDiagrams)
            ? ((modelsForTex as { additionalDiagrams: Array<{ title?: string; type?: string }> }).additionalDiagrams)
            : [];
        const diagramFiles: Record<string, string> = {};
        const diagramDimensions: Record<string, { widthIn: number; heightIn: number }> = {};
        for (const [key, dataUrl] of Object.entries(images)) {
            let relPath = `diagrams/${key}.png`;
            if (key === "entityRelationship") relPath = "diagrams/entity_relationship.png";
            else if (key.startsWith("dataFlowLevel")) {
                const lvlNum = key.replace("dataFlowLevel", "");
                relPath = `diagrams/dfd_level_${lvlNum}.png`;
            } else if (key.startsWith("additional-")) {
                const idx = Number(key.replace("additional-", ""));
                const entry = bundleAdditional[idx];
                const slug = (entry?.title || entry?.type || `diagram-${idx}`).replace(/[^a-zA-Z0-9_-]+/g, "_").toLowerCase();
                relPath = `diagrams/additional/${idx}_${slug}.png`;
            }
            diagramFiles[key] = relPath;
            const dims = pngDimensionsFromDataUrl(dataUrl);
            if (dims) diagramDimensions[key] = computePdfImageBounds(dims.width, dims.height);
        }

        // Markdown (.md)
        const { text: mdText } = exportSrsToMarkdown(data, title, resolvedFormat);
        zip.file("SRS_Specification.md", mdText);

        // LaTeX (.tex) with bundled PNG figure includes
        const { tex: texSource } = exportSrsToLatex(data, title, resolvedFormat, new Date(), {
            diagramFiles,
            diagramDimensions,
        });
        zip.file("SRS_Specification.tex", texSource);

        // Compiled LaTeX PDF (when authenticated)
        if (token) {
            try {
                const { blob: pdfBlob } = await exportSrsToPdf(data, title, resolvedFormat, {
                    token,
                    authFetch,
                    images,
                });
                zip.file("SRS_Specification.pdf", pdfBlob);
            } catch (pdfErr) {
                console.warn("PDF compilation skipped in bundle export", pdfErr);
            }
        }

        // Typst (.typ)
        const { typ: typSource } = exportSrsToTypst(data, title, resolvedFormat);
        zip.file("SRS_Specification.typ", typSource);
    } catch (e) {
        console.error("Failed to add specification documents to bundle", e);
    }

    // 2. Diagram source + rendered assets.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let mermaid: any = null;
    try {
        const mermaidModule = await import('mermaid');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        mermaid = (mermaidModule as any).default;
    } catch (e) {
        console.warn("Mermaid failed to load", e);
    }

    const renderDiagram = async (code: string, id: string) => {
        const cleanCode = sanitizeMermaidCode(code);
        if (!cleanCode || !mermaid) return null;
        return enqueueMermaidRender(async () => {
            mermaid.initialize({ ...MERMAID_BASE_CONFIG, theme: 'base' });
            const element = document.createElement('div');
            document.body.appendChild(element);
            try {
                if (typeof mermaid.parse === 'function') {
                    await mermaid.parse(cleanCode);
                }
                const uniqueId = `${id}-${Math.random().toString(36).slice(2, 11)}`;
                const { svg } = await mermaid.render(uniqueId, cleanCode, element);
                return svg;
            } catch (e) {
                console.error(`Failed to render diagram ${id}`, e);
                return null;
            } finally {
                if (element.parentNode) {
                    element.parentNode.removeChild(element);
                }
            }
        });
    };

    const addMermaidBundleEntry = async (folderPath: string, code: string, renderId: string) => {
        const trimmed = code.trim();
        if (!trimmed) return;
        zip.file(`${folderPath}.mmd`, trimmed);
        const svg = await renderDiagram(trimmed, renderId);
        if (svg) {
            zip.file(`${folderPath}.svg`, svg);
            const png = await svgToPng(svg);
            if (png) zip.file(`${folderPath}.png`, png);
        }
    };

    const models = resolveAnalysisModels(data) as NonNullable<AnalysisResult['appendices']>['analysisModels'] | undefined;
    if (models?.flowchartDiagram) {
        await addMermaidBundleEntry("diagrams/flowchart", getDiagramCode(models.flowchartDiagram), 'flowchart');
    }
    if (models?.sequenceDiagram) {
        await addMermaidBundleEntry("diagrams/sequence", getDiagramCode(models.sequenceDiagram), 'sequence');
    }
    if (models?.entityRelationshipDiagram) {
        await addMermaidBundleEntry("diagrams/entity_relationship", getDiagramCode(models.entityRelationshipDiagram), 'erd');
    }
    if (models?.dataFlowDiagram) {
        const dfdLevels = normalizeDfdLevels(models.dataFlowDiagram as DFDInput | string);
        for (const lvl of dfdLevels) {
            if (lvl.mermaidCode) {
                await addMermaidBundleEntry(`diagrams/dfd_level_${lvl.level}`, lvl.mermaidCode, `dfd-level-${lvl.level}`);
            }
        }
    }

    // 3. AI-selected dynamic diagrams — ship source + SVG + PNG cleanly.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const additional = (models as any)?.additionalDiagrams as Array<{ title?: string; type?: string; code?: string }> | undefined;
    if (Array.isArray(additional)) {
        for (const [i, d] of additional.entries()) {
            if (d?.code && typeof d.code === 'string' && d.code.trim()) {
                const slug = (d.title || d.type || `diagram-${i}`).replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase();
                await addMermaidBundleEntry(`diagrams/additional/${i}_${slug}`, d.code, `additional-${i}`);
            }
        }
    }

    // 4. Raw JSON.
    zip.file("analysis.json", JSON.stringify(data, null, 2));

    const content = await zip.generateAsync({ type: "blob" });
    saveAs(content, `${title.replace(/\s+/g, '_')}_Bundle.zip`);
};
