import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { createFakeOrgDb, seedAcme } from '../setup/fakeOrgDb.js';

const db = createFakeOrgDb();
const baselines = [];
db.prisma.analysisBaseline = {
    findUnique: async () => baselines[0] || null,
    updateMany: async ({ data }) => {
        Object.assign(baselines[0], data);
        return { count: 1 };
    }
};
db.prisma.baselineAuditEvent = { create: async ({ data }) => data };

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db.prisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { reviewBaseline, syncNormalizedRequirementLinks } = await import('../../src/services/baselineService.js');
const { createTemplate } = await import('../../src/services/templateService.js');

const submit = () => {
    baselines.length = 0;
    baselines.push({ id: 'bl', state: 'IN_REVIEW', contentHash: null, notes: null });
};
const review = (userId, decision, projectId = 'orgRoot') => reviewBaseline({ analysisId: `doc-${projectId}`, userId, decision });

beforeEach(() => {
    seedAcme(db);
    submit();
});

describe('organization baseline policy grants review rights', () => {
    it.each(['APPROVE', 'REQUEST_CHANGES'])('lets an org APPROVER %s', async (decision) => {
        await expect(review('approver', decision)).resolves.toMatchObject({
            baseline: { state: decision === 'APPROVE' ? 'APPROVED' : 'DRAFT', reviewedById: 'approver' }
        });
    });

    it('lets an org APPROVER REOPEN an approved baseline on a team project they can see', async () => {
        baselines[0].state = 'APPROVED';
        await expect(review('approver', 'REOPEN', 'orgTeamOwned')).resolves.toMatchObject({ baseline: { state: 'DRAFT' } });
    });

    it.each(['member', 'architect', 'auditor'])('does not grant %s review rights under the default policy', async (userId) => {
        await expect(review(userId, 'APPROVE')).rejects.toMatchObject({ statusCode: 403 });
        expect(baselines[0].state).toBe('IN_REVIEW');
    });

    it('grants the role a category rule names, and no longer the lower APPROVER', async () => {
        db.get('organization', 'org').policies = { baselineRulesByCategory: { SRS: { requiredApproverRole: 'STANDARDS_ARCHITECT' } } };
        await expect(review('approver', 'APPROVE')).rejects.toMatchObject({ statusCode: 403 });
        await expect(review('approver', 'REQUEST_CHANGES')).rejects.toMatchObject({ statusCode: 403 });
        await expect(review('architect', 'APPROVE')).resolves.toMatchObject({ baseline: { state: 'APPROVED' } });
    });

    it('stays within visibility: no review of a document outside the organization', async () => {
        await expect(review('approver', 'APPROVE', 'freeProject')).rejects.toMatchObject({ statusCode: 404 });
    });
});

describe('requirement links on custom-template documents', () => {
    it('reads requirements through the document format snapshot, not IEEE 830', async () => {
        const created = [];
        const client = {
            analysis: {
                findUnique: async () => ({
                    projectId: 'p1',
                    resultJson: {
                        formatId: 'acme-urs',
                        formatSpecSnapshot: {
                            id: 'acme-urs',
                            sections: [{ id: 'userNeeds', title: 'User Needs', kind: 'requirement-group' }]
                        },
                        userNeeds: [{ reqId: 'URS-001', text: 'Operators sign batches.' }]
                    }
                })
            },
            requirementLink: {
                upsert: async ({ create }) => {
                    created.push(create);
                    return create;
                }
            }
        };

        await syncNormalizedRequirementLinks({
            analysisId: 'a1',
            traceability: { groups: [{ name: 'User Needs', status: 'verified', verification_files: ['src/sign.js'] }] },
            client
        });

        expect(created.map((c) => c.reqId)).toEqual(['URS-001']);
    });
});

describe('template slugs', () => {
    const source = (file) => readFileSync(new URL(`../../src/services/${file}`, import.meta.url), 'utf8');

    it.each(['templateService.js', 'templateCompilerService.js'])('%s has no backtracking edge-dash regex', (file) => {
        expect(source(file)).not.toContain('-+$');
    });

    it('trims leading and trailing separators exactly as before', async () => {
        const template = await createTemplate('owner', {
            name: '  --- Acme   URS (v2) !!! ',
            scope: 'PERSONAL',
            formatSpecJson: { sections: [{ id: 'overview', title: 'Overview', kind: 'prose' }] }
        });
        expect(template.slug).toBe('acme-urs-v2');
    });
});
