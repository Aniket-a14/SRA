import { jest, describe, it, expect } from '@jest/globals';

const { lintRequirements } = await import('../../src/services/qualityService.js');
const { createReviewSnapshot } = await import('../../src/utils/promptCompaction.js');
const { ReviewerAgent } = await import('../../src/agents/ReviewerAgent.js');
const { runReflectionLoop } = await import('../../src/services/pipeline/reflectionStage.js');
const { buildQualityOutcome } = await import('../../src/services/qualityOutcome.js');

const BRIEF = `Room booking for a public library. A booking is at most 2 hours and a member can hold at most 2 future bookings.
Bookings open 14 days ahead. If nobody checks in within 15 minutes of the start, the room is released and offered to the
waiting list. Members who flag an access need get priority on Room 4 up to 48 hours before the slot. We send an email
reminder 24 hours before. Booking history is deleted after 12 months. Peak load is about 300 people.`;

const docWith = (requirements, nfr = {}) => ({
    introduction: { purpose: 'Library room booking' },
    overallDescription: { productFunctions: ['Book rooms'] },
    systemFeatures: [{ name: 'Room Booking', description: 'Book study rooms', functionalRequirements: requirements }],
    nonFunctionalRequirements: nfr
});

describe('lintRequirements: numeric targets that are not in the brief', () => {
    it('raises one MAJOR UNSUPPORTED_TARGET finding per section and moves the verdict to NEEDS_WORK', () => {
        const audit = lintRequirements(
            docWith(
                ['The system shall release the room after 15 minutes without check-in.',
                    'The system shall notify the next member on the waiting list within 5 minutes.'],
                { softwareQualityAttributes: ['The system shall achieve 99.9% availability measured monthly.'] }
            ),
            null,
            null,
            { brief: BRIEF }
        );
        const hits = audit.deterministicFindings.filter((f) => f.code === 'UNSUPPORTED_TARGET');
        expect(hits.map((h) => h.targetSectionId).sort()).toEqual(['Features', 'Requirements']);
        expect(hits.every((h) => h.severity === 'MAJOR')).toBe(true);
        expect(hits.find((h) => h.targetSectionId === 'Features').issue).toContain('5 minutes');
        expect(hits.find((h) => h.targetSectionId === 'Requirements').issue).toContain('99.9%');
        expect(audit.status).toBe('NEEDS_WORK');
    });

    it('does not fire when every target is in the brief, written as digits, words or another unit', () => {
        const audit = lintRequirements(
            docWith(
                ['A booking shall last at most two hours.',
                    'Bookings shall open fourteen days ahead, that is 2 weeks.',
                    'Priority applies up to forty-eight hours before the slot.',
                    'History shall be deleted after 1 year.'],
                { performanceRequirements: ['The system shall support 300 concurrent bookings.'] }
            ),
            null,
            null,
            { brief: BRIEF }
        );
        expect(audit.deterministicFindings.filter((f) => f.code === 'UNSUPPORTED_TARGET')).toEqual([]);
        expect(audit.status).toBe('PASSED');
    });

    it('accepts a target that the document labels as an assumption', () => {
        const audit = lintRequirements(
            docWith(['The system shall notify the next member within 5 minutes (assumption, confirm with stakeholder).']),
            null,
            null,
            { brief: BRIEF }
        );
        expect(audit.deterministicFindings.filter((f) => f.code === 'UNSUPPORTED_TARGET')).toEqual([]);
    });

    it('is skipped when no brief is available, so callers without one behave as before', () => {
        const draft = docWith(['The system shall notify the next member within 5 minutes.']);
        expect(lintRequirements(draft).deterministicFindings.filter((f) => f.code === 'UNSUPPORTED_TARGET')).toEqual([]);
        expect(lintRequirements(draft, null, null, { brief: 'short' }).deterministicFindings
            .filter((f) => f.code === 'UNSUPPORTED_TARGET')).toEqual([]);
    });

    it('checks object-shaped requirements and spec-driven list fields too', () => {
        const audit = lintRequirements(
            docWith([{ id: 'FR-1', description: 'The system shall respond within 2 seconds.', fitCriterion: 'p95 under 2 seconds' }]),
            null,
            null,
            { brief: BRIEF }
        );
        expect(audit.deterministicFindings.some((f) => f.code === 'UNSUPPORTED_TARGET' && f.issue.includes('2 seconds'))).toBe(true);
    });

    it('lists the findings as the reasons when the document is labelled Needs work', () => {
        const audit = lintRequirements(docWith(['The system shall notify the next member within 5 minutes.']), null, null, { brief: BRIEF });
        const outcome = buildQualityOutcome(audit, null);
        expect(outcome.isNeedsWork).toBe(true);
        expect(outcome.resultQuality).toBe('PARTIAL');
        expect(outcome.needsWorkReasons.join(' ')).toContain('5 minutes');
    });
});

