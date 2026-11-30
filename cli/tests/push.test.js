import { jest, describe, test, expect, beforeEach, afterAll } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const put = jest.fn();
const get = jest.fn();

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get, put, post: jest.fn(), delete: jest.fn(), stream: jest.fn() },
    describeError: (error) => error?.message || 'error',
    statusOf: () => null,
    DEFAULT_BACKEND_URL: 'https://example.invalid'
}));

jest.unstable_mockModule('../src/config/config-manager.js', () => ({
    configManager: { load: async () => ({ analysisId: 'analysis-1' }) }
}));

const { push } = await import('../src/commands/push.js');

const originalCwd = process.cwd();
let workdir;

/** The local spec is read from disk for real — only the network is mocked. */
async function writeLocalSpec(spec) {
    await fs.writeFile(path.join(workdir, 'sra.spec.json'), JSON.stringify(spec, null, 2));
}

const remote = (resultJson, version = 1) => ({
    data: { id: 'analysis-1', version, resultJson }
});

const lastPayload = () => put.mock.calls.at(-1)[1];

beforeEach(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-push-'));
    process.chdir(workdir);

    process.exitCode = 0;
    get.mockReset();
    put.mockReset();
    put.mockResolvedValue({ data: {} });
});

afterAll(() => {
    process.chdir(originalCwd);
    // Commands signal failure by setting process.exitCode; a test that asserts on that
    // would otherwise leave the flag set and fail the whole Jest run.
    process.exitCode = 0;
});

describe('push writeback', () => {
    test('records verification state exclusively in metadata.cliTraceability with expectedVersion', async () => {
        get.mockResolvedValue(remote({
            formatId: 'ieee830',
            systemFeatures: [{
                name: 'Authentication',
                description: 'Sign in.',
                priority: 'High',
                stimulusResponseSequences: ['User submits credentials -> session issued'],
                functionalRequirements: ['Users shall sign in.']
            }]
        }, 3));

        await writeLocalSpec({
            analysisId: 'analysis-1',
            version: 3,
            formatId: 'ieee830',
            features: [{
                id: 'FEAT-1',
                name: 'Authentication',
                status: 'verified',
                verification_files: ['src/auth.ts'],
                functionalRequirements: ['Users shall sign in.'],
                source: { section: 'systemFeatures', index: 0, kind: 'feature-list' }
            }]
        });

        await push({});

        const payload = lastPayload();
        expect(payload).not.toHaveProperty('systemFeatures');
        expect(payload.expectedVersion).toBe(3);
        expect(payload.metadata.cliTraceability.groups[0].verification_files).toEqual(['src/auth.ts']);
        expect(payload.metadata.cliTraceability.groups[0].status).toBe('verified');
        expect(process.exitCode).toBe(0);
    });

    test('never invents a systemFeatures section on a format that has none', async () => {
        get.mockResolvedValue(remote({
            formatId: 'agile-prd',
            userStories: [{ role: 'dev', action: 'sync a spec', benefit: 'traceability' }]
        }));

        await writeLocalSpec({
            analysisId: 'analysis-1',
            version: 1,
            formatId: 'agile-prd',
            formatName: 'Agile PRD',
            features: [{
                id: 'FEAT-1',
                name: 'User Stories',
                status: 'verified',
                verification_files: ['src/sync.ts'],
                functionalRequirements: ['As a dev, I want sync a spec, so that traceability.'],
                source: { section: 'userStories', index: null, kind: 'user-stories' }
            }]
        });

        await push({});

        const payload = lastPayload();
        expect(payload).not.toHaveProperty('systemFeatures');
        expect(payload).not.toHaveProperty('userStories');
        expect(payload.metadata.cliTraceability.groups[0].verification_files).toEqual(['src/sync.ts']);
        expect(payload.metadata.cliTraceability.summary.verified).toBe(1);
    });

    test('matches by name and updates remote slot index when the document has been reordered', async () => {
        get.mockResolvedValue(remote({
            formatId: 'ieee830',
            systemFeatures: [
                { name: 'Billing', functionalRequirements: ['Charge cards.'] },
                { name: 'Authentication', functionalRequirements: ['Users shall sign in.'] }
            ]
        }, 4));

        await writeLocalSpec({
            analysisId: 'analysis-1',
            version: 3,
            formatId: 'ieee830',
            features: [{
                name: 'Authentication',
                status: 'verified',
                verification_files: ['src/auth.ts'],
                functionalRequirements: ['Users shall sign in.'],
                // Stale index: Authentication moved from slot 0 to slot 1 upstream.
                source: { section: 'systemFeatures', index: 0, kind: 'feature-list' }
            }]
        });

        await push({});

        const payload = lastPayload();
        expect(payload).not.toHaveProperty('systemFeatures');
        expect(payload.expectedVersion).toBe(4);
        expect(payload.metadata.cliTraceability.groups).toHaveLength(1);
        expect(payload.metadata.cliTraceability.groups[0].name).toBe('Authentication');
        expect(payload.metadata.cliTraceability.groups[0].index).toBe(1);
        expect(payload.metadata.cliTraceability.groups[0].verification_files).toEqual(['src/auth.ts']);
    });

    test('skips a group that no longer exists upstream instead of attaching traceability to the wrong one', async () => {
        get.mockResolvedValue(remote({
            formatId: 'ieee830',
            systemFeatures: [{ name: 'Billing', functionalRequirements: ['Charge cards.'] }]
        }, 2));

        await writeLocalSpec({
            analysisId: 'analysis-1',
            version: 2,
            formatId: 'ieee830',
            features: [{
                name: 'Deleted Feature',
                status: 'verified',
                verification_files: ['src/gone.ts'],
                functionalRequirements: [],
                source: { section: 'systemFeatures', index: 0, kind: 'feature-list' }
            }]
        });

        await push({});

        const payload = lastPayload();
        expect(payload).not.toHaveProperty('systemFeatures');
        expect(payload.metadata.cliTraceability.groups).toEqual([]);
    });

    test('updates in place and skips the paid alignment check by default', async () => {
        get.mockResolvedValue(remote({ formatId: 'ieee830', systemFeatures: [] }));
        await writeLocalSpec({ analysisId: 'analysis-1', version: 1, formatId: 'ieee830', features: [] });

        await push({});

        expect(lastPayload().inPlace).toBe(true);
        expect(lastPayload().skipAlignment).toBe(true);
        expect(lastPayload().expectedVersion).toBe(1);
    });

    test('--new-version records the results as a new version instead', async () => {
        get.mockResolvedValue(remote({ formatId: 'ieee830', systemFeatures: [] }));
        await writeLocalSpec({ analysisId: 'analysis-1', version: 1, formatId: 'ieee830', features: [] });

        await push({ newVersion: true });

        expect(lastPayload().inPlace).toBe(false);
    });

    test('fails without pushing when there is no local spec', async () => {
        await push({});

        expect(put).not.toHaveBeenCalled();
        expect(process.exitCode).toBe(1);
    });
});

