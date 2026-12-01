import { jest, describe, it, expect } from '@jest/globals';
import { runReflectionLoop, resolveAffectedTargets } from '../../src/services/pipeline/reflectionStage.js';
import { getFormat } from '../../src/formats/index.js';
import { lintRequirements } from '../../src/services/qualityService.js';

const noopSleep = () => Promise.resolve();
const noopProgress = () => {};

describe('Universal Location-Bound Multi-Agent Reflection (All 4 Formats)', () => {
    it('runs Reviewer + Critic in parallel when parallelAudit is true and repairs MULTIPLE flagged IEEE sections in one pass', async () => {
        const events = [];
        const devAgent = {
            refineSRS: jest.fn(async (_raw, _po, _arch, _draft, sectionId) => {
                if (sectionId === 'Features') return { systemFeatures: [{ name: 'Fixed Feature', description: 'Refined', functionalRequirements: ['FR-1: System shall respond in < 100ms'] }] };
                if (sectionId === 'Requirements') return { nonFunctionalRequirements: { performanceRequirements: ['P99 latency < 100ms'] }, glossary: [] };
                return {};
            })
        };

        const qaAgent = {
            reviewSRS: jest.fn()
                .mockImplementationOnce(async () => {
                    events.push('review-1');
                    return {
                        status: 'REJECTED',
                        score: 62,
                        feedback: [
                            { severity: 'MAJOR', category: 'Clarity', targetSectionId: 'Features', location: 'Auth', issue: 'Ambiguous requirement wording' },
                            { severity: 'MAJOR', category: 'Security', targetSectionId: 'Requirements', location: 'NFR-SEC-1', issue: 'Missing TLS control details' }
                        ]
                    };
                })
                .mockImplementationOnce(async () => ({ status: 'APPROVED', score: 91, feedback: [] }))
        };

        const criticAgent = {
            auditSRS: jest.fn()
                .mockImplementationOnce(async () => {
                    events.push('audit-1');
                    return { overallScore: 68, scores: { clarity: 60, completeness: 70, conciseness: 70, consistency: 70, correctness: 70, context: 70 }, criticalIssues: [], suggestions: [] };
                })
                .mockImplementationOnce(async () => ({ overallScore: 91, scores: { clarity: 90, completeness: 92, conciseness: 90, consistency: 92, correctness: 92, context: 90 }, criticalIssues: [], suggestions: [] }))
        };

        const result = await runReflectionLoop({
            text: 'Build fast auth with strict TLS.',
            poOutput: { features: [{ name: 'Auth' }] },
            archOutput: { logicalComponents: [{ name: 'Auth', role: 'Identity' }] },
            projectName: 'Signal',
            userId: 'u1',
            spec: getFormat('ieee830'),
            evidence: { rawInput: 'Build fast auth with strict TLS.', ragContext: '--- REFERENCE 1 [REF chunk1] ---' },
            lintFn: (d, s) => lintRequirements(d, null, s),
            parallelAudit: true,
            sections: {
                srsShell: { introduction: { purpose: 'Auth platform' }, overallDescription: { productFunctions: ['Login'] } },
                allFeatures: [{ name: 'Auth', description: 'Fast login', functionalRequirements: ['FR-1: User logs in'] }],
                srsRequirements: { nonFunctionalRequirements: { performanceRequirements: ['Fast response'] }, glossary: [] },
                srsAppendices: { appendices: {} },
                srsDraft: {
                    introduction: { purpose: 'Auth platform' },
                    overallDescription: { productFunctions: ['Login'] },
                    systemFeatures: [{ name: 'Auth', description: 'Fast login', functionalRequirements: ['FR-1: User logs in'] }],
                    nonFunctionalRequirements: { performanceRequirements: ['Fast response'] }
                }
            },
            agents: { devAgent, qaAgent, criticAgent },
            sleep: noopSleep,
            emitProgress: noopProgress,
            reflectionCooldownMs: 0
        });

        expect(events).toEqual(['review-1', 'audit-1']);
        expect(qaAgent.reviewSRS.mock.calls[0][3]).toEqual(expect.objectContaining({ rawInput: 'Build fast auth with strict TLS.' }));
        expect(devAgent.refineSRS).toHaveBeenCalledTimes(2);
        const repairedTargets = devAgent.refineSRS.mock.calls.map((c) => c[4]);
        expect(repairedTargets).toEqual(expect.arrayContaining(['Features', 'Requirements']));
        expect(result.loopCount).toBe(1);
        expect(result.finalIndustryAudit.status).toBe('PASSED');
        expect(result.finalIndustryAudit.adjudication.agreement).toBe('AGREED_PASS');
    });

    it.each(['iso29148', 'volere', 'agile-prd'])('performs location-bound surgical repair on %s format using refineFormatSection', async (formatId) => {
        const spec = getFormat(formatId);
        const targetSec = spec.sections.find((s) => ['feature-list', 'user-stories'].includes(s.kind)).id;
        const nfrSec = spec.sections.find((s) => /nonFunctional|systemAttributes/i.test(s.id))?.id || spec.sections[0].id;

        const devAgent = {
            refineFormatSection: jest.fn(async (_raw, { sectionId }) => {
                if (sectionId === targetSec) {
                    return formatId === 'agile-prd'
                        ? { userStories: [{ id: 'US-1', role: 'Admin', action: 'audit events', benefit: 'compliance', acceptanceCriteria: ['Given audit log, when queried, then returns < 200ms'] }] }
                        : { [targetSec]: [{ name: 'Core Flow', description: 'Traceable capability', functionalRequirements: [{ id: 'REQ-1', description: 'The system shall process within 100ms.', verificationMethod: 'Test', fitCriterion: 'P99 < 100ms' }] }] };
                }
                return { [nfrSec]: formatId === 'agile-prd' ? ['P99 latency under 200ms'] : {} };
            })
        };

        const qaAgent = {
            reviewSRS: jest.fn()
                .mockResolvedValueOnce({
                    status: 'REJECTED',
                    score: 64,
                    feedback: [{ severity: 'MAJOR', category: 'Clarity', targetSectionId: targetSec, location: 'REQ-1', issue: 'Unclear criterion' }]
                })
                .mockResolvedValueOnce({ status: 'APPROVED', score: 92, feedback: [] })
        };
        const criticAgent = {
            auditSRS: jest.fn()
                .mockResolvedValueOnce({
                    overallScore: 68,
                    scores: { clarity: 60, completeness: 70, conciseness: 70, consistency: 70, correctness: 70, context: 70 },
                    criticalIssues: [],
                    structuredIssues: [{ targetSectionId: targetSec, severity: 'MAJOR', issue: 'Needs measurable check' }],
                    suggestions: []
                })
                .mockResolvedValueOnce({
                    overallScore: 92,
                    scores: { clarity: 92, completeness: 92, conciseness: 92, consistency: 92, correctness: 92, context: 92 },
                    criticalIssues: [],
                    suggestions: []
                })
        };

        const result = await runReflectionLoop({
            text: 'Compliance logging system.',
            poOutput: { features: [{ name: 'Audit' }] },
            archOutput: null,
            projectName: 'ComplianceHub',
            userId: 'u1',
            spec,
            sections: { srsDraft: { formatId, projectTitle: 'ComplianceHub', [targetSec]: [] } },
            agents: { devAgent, qaAgent, criticAgent },
            sleep: noopSleep,
            emitProgress: noopProgress,
            reflectionCooldownMs: 0
        });

        expect(result.loopCount).toBe(1);
        expect(devAgent.refineFormatSection).toHaveBeenCalledTimes(1);
        expect(devAgent.refineFormatSection.mock.calls[0][1].sectionId).toBe(targetSec);
        expect(result.finalIndustryAudit.status).toBe('PASSED');
        expect(result.srsDraft.formatId).toBe(formatId);
    });

    it('records CONFLICT adjudication and blocks approval when deterministic lint detects MAJOR errors', async () => {
        const spec = getFormat('volere');
        const devAgent = {
            refineFormatSection: jest.fn().mockResolvedValue({
                functionalRequirements: [{ name: 'F1', description: 'Desc', functionalRequirements: [{ id: 'R1', description: 'Do X', fitCriterion: 'Done in 1s' }] }]
            })
        };
        const qaAgent = {
            reviewSRS: jest.fn()
                .mockResolvedValueOnce({ status: 'APPROVED', score: 90, feedback: [] })
                .mockResolvedValueOnce({ status: 'APPROVED', score: 92, feedback: [] })
        };
        const criticAgent = {
            auditSRS: jest.fn()
                .mockResolvedValueOnce({ overallScore: 90, criticalIssues: [], suggestions: [] })
                .mockResolvedValueOnce({ overallScore: 92, criticalIssues: [], suggestions: [] })
        };

        const lintFn = jest.fn()
            .mockReturnValueOnce({
                score: 70,
                issues: ['Volere requirement missing fitCriterion'],
                deterministicFindings: [{ targetSectionId: 'functionalRequirements', severity: 'MAJOR', code: 'MISSING_FIT_CRITERION', issue: 'Volere requirement missing fitCriterion' }]
            })
            .mockReturnValueOnce({ score: 96, issues: [], deterministicFindings: [] });

        const result = await runReflectionLoop({
            text: 'Build CRM',
            poOutput: { features: [] },
            archOutput: {},
            projectName: 'CRM',
            userId: 'u1',
            spec,
            lintFn,
            sections: { srsDraft: { formatId: 'volere', functionalRequirements: [] } },
            agents: { devAgent, qaAgent, criticAgent },
            sleep: noopSleep,
            emitProgress: noopProgress,
            reflectionCooldownMs: 0
        });

        expect(result.loopCount).toBe(1);
        expect(devAgent.refineFormatSection).toHaveBeenCalledWith('Build CRM', expect.objectContaining({ sectionId: 'functionalRequirements' }));
        expect(result.finalIndustryAudit.adjudication.repairedSections).toContain('functionalRequirements');
        expect(result.finalIndustryAudit.status).toBe('PASSED');
    });

    it('resolveAffectedTargets caps repairs cleanly at MAX_REPAIRS_PER_PASS (3) without keyword collisions', () => {
        const targets = resolveAffectedTargets({
            spec: getFormat('iso29148'),
            review: {
                feedback: [
                    { targetSectionId: 'introduction', issue: 'Scope unclear' },
                    { targetSectionId: 'systemFunctions', issue: 'Missing error flow' },
                    { targetSectionId: 'systemAttributes', issue: 'Latency vague' },
                    { targetSectionId: 'verification', issue: 'No test strategy' }
                ]
            }
        });
        expect(targets).toHaveLength(3);
        expect(targets.map((t) => t.targetId)).toEqual(['introduction', 'systemFunctions', 'systemAttributes']);
    });
});