describe('createReviewSnapshot: the reviewer sees the whole requirement and the whole brief', () => {
    const longRequirement = `Upon receiving a booking request for Room 4 from a member without an access need, the system shall `
        + `reject the booking when the start time is more than 48 hours away and the slot is still inside the priority window, `
        + `and shall tell the member which slots remain open to them, END_OF_REQUIREMENT_MARKER.`;

    it('keeps a 300+ character requirement intact up to its last clause', () => {
        expect(longRequirement.length).toBeGreaterThan(200); // the old cut was 180
        const snapshot = createReviewSnapshot(
            { features: [] },
            { systemFeatures: [{ name: 'F', functionalRequirements: [longRequirement] }] }
        );
        expect(JSON.stringify(snapshot.srsDraft.systemFeatures[0].functionalRequirements)).toContain('END_OF_REQUIREMENT_MARKER');
    });

    it('keeps a 5,000 character brief whole and caps a longer one', () => {
        const filler = 'The kiosk shows today. ';
        const brief5k = (`${filler}`.repeat(300)).slice(0, 4990) + ' TAIL_MARKER';
        const kept = createReviewSnapshot({ features: [] }, { systemFeatures: [] }, { rawInput: brief5k });
        expect(kept.evidence.rawInputExcerpt).toContain('TAIL_MARKER');

        const brief9k = filler.repeat(400);
        const capped = createReviewSnapshot({ features: [] }, { systemFeatures: [] }, { rawInput: brief9k });
        expect(capped.evidence.rawInputExcerpt.length).toBeLessThanOrEqual(6003);
        expect(capped.evidence.rawInputExcerpt.length).toBeGreaterThan(1600);
    });
});

describe('ReviewerAgent prompt', () => {
    it('asks for the three brief-fidelity checks and passes the full brief and requirement text', async () => {
        const agent = new ReviewerAgent({});
        agent.callLLM = jest.fn().mockResolvedValue({ status: 'APPROVED', score: 90, feedback: [] });
        await agent.reviewSRS(
            { features: [] },
            docWith(['The system shall release the room after 15 minutes without check-in.']),
            null,
            { rawInput: BRIEF }
        );
        const prompt = agent.callLLM.mock.calls[0][0];
        expect(prompt).toContain('<brief_fidelity_checks>');
        expect(prompt).toMatch(/Reversed or distorted rule/);
        expect(prompt).toMatch(/Action the brief depends on that has no requirement/);
        expect(prompt).toMatch(/Invented numbers/);
        expect(prompt).toContain('up to 48 hours before the slot'); // the brief reached the reviewer
        // The few-shot example must not be taken from the library brief the check is tested on.
        expect(prompt.match(/<example>[\s\S]*?<\/example>/g).join('')).not.toMatch(/Room 4/);
    });
});