/**
 * The platform owns requirement content (`resultJson`); the CLI owns verification state
 * (`metadata.cliTraceability`). Approvals stamped against stale wording are dropped before upload.
 */
describe('push traceability filtering', () => {
    const localSpec = (functionalRequirements) => ({
        analysisId: 'analysis-1',
        version: 1,
        formatId: 'ieee830',
        features: [{
            name: 'Authentication',
            source: { section: 'systemFeatures', index: 0, kind: 'feature-list' },
            status: 'verified',
            verification_files: ['src/auth.js'],
            functionalRequirements
        }]
    });

    const remoteFeature = (functionalRequirements) => remote({
        formatId: 'ieee830',
        systemFeatures: [{ name: 'Authentication', functionalRequirements }]
    });

    const pushedGroup = () => lastPayload().metadata.cliTraceability.groups[0];

    test('drops stale approval when requirement was edited on the website after the last sync', async () => {
        get.mockResolvedValue(remoteFeature([
            { id: 'R1', description: 'The system shall sign users in via SSO.' }
        ]));
        await writeLocalSpec(localSpec([
            { id: 'R1', description: 'The system shall sign users in.', metadata: { verification_status: 'APPROVED_HUMAN' } }
        ]));

        await push({});

        expect(lastPayload()).not.toHaveProperty('systemFeatures');
        expect(pushedGroup().requirements).toEqual([]);
        expect(lastPayload().metadata.cliTraceability.summary.approved).toBe(0);
    });

    test('records the decision in cliTraceability when the wording still matches', async () => {
        get.mockResolvedValue(remoteFeature(['The system shall sign users in.']));
        await writeLocalSpec(localSpec([
            { id: 'R1', description: 'The system shall sign users in.', metadata: { verification_status: 'APPROVED_HUMAN', verifiedBy: 'ada' } }
        ]));

        await push({});

        expect(pushedGroup().requirements[0]).toEqual({
            id: 'R1',
            description: 'The system shall sign users in.',
            verification_status: 'APPROVED_HUMAN',
            verifiedBy: 'ada'
        });
        expect(lastPayload().metadata.cliTraceability.summary.approved).toBe(1);
    });

    test('does not touch requirements added or removed on the website', async () => {
        get.mockResolvedValue(remoteFeature(['The system shall sign users in.']));
        await writeLocalSpec(localSpec([
            { id: 'R1', description: 'The system shall sign users in.', metadata: { verification_status: 'APPROVED_HUMAN' } },
            { id: 'R2', description: 'The system shall delete accounts.', metadata: { verification_status: 'APPROVED_HUMAN' } }
        ]));

        await push({});

        expect(lastPayload()).not.toHaveProperty('systemFeatures');
        expect(pushedGroup().requirements).toHaveLength(1);
        expect(pushedGroup().requirements[0].id).toBe('R1');
    });

    test('still records group-level status and verification_files in cliTraceability without altering resultJson', async () => {
        get.mockResolvedValue(remoteFeature(['The system shall sign users in.']));
        await writeLocalSpec(localSpec([
            { id: 'R1', description: 'The system shall sign users in.', metadata: { verification_status: 'APPROVED_HUMAN' } }
        ]));

        await push({});

        expect(lastPayload()).not.toHaveProperty('systemFeatures');
        expect(pushedGroup().status).toBe('verified');
        expect(pushedGroup().verification_files).toEqual(['src/auth.js']);
    });
});
