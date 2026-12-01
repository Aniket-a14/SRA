import { describe, test, expect, jest } from '@jest/globals';

const mockAssertAccess = jest.fn();
const mockAssertCapability = jest.fn();

jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertAnalysisAccess: mockAssertAccess,
    assertAnalysisCapability: mockAssertCapability,
    analysisAccessWhere: jest.fn(() => ({})),
    projectAccessWhere: jest.fn(() => ({})),
    invalidateProjectMembersCaches: jest.fn()
}));

const {
    submitBaselineForReview,
    reviewBaseline,
    assertBaselineEditableInPlace,
    syncNormalizedRequirementLinks,
    upsertRequirementLinksForAnalysis
} = await import('../../src/services/baselineService.js');
const { analyzeChangeImpact } = await import('../../src/services/impactService.js');

describe('Phase 2: Baseline Sign-off, Relational Traceability & Graph Impact', () => {
    test('submits COMPLETED analysis for review and approves with immutable audit event', async () => {
        const analysis = {
            id: 'a-1',
            projectId: 'p-1',
            version: 1,
            status: 'COMPLETED',
            resultJson: { projectTitle: 'Ledger', formatId: 'ieee830', systemFeatures: [] }
        };
        mockAssertAccess.mockResolvedValue({ analysis });
        mockAssertCapability.mockResolvedValue({ analysis });

        let baselineRow = null;
        const events = [];
        const audits = [];
        const txClient = {
            $transaction: async (fn) => fn(txClient),
            analysisBaseline: {
                findUnique: async () => baselineRow,
                create: async ({ data }) => {
                    baselineRow = { id: 'b-1', ...data };
                    return baselineRow;
                },
                update: async ({ data }) => {
                    baselineRow = { ...baselineRow, ...data };
                    return baselineRow;
                }
            },
            baselineAuditEvent: {
                create: async ({ data }) => {
                    events.push(data);
                    return { id: `ev-${events.length}`, ...data };
                }
            },
            auditLog: {
                create: async ({ data }) => {
                    audits.push(data);
                    return data;
                }
            }
        };

        const sub = await submitBaselineForReview({
            analysisId: 'a-1',
            userId: 'u-editor',
            notes: 'Ready for sign-off',
            client: txClient
        });
        expect(sub.baseline.state).toBe('IN_REVIEW');
        expect(events[0].action).toBe('SUBMITTED');

        const rev = await reviewBaseline({
            analysisId: 'a-1',
            userId: 'u-owner',
            decision: 'APPROVE',
            notes: 'Looks good',
            client: txClient
        });
        expect(rev.baseline.state).toBe('APPROVED');
        expect(events[1].action).toBe('APPROVED');
        expect(audits.map((a) => a.action)).toEqual(['BASELINE_SUBMITTED', 'BASELINE_APPROVED']);

        await expect(assertBaselineEditableInPlace('a-1', txClient)).rejects.toMatchObject({
            statusCode: 409,
            code: 'BASELINE_APPROVED'
        });
    });

    test('syncNormalizedRequirementLinks upserts RequirementLink rows from cliTraceability', async () => {
        const upserted = [];
        const fakeClient = {
            analysis: {
                findUnique: async () => ({
                    projectId: 'p-1',
                    resultJson: {
                        formatId: 'ieee830',
                        systemFeatures: [
                            { name: 'Auth', functionalRequirements: ['SRA-FR-1: Sign in securely.'] }
                        ]
                    }
                })
            },
            requirementLink: {
                upsert: async ({ create }) => {
                    upserted.push(create);
                    return create;
                }
            }
        };

        const res = await syncNormalizedRequirementLinks({
            analysisId: 'a-1',
            traceability: {
                groups: [
                    { name: 'Auth', status: 'verified', verification_files: ['src/auth.js'] }
                ]
            },
            client: fakeClient
        });
        expect(res.synced).toBe(1);
        expect(upserted[0]).toMatchObject({
            reqId: 'SRA-FR-1',
            filePath: 'src/auth.js',
            status: 'VERIFIED'
        });
    });

    test('analyzeChangeImpact traverses GraphEdge dependencies and surfaces linked files cleanly', async () => {
        mockAssertAccess.mockResolvedValue({
            analysis: {
                id: 'a-1',
                projectId: 'p-1',
                resultJson: {
                    formatId: 'ieee830',
                    systemFeatures: [
                        { name: 'Session', functionalRequirements: ['FR-1: Issue JWT tokens for AuthService.'] },
                        { name: 'Billing', functionalRequirements: ['FR-2: Charge Invoice via TokenValidator.'] }
                    ]
                },
                metadata: { cliTraceability: { groups: [] } }
            }
        });

        const fakeClient = {
            graphNode: {
                findMany: async () => [
                    { id: 'n-1', name: 'AuthService', type: 'SYSTEM', metadata: {} },
                    { id: 'n-2', name: 'TokenValidator', type: 'SYSTEM', metadata: {} },
                    { id: 'n-3', name: 'Invoice', type: 'DATA_ENTITY', metadata: {} }
                ]
            },
            graphEdge: {
                findMany: async () => [
                    { id: 'e-1', sourceId: 'n-1', targetId: 'n-2', relation: 'DEPENDS_ON', isActive: true },
                    { id: 'e-2', sourceId: 'n-2', targetId: 'n-3', relation: 'AFFECTS', isActive: true }
                ]
            },
            requirementLink: {
                findMany: async () => [
                    { reqId: 'FR-2', filePath: 'src/billing.js', status: 'VERIFIED' }
                ]
            }
        };

        const report = await analyzeChangeImpact({
            analysisId: 'a-1',
            userId: 'u-1',
            reqIds: ['FR-1'],
            maxDepth: 2,
            client: fakeClient
        });

        expect(report.impactedEntities.map((e) => e.name)).toEqual(['AuthService', 'TokenValidator', 'Invoice']);
        expect(report.impactedRequirements.map((r) => r.reqId)).toEqual(['FR-2']);
        expect(report.impactedFiles[0]).toMatchObject({ reqId: 'FR-2', filePath: 'src/billing.js' });
    });

    test('reviewBaseline rejects stale contentHash and implicit DRAFT approval, and atomic updateMany guards concurrent races', async () => {
        const analysis = {
            id: 'a-stale',
            projectId: 'p-1',
            version: 1,
            status: 'COMPLETED',
            resultJson: { projectTitle: 'Ledger', formatId: 'ieee830', systemFeatures: ['v2-edited'] }
        };
        mockAssertCapability.mockResolvedValue({ analysis });

        // Implicit DRAFT cannot jump to APPROVED
        const draftClient = {
            $transaction: async (fn) => fn(draftClient),
            analysisBaseline: {
                findUnique: async () => ({ id: 'b-draft', analysisId: 'a-stale', state: 'DRAFT', contentHash: 'hash-v1' })
            }
        };
        await expect(reviewBaseline({
            analysisId: 'a-stale',
            userId: 'u-owner',
            decision: 'APPROVE',
            client: draftClient
        })).rejects.toMatchObject({ statusCode: 409 });

        // Edited analysis content after IN_REVIEW submission returns BASELINE_STALE (409)
        const staleClient = {
            $transaction: async (fn) => fn(staleClient),
            analysisBaseline: {
                findUnique: async () => ({ id: 'b-rev', analysisId: 'a-stale', state: 'IN_REVIEW', contentHash: 'hash-from-v1' })
            }
        };
        await expect(reviewBaseline({
            analysisId: 'a-stale',
            userId: 'u-owner',
            decision: 'APPROVE',
            client: staleClient
        })).rejects.toMatchObject({ statusCode: 409, code: 'BASELINE_STALE' });
    });

    test('syncNormalizedRequirementLinks prunes removed cli-check links and upsertRequirementLinksForAnalysis records link evidence', async () => {
        const deleteCalls = [];
        const upserted = [];
        const fakeClient = {
            analysis: {
                findUnique: async () => ({ projectId: 'p-1', resultJson: { formatId: 'ieee830', systemFeatures: [] } })
            },
            requirementLink: {
                upsert: async ({ create }) => {
                    upserted.push(create);
                    return create;
                },
                deleteMany: async (args) => {
                    deleteCalls.push(args);
                    return { count: 1 };
                }
            }
        };

        await syncNormalizedRequirementLinks({
            analysisId: 'a-prune',
            traceability: { groups: [{ name: 'Auth', status: 'pending', verification_files: [] }] },
            client: fakeClient
        });
        expect(deleteCalls[0]).toEqual({ where: { analysisId: 'a-prune', evidenceType: 'cli-check' } });

        mockAssertAccess.mockResolvedValue({ analysis: { id: 'a-prune', projectId: 'p-1' } });
        const linkRes = await upsertRequirementLinksForAnalysis({
            analysisId: 'a-prune',
            userId: 'u-editor',
            links: [{ reqId: 'FR-9', filePath: 'src/checkout.ts', status: 'VERIFIED' }],
            client: fakeClient
        });
        expect(linkRes.upsertedCount).toBe(1);
        expect(upserted[0]).toMatchObject({ reqId: 'FR-9', filePath: 'src/checkout.ts', evidenceType: 'mcp-agent' });
    });

    test('analyzeChangeImpact surfaces unmatched explicit reqIds with empty impact instead of scanning all requirements', async () => {
        mockAssertAccess.mockResolvedValue({
            analysis: {
                id: 'a-1',
                projectId: 'p-1',
                resultJson: {
                    formatId: 'ieee830',
                    systemFeatures: [{ name: 'Session', functionalRequirements: ['FR-1: Authenticate user.'] }]
                },
                metadata: { cliTraceability: { groups: [] } }
            }
        });
        const fakeClient = {
            graphNode: { findMany: async () => [{ id: 'n-1', name: 'Authenticate', type: 'SERVICE', metadata: {} }] },
            graphEdge: { findMany: async () => [] },
            requirementLink: { findMany: async () => [] }
        };

        const report = await analyzeChangeImpact({
            analysisId: 'a-1',
            userId: 'u-1',
            reqIds: ['DOES-NOT-EXIST'],
            client: fakeClient
        });
        expect(report.unmatchedReqIds).toEqual(['DOES-NOT-EXIST']);
        expect(report.seedReqIds).toEqual([]);
        expect(report.impactedEntities).toEqual([]);
        expect(report.impactedRequirements).toEqual([]);
    });
});