describe('Reflection loop: an approved review no longer hides an invented target', () => {
    const makeAgents = (refined) => ({
        devAgent: { refineSRS: jest.fn().mockResolvedValue(refined) },
        qaAgent: { reviewSRS: jest.fn().mockResolvedValue({ status: 'APPROVED', score: 94, feedback: [] }) },
        criticAgent: { auditSRS: jest.fn().mockResolvedValue({ overallScore: 94, criticalIssues: [], suggestions: [] }) }
    });
    const run = (draft, agents) => runReflectionLoop({
        text: BRIEF,
        poOutput: { features: [{ name: 'Room Booking' }] },
        archOutput: {},
        projectName: 'Library',
        userId: 'u1',
        lintFn: (doc, spec) => lintRequirements(doc, null, spec, { brief: BRIEF }),
        sections: {
            srsShell: { introduction: draft.introduction, overallDescription: draft.overallDescription },
            allFeatures: draft.systemFeatures,
            srsRequirements: {},
            srsAppendices: {},
            srsDraft: draft
        },
        agents,
        sleep: () => Promise.resolve(),
        emitProgress: () => {},
        reflectionCooldownMs: 0
    });

    it('ends as NEEDS_WORK when the repair leaves the invented number in place', async () => {
        const draft = docWith(['The system shall notify the next member within 5 minutes of a release.']);
        const agents = makeAgents({ systemFeatures: draft.systemFeatures });
        const { finalIndustryAudit } = await run(draft, agents);
        expect(agents.qaAgent.reviewSRS).toHaveBeenCalled(); // the reviewer did approve
        expect(finalIndustryAudit.status).toBe('NEEDS_WORK');
        const outcome = buildQualityOutcome(
            lintRequirements(draft, finalIndustryAudit, null, { brief: BRIEF }),
            finalIndustryAudit
        );
        expect(outcome.resultQuality).toBe('PARTIAL');
        expect(outcome.needsWorkReasons.join(' ')).toMatch(/5 minutes/);
    });

    it('returns the draft that cleared the gate, not an earlier higher-scoring draft the reviewer rejected', async () => {
        const rejectedDraft = docWith(['The system shall release the room after 15 minutes without check-in.']);
        const approvedFeatures = [{
            name: 'Room Booking',
            description: 'Book study rooms',
            functionalRequirements: ['The system shall release the room after 15 minutes without check-in and offer it to the waiting list.']
        }];
        const agents = {
            devAgent: { refineSRS: jest.fn().mockResolvedValue({ systemFeatures: approvedFeatures }) },
            qaAgent: {
                reviewSRS: jest.fn()
                    .mockResolvedValueOnce({ status: 'REJECTED', feedback: [{ severity: 'MAJOR', targetSectionId: 'Features', issue: 'Missing waiting list offer' }] })
                    .mockResolvedValueOnce({ status: 'APPROVED', score: 88, feedback: [] })
            },
            criticAgent: {
                auditSRS: jest.fn()
                    .mockResolvedValueOnce({ overallScore: 91, criticalIssues: [], suggestions: [] }) // higher score, but rejected
                    .mockResolvedValueOnce({ overallScore: 88, criticalIssues: [], suggestions: [] })
            }
        };
        const { finalIndustryAudit, srsDraft } = await run(rejectedDraft, agents);
        expect(finalIndustryAudit.status).toBe('PASSED');
        expect(srsDraft.systemFeatures[0].functionalRequirements[0]).toContain('waiting list');
    });

    it('passes once the repair labels the target as an assumption', async () => {
        const draft = docWith(['The system shall notify the next member within 5 minutes of a release.']);
        const agents = makeAgents({
            systemFeatures: [{
                name: 'Room Booking',
                description: 'Book study rooms',
                functionalRequirements: ['The system shall notify the next member within 5 minutes of a release (assumption, confirm with stakeholder).']
            }]
        });
        const { finalIndustryAudit, srsDraft } = await run(draft, agents);
        expect(agents.devAgent.refineSRS).toHaveBeenCalled();
        expect(finalIndustryAudit.status).toBe('PASSED');
        expect(srsDraft.systemFeatures[0].functionalRequirements[0]).toContain('assumption');
    });
});
