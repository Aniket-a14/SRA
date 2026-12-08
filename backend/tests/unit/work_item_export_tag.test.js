import { jest, describe, it, expect } from '@jest/globals';

const doc = {
    projectTitle: 'Pump',
    systemFeatures: [{ name: 'Safety', functionalRequirements: ['FR-1: The system shall stop the pump on occlusion.'] }]
};

jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertAnalysisAccess: jest.fn(async () => ({ analysis: { title: 'Pump', resultJson: doc } }))
}));

const { exportPortableWorkItems, processGitHubWebhookEvent } = await import('../../src/services/githubSyncService.js');

describe('exported work items carry the tag the sync looks for', () => {
    it.each(['markdown', 'csv', 'json'])('%s export titles are tagged [SRA:<reqId>]', async (format) => {
        const out = await exportPortableWorkItems({ analysisId: 'a1', userId: 'u1', format });
        const titles = format === 'json' ? out.items.map((i) => i.title).join('\n') : out.content;
        expect(out.count).toBeGreaterThan(0);
        expect(titles).toMatch(/\[SRA:[A-Za-z0-9._-]+\] Safety:/);
    });

    it('a PR that pastes an exported title is matched back to the requirement', async () => {
        const { items } = await exportPortableWorkItems({ analysisId: 'a1', userId: 'u1', format: 'json' });
        const event = await processGitHubWebhookEvent({
            eventName: 'pull_request',
            deliveryId: 'd1',
            payload: { repository: { full_name: 'o/r' }, pull_request: { number: 3, state: 'open', body: `Closes ${items[0].title}` } },
            client: {}
        });
        expect(event.referencedReqIds).toEqual([items[0].reqId]);
    });
});
