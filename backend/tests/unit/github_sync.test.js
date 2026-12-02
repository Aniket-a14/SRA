import { describe, test, expect } from '@jest/globals';
import crypto from 'crypto';
import {
    verifyGitHubWebhookSignature,
    processGitHubWebhookEvent,
    exportPortableWorkItems,
    formatPrBotComment,
    escapeCsv,
    SRA_PR_COMMENT_MARKER
} from '../../src/services/githubSyncService.js';

describe('Phase 6: GitHub Webhook HMAC, Idempotent Sync & Portable Export', () => {
    test('verifyGitHubWebhookSignature validates sha256 signatures in constant time', () => {
        const secret = 'test-webhook-secret';
        const body = JSON.stringify({ action: 'closed', issue: { number: 12, state: 'closed' } });
        const sig = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;

        expect(verifyGitHubWebhookSignature({ rawBody: Buffer.from(body), signatureHeader: sig, secret })).toBe(true);
        expect(verifyGitHubWebhookSignature({ rawBody: Buffer.from(body), signatureHeader: 'sha256=deadbeef', secret })).toBe(false);
    });

    test('processGitHubWebhookEvent deduplicates by deliveryId and updates work item state', async () => {
        const linkRow = {
            id: 'l-1',
            provider: 'GITHUB',
            externalId: 'org/repo#12',
            state: 'OPEN',
            lastWebhookDeliveryId: null,
            metadata: {}
        };
        const fakeClient = {
            externalWorkItemLink: {
                findMany: async () => [linkRow],
                update: async ({ data }) => {
                    Object.assign(linkRow, data);
                    return linkRow;
                }
            }
        };

        const first = await processGitHubWebhookEvent({
            eventName: 'issues',
            deliveryId: 'deliv-1',
            payload: { action: 'closed', repository: { full_name: 'org/repo' }, issue: { number: 12, state: 'closed' } },
            client: fakeClient
        });
        expect(first.updated).toBe(1);
        expect(linkRow.state).toBe('CLOSED');

        // Replayed delivery ID must be skipped cleanly
        const replay = await processGitHubWebhookEvent({
            eventName: 'issues',
            deliveryId: 'deliv-1',
            payload: { action: 'closed', repository: { full_name: 'org/repo' }, issue: { number: 12, state: 'closed' } },
            client: fakeClient
        });
        expect(replay.updated).toBe(0);

        // Newer reopen updates state to OPEN, then delayed older closed delivery is ignored
        const reopen = await processGitHubWebhookEvent({
            eventName: 'issues',
            deliveryId: 'deliv-2',
            payload: {
                action: 'reopened',
                repository: { full_name: 'org/repo' },
                issue: { number: 12, state: 'open', updated_at: '2026-12-01T12:00:00Z' }
            },
            client: fakeClient
        });
        expect(reopen.updated).toBe(1);
        expect(linkRow.state).toBe('OPEN');

        const delayedClose = await processGitHubWebhookEvent({
            eventName: 'issues',
            deliveryId: 'deliv-0-stale',
            payload: {
                action: 'closed',
                repository: { full_name: 'org/repo' },
                issue: { number: 12, state: 'closed', updated_at: '2026-12-01T11:55:00Z' }
            },
            client: fakeClient
        });
        expect(delayedClose.updated).toBe(0);
        expect(linkRow.state).toBe('OPEN');
    });

    test('formatPrBotComment produces idempotent HTML marker and summary', () => {
        const body = formatPrBotComment({
            analysisId: 'a-1',
            version: 3,
            baselineState: 'APPROVED',
            summary: { verified: 2, partial: 0, proposed: 0, failed: 0, pending: 0 }
        });
        expect(body.startsWith(SRA_PR_COMMENT_MARKER)).toBe(true);
        expect(body).toContain('2 verified');
        expect(body).toContain('GITHUB_TOKEN');
    });

    test('escapeCsv neutralizes leading spreadsheet formula characters cleanly', () => {
        expect(escapeCsv('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
        expect(escapeCsv('+1+1,test')).toBe('"\'+1+1,test"');
        expect(escapeCsv('@HYPERLINK("http://evil")')).toBe(`"'@HYPERLINK(""http://evil"")"`);
        expect(escapeCsv('-cmd')).toBe("'-cmd");
        expect(escapeCsv('Normal requirement')).toBe('Normal requirement');
    });

    test('exportPortableWorkItems is importable cleanly', () => {
        expect(typeof exportPortableWorkItems).toBe('function');
    });
});
