import { describe, it, expect } from '@jest/globals';
import { GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ingestBriefArtifact } from '../../src/services/ingestService.js';

/**
 * On Vercel the file tracer bundles only what is imported by a literal path. pdfjs resolves
 * its worker from a computed one, so the file was missing and every PDF upload failed with
 * "Setting up fake worker failed". Pointing workerSrc at nothing reproduces that here.
 */
const line = (text) => `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;

const buildPdf = (stream) => {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
        const at = pdf.length;
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return at;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(pdf, 'latin1');
};

const ingest = async (stream) => JSON.stringify(await ingestBriefArtifact({
    userId: 'u1',
    filename: 'brief.pdf',
    mimeType: 'application/pdf',
    base64Data: buildPdf(stream).toString('base64'),
    client: { analysisSourceArtifact: { create: async ({ data }) => ({ id: 'a1', ...data }) } }
}));

describe('PDF ingest', () => {
    it('extracts text without resolving the worker from a file path', async () => {
        GlobalWorkerOptions.workerSrc = '/nonexistent/pdf.worker.mjs';

        expect(await ingest(line('Buffer readings for 24 hours'))).toContain('Buffer readings for 24 hours');
    });

    // Browsers and typesetters emit one word as several runs (ligatures, font changes).
    it('does not split a word that is drawn in separate runs', async () => {
        // "when of" + "fl" in another font + "ine", each placed where the last one ended.
        const stream = 'BT /F1 12 Tf 1 0 0 1 72 720 Tm (when of) Tj '
            + '/F2 12 Tf 1 0 0 1 114.696 720 Tm (fl) Tj '
            + '/F1 12 Tf 1 0 0 1 121.356 720 Tm (ine) Tj ET';

        expect(await ingest(stream)).toContain('when offline');
    });

    it('keeps words on separate lines apart', async () => {
        const stream = 'BT /F1 12 Tf 72 720 Td (first) Tj 0 -16 Td (second) Tj ET';

        expect(await ingest(stream)).toContain('first second');
    });
});
