/**
 * Live check of the Gemini embedding driver against Google. Needs a real key, so it is not part of
 * the test suite:  GEMINI_API_KEY=... node scripts/check-gemini-embeddings.js
 * Prints one line per model (width, unit length, similarity to a query). Never prints the key.
 * Added after the mocked tests passed while gemini-embedding-001 answered 3072 wide.
 */
import { callGeminiEmbeddingDriver } from '../src/services/knowledge/embeddings/drivers.js';

const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
if (!apiKey) {
    console.error('Set GEMINI_API_KEY first.');
    process.exit(2);
}
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const docs = [
    'The system shall allow a patient to book an appointment with a doctor.',
    'The system shall send an SMS reminder 24 hours before an appointment.',
    'The database shall encrypt personal health records at rest.'
];

let failed = false;
for (const model of ['gemini-embedding-001', 'gemini-embedding-2']) {
    try {
        const vectors = await callGeminiEmbeddingDriver({ texts: docs, apiKey, model, taskType: 'RETRIEVAL_DOCUMENT' });
        const [query] = await callGeminiEmbeddingDriver({ texts: ['reminder before visit'], apiKey, model, taskType: 'RETRIEVAL_QUERY' });
        const sims = vectors.map((v) => dot(v, query));
        const best = sims.indexOf(Math.max(...sims));
        const ok = vectors[0].length === 768 && Math.abs(Math.sqrt(dot(vectors[0], vectors[0])) - 1) < 1e-3 && best === 1;
        if (!ok) failed = true;
        console.log(`${ok ? 'ok  ' : 'FAIL'} ${model}: width ${vectors[0].length}, closest doc #${best + 1} (expected #2), sims ${sims.map((s) => s.toFixed(3)).join(' ')}`);
    } catch (error) {
        failed = true;
        console.log(`FAIL ${model}: ${String(error.message).slice(0, 160)}`);
    }
}
process.exit(failed ? 1 : 0);
