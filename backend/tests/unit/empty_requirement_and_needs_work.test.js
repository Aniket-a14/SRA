import { jest, describe, it, expect } from '@jest/globals';

const { lintRequirements } = await import('../../src/services/qualityService.js');
const { extractRequirementPrefix, hasRealRequirementText, findFeaturesFailingRequirementText } =
    await import('../../src/utils/requirementText.js');
const { buildQualityOutcome, stripInternalAnalysisMetadata } =
    await import('../../src/services/qualityOutcome.js');
const { generateSrsSections } = await import('../../src/services/pipeline/developerStage.js');
const { runReflectionLoop } = await import('../../src/services/pipeline/reflectionStage.js');

const noopSleep = () => Promise.resolve();
const noopProgress = () => {};

describe('Empty requirement text rule & single-letter prefix extraction', () => {
    it('extracts P-REQ-001 style IDs and flags prose-free requirement entries as MAJOR', () => {
        expect(extractRequirementPrefix('P-REQ-001')).toBe('P-REQ-001');
        expect(extractRequirementPrefix('P-REQ-001, Upon reaching 24 hours...')).toBe('P-REQ-001');
        expect(hasRealRequirementText('P-REQ-001')).toBe(false);
        expect(hasRealRequirementText('P-REQ-001: TBD')).toBe(false);
        expect(hasRealRequirementText('P-REQ-001, P-REQ-002')).toBe(false);
        expect(hasRealRequirementText({ id: 'P-REQ-001', description: '' })).toBe(false);
        expect(hasRealRequirementText({ id: 'P-REQ-001', description: 'P-REQ-001' })).toBe(false);
        expect(hasRealRequirementText('P-REQ-001: Upon cancellation, the system shall free the room slot.')).toBe(true);
        expect(hasRealRequirementText('FR-1: User logs in')).toBe(true);

        const audit = lintRequirements({
            introduction: { purpose: 'Study room booking platform' },
            overallDescription: { productFunctions: ['Book rooms', 'Librarian overrides'] },
            systemFeatures: [
                {
                    name: 'Room Booking',
                    description: 'Handles bookings',
                    functionalRequirements: [
                        'Upon receiving a booking request, the system shall reject durations over 120 minutes.'
                    ]
                },
                {
                    name: 'Librarian Overrides',
                    description: 'Allows librarians to override bookings',
                    functionalRequirements: ['P-REQ-001', 'P-REQ-002', 'P-REQ-003']
                }
            ]
        });

        expect(audit.status).toBe('NEEDS_WORK');
        const emptyFindings = audit.deterministicFindings.filter((f) => f.code === 'EMPTY_REQUIREMENT_TEXT');
        expect(emptyFindings).toHaveLength(3);
        expect(emptyFindings.every((f) => f.severity === 'MAJOR' && f.targetSectionId === 'Features')).toBe(true);
    });

    it('detects failing feature subsets cleanly via findFeaturesFailingRequirementText', () => {
        const result = findFeaturesFailingRequirementText([
            {
                name: 'Room Booking',
                functionalRequirements: ['The system shall confirm bookings within 2 seconds.']
            },
            {
                name: 'Librarian Overrides',
                functionalRequirements: ['P-REQ-001', 'P-REQ-002']
            }
        ]);
        expect(result.failingIndices).toEqual([1]);
        expect(result.failingFeatures[0].name).toBe('Librarian Overrides');
    });
});

describe('Per-feature regeneration in developerStage', () => {
    it('regenerates only features whose requirements have no prose while keeping valid features intact', async () => {
        const devAgent = {
            getSystemInstruction: jest.fn().mockResolvedValue('sys'),
            generateShell: jest.fn().mockResolvedValue({ projectTitle: 'Library Booking', introduction: {}, overallDescription: {} }),
            generateFeatures: jest.fn()
                .mockResolvedValueOnce({
                    systemFeatures: [
                        {
                            name: 'Room Booking',
                            description: 'Book study rooms',
                            functionalRequirements: [
                                'Upon receiving a booking request, the system shall persist a confirmed reservation.'
                            ]
                        },
                        {
                            name: 'Librarian Overrides',
                            description: 'Manual overrides by library staff',
                            functionalRequirements: ['P-REQ-001', 'P-REQ-002']
                        }
                    ]
                })
                .mockResolvedValueOnce({
                    systemFeatures: [
                        {
                            name: 'Librarian Overrides',
                            description: 'Manual overrides by library staff',
                            functionalRequirements: [
                                'LO-1: Upon receiving an override request from an authenticated librarian, the system shall cancel the conflicting reservation.',
                                'LO-2: Upon completing an override cancellation, the system shall log the librarian ID and reason code in the audit trail.'
                            ]
                        }
                    ]
                }),
            generateRequirements: jest.fn().mockResolvedValue({ nonFunctionalRequirements: {}, glossary: [] }),
            generateAppendices: jest.fn().mockResolvedValue({ appendices: {} })
        };

        const res = await generateSrsSections({
            text: 'Library booking spec',
            poOutput: { features: [{ name: 'Room Booking' }, { name: 'Librarian Overrides' }] },
            archOutput: {},
            featureList: [{ name: 'Room Booking' }, { name: 'Librarian Overrides' }],
            devAgent,
            projectName: 'Library Booking',
            promptVersion: 'latest',
            ragContext: '',
            sleep: noopSleep,
            emitProgress: noopProgress,
            cooldownMs: 0
        });

        expect(devAgent.generateFeatures).toHaveBeenCalledTimes(2);
        const regenCall = devAgent.generateFeatures.mock.calls[1];
        expect(regenCall[4]).toEqual([{ name: 'Librarian Overrides' }]);
        expect(regenCall[5].repairInstruction).toContain('Librarian Overrides');
        expect(res.allFeatures[0].name).toBe('Room Booking');
        expect(res.allFeatures[1].functionalRequirements[0]).toContain('authenticated librarian');
    });
});

