import { describe, it, expect } from '@jest/globals';
import { GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { ingestBriefArtifact } from '../../src/services/ingestService.js';

/**
 * On Vercel the file tracer bundles only what is imported by a literal path. pdfjs resolves
 * its worker from a computed one, so the file was missing and every PDF upload failed with
 * "Setting up fake worker failed". Pointing workerSrc at nothing reproduces that here.
 */
const buildPdf = (text) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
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

describe('PDF ingest', () => {
    it('extracts text without resolving the worker from a file path', async () => {
        GlobalWorkerOptions.workerSrc = '/nonexistent/pdf.worker.mjs';
        const client = { analysisArtifact: { create: async ({ data }) => ({ id: 'a1', ...data }) } };

        const artifact = await ingestBriefArtifact({
            userId: 'u1',
            filename: 'brief.pdf',
            mimeType: 'application/pdf',
            base64Data: buildPdf('Buffer readings for 24 hours').toString('base64'),
            client
        });

        expect(JSON.stringify(artifact)).toContain('Buffer readings for 24 hours');
    });
});
