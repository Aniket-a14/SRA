import { describe, it, expect } from '@jest/globals';
import { fuseByRelevance, rerankWithModelOrFallback } from '../../src/services/knowledge/rerankService.js';
import { EvalService } from '../../src/services/knowledge/evalService.js';

/**
 * Deterministic RAG Retrieval Benchmark Suite.
 * Evaluates hybrid ranking quality across technical identifiers, semantic paraphrases,
 * ranking-reversal resistance against noisy high-quality priors, and chunk-grounded EvalService behavior.
 */

const computeDcg = (rankedIds, relevantSet, k = 5) =>
    rankedIds.slice(0, k).reduce((sum, id, idx) => (
        relevantSet.has(id) ? sum + 1 / Math.log2(idx + 2) : sum
    ), 0);

const computeNdcg = (rankedIds, relevantSet, k = 5) => {
    const dcg = computeDcg(rankedIds, relevantSet, k);
    const idealCount = Math.min(k, relevantSet.size);
    const idcg = Array.from({ length: idealCount }, (_, i) => 1 / Math.log2(i + 2))
        .reduce((a, b) => a + b, 0);
    return idcg === 0 ? 0 : dcg / idcg;
};

describe('RAG Retrieval Quality & Ranking Benchmark Suite', () => {
    const LABELED_BENCHMARK = [
        {
            query: 'IEEE-830 traceability matrix requirement numbering',
            relevantIds: ['req-ieee-matrix', 'req-trace-tags'],
            dense: [
                { id: 'req-trace-tags', similarity: 0.87, qualityScore: 0.78 },
                { id: 'req-generic-doc', similarity: 0.82, qualityScore: 0.99 },
                { id: 'req-ieee-matrix', similarity: 0.79, qualityScore: 0.74 },
                { id: 'req-ui-theme', similarity: 0.55, qualityScore: 0.98 }
            ],
            sparse: [
                { id: 'req-ieee-matrix', lexicalRank: 0.96, qualityScore: 0.74 },
                { id: 'req-trace-tags', lexicalRank: 0.71, qualityScore: 0.78 }
            ]
        },
        {
            query: 'BH-REQ-01 multi-currency ledger reconciliation window',
            relevantIds: ['ledger-bh01'],
            dense: [
                { id: 'ledger-payout', similarity: 0.86, qualityScore: 0.95 },
                { id: 'ledger-bh01', similarity: 0.76, qualityScore: 0.71 }
            ],
            sparse: [
                { id: 'ledger-bh01', lexicalRank: 0.98, qualityScore: 0.71 },
                { id: 'ledger-export', lexicalRank: 0.52, qualityScore: 0.90 }
            ]
        },
        {
            query: 'OAuth2 PKCE refresh token rotation session revocation',
            relevantIds: ['auth-pkce', 'auth-revocation'],
            dense: [
                { id: 'auth-pkce', similarity: 0.93, qualityScore: 0.75 },
                { id: 'auth-revocation', similarity: 0.88, qualityScore: 0.79 },
                { id: 'auth-avatar', similarity: 0.61, qualityScore: 0.99 }
            ],
            sparse: [
                { id: 'auth-pkce', lexicalRank: 0.91, qualityScore: 0.75 },
                { id: 'auth-revocation', lexicalRank: 0.84, qualityScore: 0.79 }
            ]
        },
        {
            query: 'Transactional outbox SKIP LOCKED QStash relay backoff',
            relevantIds: ['outbox-skip-locked'],
            dense: [
                { id: 'outbox-skip-locked', similarity: 0.89, qualityScore: 0.72 },
                { id: 'webhook-cors', similarity: 0.77, qualityScore: 0.98 }
            ],
            sparse: [
                { id: 'outbox-skip-locked', lexicalRank: 0.95, qualityScore: 0.72 }
            ]
        },
        {
            query: 'pgvector HNSW iterative scan tenant ACL filtering',
            relevantIds: ['rag-hnsw-acl'],
            dense: [
                { id: 'rag-hnsw-acl', similarity: 0.92, qualityScore: 0.68 },
                { id: 'csv-export', similarity: 0.80, qualityScore: 0.99 }
            ],
            sparse: [
                { id: 'rag-hnsw-acl', lexicalRank: 0.89, qualityScore: 0.68 }
            ]
        },
        {
            query: 'Yjs CRDT collaborative epoch reset contentRevision fencing',
            relevantIds: ['collab-yjs-fencing'],
            dense: [
                { id: 'collab-yjs-fencing', similarity: 0.91, qualityScore: 0.76 },
                { id: 'collab-presence', similarity: 0.83, qualityScore: 0.96 }
            ],
            sparse: [
                { id: 'collab-yjs-fencing', lexicalRank: 0.94, qualityScore: 0.76 }
            ]
        }
    ];

    it('meets strict Recall@5 >= 0.95, MRR@5 >= 0.90, and nDCG@5 >= 0.90 across labeled hybrid queries', async () => {
        let recallSum = 0;
        let mrrSum = 0;
        let ndcgSum = 0;

        for (const item of LABELED_BENCHMARK) {
            const fused = fuseByRelevance(item.dense, item.sparse);
            const reranked = await rerankWithModelOrFallback(item.query, fused, { limit: 5, enabled: false });
            const top5Ids = reranked.map((r) => r.id);
            const relSet = new Set(item.relevantIds);

            const hits = top5Ids.filter((id) => relSet.has(id)).length;
            recallSum += hits / relSet.size;

            const firstRelIdx = top5Ids.findIndex((id) => relSet.has(id));
            mrrSum += firstRelIdx >= 0 ? 1 / (firstRelIdx + 1) : 0;

            ndcgSum += computeNdcg(top5Ids, relSet, 5);
        }

        const n = LABELED_BENCHMARK.length;
        expect(recallSum / n).toBeGreaterThanOrEqual(0.95);
        expect(mrrSum / n).toBeGreaterThanOrEqual(0.90);
        expect(ndcgSum / n).toBeGreaterThanOrEqual(0.90);
    });

    it('prevents rank reversal when high-quality distractor ranks below a lower-quality exact relevance match', () => {
        const dense = [
            { id: 'exact-hit', similarity: 0.94, qualityScore: 0.60 },
            { id: 'noisy-gold', similarity: 0.68, qualityScore: 100 } // normalized to 1.0
        ];
        const ranked = fuseByRelevance(dense, []);
        expect(ranked.map((r) => r.id)).toEqual(['exact-hit', 'noisy-gold']);
    });

    it('evaluates RAG outputs deterministically under greenfield vs retrieved-chunk modes in MOCK_AI', async () => {
        const evaluator = new EvalService({});
        const greenfield = await evaluator.evaluateRAG('Build an invoice reconciliation module', '', { features: [] });
        const grounded = await evaluator.evaluateRAG(
            'Build an invoice reconciliation module',
            '[RELEVANT_KNOWLEDGE_BASE_CONTEXT_START]\n--- REFERENCE 1 [REF bh-01] ---\nBH-REQ-01 Match payouts within 5s',
            { features: [{ name: 'Ledger Matching' }] }
        );

        expect(typeof greenfield.faithfulness).toBe('number');
        expect(typeof grounded.faithfulness).toBe('number');
    });

    it('prefers a clearly closer match over one that only appears in both lists', () => {
        const dense = [0.82, 0.55, 0.54, 0.53, 0.52, 0.51].map((similarity, i) => ({ id: i === 0 ? 'close' : `far${i}`, similarity }));

        const ranked = fuseByRelevance(dense, [{ id: 'far1', lexicalRank: 0.1 }, { id: 'other', lexicalRank: 0.9 }]);

        expect(ranked[0].id).toBe('close');
        expect(ranked.map((r) => r.finalScore)).toEqual([...ranked.map((r) => r.finalScore)].sort((a, b) => b - a));
    });

    it('does not let a hair of similarity between two results outweigh an exact keyword match', () => {
        const ranked = fuseByRelevance(
            [{ id: 'near', similarity: 0.861 }, { id: 'exact', similarity: 0.86 }],
            [{ id: 'exact', lexicalRank: 0.9 }]
        );

        expect(ranked[0].id).toBe('exact');
        expect(fuseByRelevance([], [])).toEqual([]);
    });
});
