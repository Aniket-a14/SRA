import { jest, describe, it, expect } from '@jest/globals';
import { getFormat } from '../../src/formats/index.js';
import { lintRequirements } from '../../src/services/qualityService.js';
import { normalizeScore, runReflectionLoop, resolveAffectedTargets } from '../../src/services/pipeline/reflectionStage.js';

describe('Multi-Agent Quality Calibration & Cross-Format Convergence Benchmark', () => {
    const PLANTED_DEFECT_CORPUS = [
        {
            formatId: 'ieee830',
            doc: {
                introduction: { purpose: 'Payment router' },
                overallDescription: { productFunctions: ['Route transactions'] },
                systemFeatures: [{ name: 'Router', description: 'Fast payment routing', functionalRequirements: ['FR-1: System shall route payments quickly.'] }],
                nonFunctionalRequirements: { performanceRequirements: ['System should be super scalable.'] }
            },
            expectedTargets: ['Features', 'Requirements']
        },
        {
            formatId: 'iso29148',
            doc: {
                introduction: { purpose: 'Telemetry' },
                references: ['ISO 29148'],
                specificRequirements: { userInterfaces: 'Dashboard' },
                systemFunctions: [{ name: 'Stream', description: 'Reads sensor', functionalRequirements: [{ id: 'R1', description: 'Ingest readings' }] }],
                systemAttributes: { performance: ['Fast ingestion'] },
                verification: 'Automated',
                glossary: [{ term: 'Sensor', definition: 'IoT unit' }]
            },
            expectedTargets: ['systemFunctions', 'systemAttributes']
        },
        {
            formatId: 'volere',
            doc: {
                purpose: { businessProblem: 'Claim intake' },
                stakeholders: [{ role: 'Adjuster', interest: 'Reviews claims' }],
                constraints: { solutionConstraints: ['HIPAA'] },
                namingConventions: [{ term: 'Claim', definition: 'Reimbursement request' }],
                functionalRequirements: [{ name: 'Intake', description: 'Upload forms', functionalRequirements: [{ id: 'V1', description: 'Submit PDF', fitCriterion: '' }] }],
                nonFunctionalRequirements: { performance: [{ id: 'NP1', description: 'Throughput', fitCriterion: '100 req/s' }] },
                projectIssues: []
            },
            expectedTargets: ['functionalRequirements']
        },
        {
            formatId: 'agile-prd',
            doc: {
                overview: { vision: 'Campus shuttle tracker' },
                objectives: ['99% student adoption'],
                personas: [{ name: 'Student', description: 'Rider', goals: ['See ETA'] }],
                userStories: [{ id: 'US-1', role: 'Student', action: 'view shuttle ETA', benefit: 'plan walk', acceptanceCriteria: [] }],
                nonFunctionalRequirements: ['Updates every 5 seconds'],
                openQuestions: [],
                glossary: [{ term: 'ETA', definition: 'Estimated time of arrival' }]
            },
            expectedTargets: ['userStories']
        }
    ];

    it('detects 100% of planted structural/testability defects and resolves exact section repair targets across ALL 4 formats', () => {
        let matchedFormats = 0;

        for (const item of PLANTED_DEFECT_CORPUS) {
            const spec = getFormat(item.formatId);
            const report = lintRequirements(item.doc, null, spec);
            const targets = resolveAffectedTargets({
                spec,
                deterministicFindings: report.deterministicFindings
            }).map((t) => t.targetId);

            const allExpectedHit = item.expectedTargets.every((expected) => targets.includes(expected));
            expect(allExpectedHit).toBe(true);
            matchedFormats++;
        }

        expect(matchedFormats).toBe(PLANTED_DEFECT_CORPUS.length);
    });

    it('normalizes multi-provider score scales and converges when Reviewer & Critic approve post-repair', async () => {
        // Simulates OpenAI/Claude returning 0..1 or 0..10 scales across passes
        expect(normalizeScore(0.89, { clarity: 0.9, completeness: 0.88 })).toBeCloseTo(89);
        expect(normalizeScore(8.7, { clarity: 8.5, completeness: 8.9 })).toBeCloseTo(87);
        expect(normalizeScore(9, { clarity: 9, completeness: 8, conciseness: 9, consistency: 9, correctness: 9, context: 8 })).toBe(90);

        const spec = getFormat('iso29148');
        const devAgent = {
            refineFormatSection: jest.fn().mockResolvedValue({
                systemFunctions: [{ name: 'Stream', description: 'Sensor stream', functionalRequirements: [{ id: 'R1', description: 'The system shall ingest 500 events/s.', verificationMethod: 'Test' }] }]
            })
        };
        const qaAgent = {
            reviewSRS: jest.fn()
                .mockResolvedValueOnce({ status: 'REJECTED', score: 65, feedback: [{ severity: 'MAJOR', category: 'Testability', targetSectionId: 'systemFunctions', issue: 'Missing verificationMethod' }] })
                .mockResolvedValueOnce({ status: 'APPROVED', score: 93, feedback: [] })
        };
        const criticAgent = {
            auditSRS: jest.fn()
                .mockResolvedValueOnce({ overallScore: 0.65, criticalIssues: [], suggestions: [] })
                .mockResolvedValueOnce({ overallScore: 0.93, criticalIssues: [], suggestions: [] })
        };

        const converged = await runReflectionLoop({
            text: 'Sensor stream',
            poOutput: { features: [] },
            archOutput: {},
            projectName: 'Sensors',
            userId: 'u1',
            spec,
            parallelAudit: true,
            sections: { srsDraft: { formatId: 'iso29148', systemFunctions: [] } },
            agents: { devAgent, qaAgent, criticAgent },
            sleep: () => Promise.resolve(),
            emitProgress: () => {},
            reflectionCooldownMs: 0
        });

        expect(converged.loopCount).toBe(1);
        expect(converged.finalIndustryAudit.status).toBe('PASSED');
        expect(converged.finalIndustryAudit.overallScore).toBeCloseTo(93);
    });
});