describe('Reflection post-repair preservation & per-feature fallback', () => {
    it('does not revert to an unrepaired bestDraft containing EMPTY_REQUIREMENT_TEXT and preserves repairedSections', async () => {
        const srsDraft = {
            introduction: { purpose: 'Library booking' },
            overallDescription: { productFunctions: ['Overrides'] },
            systemFeatures: [
                {
                    name: 'Librarian Overrides',
                    description: 'Staff override controls',
                    functionalRequirements: ['P-REQ-001', 'P-REQ-002']
                }
            ]
        };

        const devAgent = {
            refineSRS: jest.fn().mockResolvedValue({
                systemFeatures: [
                    {
                        name: 'Librarian Overrides',
                        description: 'Staff override controls',
                        functionalRequirements: ['LO-1: The system shall allow librarians to cancel blocked rooms with an audit reason.']
                    }
                ]
            })
        };
        const qaAgent = {
            reviewSRS: jest.fn()
                .mockResolvedValueOnce({ status: 'REJECTED', feedback: [{ severity: 'MAJOR', targetSectionId: 'Features', issue: 'Empty requirements' }] })
                .mockResolvedValueOnce({ status: 'REJECTED', feedback: [{ severity: 'MINOR', issue: 'Polish wording' }] })
        };
        const criticAgent = {
            auditSRS: jest.fn()
                .mockResolvedValueOnce({ overallScore: 82, criticalIssues: [], suggestions: [] })
                .mockResolvedValueOnce({ overallScore: 80, criticalIssues: [], suggestions: [] })
        };

        const result = await runReflectionLoop({
            text: 'Library booking',
            poOutput: { features: [{ name: 'Librarian Overrides' }] },
            archOutput: {},
            projectName: 'Library Booking',
            userId: 'u1',
            lintFn: (doc, spec) => lintRequirements(doc, null, spec),
            sections: {
                srsShell: { introduction: srsDraft.introduction, overallDescription: srsDraft.overallDescription },
                allFeatures: srsDraft.systemFeatures,
                srsRequirements: {},
                srsAppendices: {},
                srsDraft
            },
            agents: { devAgent, qaAgent, criticAgent },
            sleep: noopSleep,
            emitProgress: noopProgress,
            reflectionCooldownMs: 0
        });

        expect(result.srsDraft.systemFeatures[0].functionalRequirements[0]).toContain('audit reason');
        expect(result.finalIndustryAudit.status).toBe('NEEDS_WORK');
        expect(result.finalIndustryAudit.adjudication.repairedSections).toContain('Features');
    });
});

describe('buildQualityOutcome & metadata sanitization', () => {
    it('maps NEEDS_WORK audits to PARTIAL resultQuality with concise deduplicated reasons', () => {
        const outcome = buildQualityOutcome(
            {
                status: 'NEEDS_WORK',
                score: 82,
                issues: [
                    "[CRITICAL] Feature 'Librarian Overrides' uses placeholder IDs.",
                    "[CRITICAL] Feature 'Librarian Overrides' uses placeholder IDs."
                ],
                deterministicFindings: [
                    { severity: 'MAJOR', issue: 'Librarian Overrides FR #1 has no specification prose.' }
                ]
            },
            { status: 'NEEDS_WORK', overallScore: 82, criticalIssues: [] }
        );

        expect(outcome.isNeedsWork).toBe(true);
        expect(outcome.resultQuality).toBe('PARTIAL');
        expect(outcome.qualityGateStatus).toBe('NEEDS_WORK');
        expect(outcome.needsWorkReasons).toEqual([
            "[CRITICAL] Feature 'Librarian Overrides' uses placeholder IDs.",
            'Librarian Overrides FR #1 has no specification prose.',
            'Quality score 82/100 is below the 85 approval threshold.'
        ]);
    });

    it('maps passing audits to FULL resultQuality with PASSED gate status', () => {
        const outcome = buildQualityOutcome({ status: 'PASSED', score: 92, issues: [] }, { status: 'PASSED', overallScore: 92 });
        expect(outcome).toEqual({
            isNeedsWork: false,
            resultQuality: 'FULL',
            qualityGateStatus: 'PASSED',
            needsWorkReasons: []
        });
    });

    it('strips internal checkpoint fields when building slim metadata', () => {
        const slim = stripInternalAnalysisMetadata({
            checkpoint: { giant: true },
            workerDispatchId: 'w1',
            qualityGateStatus: 'NEEDS_WORK',
            needsWorkReasons: ['Missing prose']
        });
        expect(slim).toEqual({
            qualityGateStatus: 'NEEDS_WORK',
            needsWorkReasons: ['Missing prose']
        });
    });
});
