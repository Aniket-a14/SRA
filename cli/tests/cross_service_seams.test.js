import { jest, describe, test, expect, beforeEach, afterAll } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const mockGet = jest.fn();
const mockPut = jest.fn();
const mockSave = jest.fn();
const mockLoad = jest.fn();
const mockSync = jest.fn();

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get: mockGet, put: mockPut, post: jest.fn(), delete: jest.fn(), stream: jest.fn() },
    DEFAULT_BACKEND_URL: 'https://sra-backend-six.vercel.app',
    normalizeBackendUrl: (url) => typeof url === 'string' ? url.trim().replace(/\/+$/, '').replace(/\/api$/i, '') : url,
    describeError: (error) => {
        const data = error?.response?.data;
        if (data?.details?.[0]?.message) {
            const first = data.details[0];
            const prefix = Array.isArray(first.path) && first.path.length > 0 ? `${first.path.join('.')}: ` : '';
            return `${prefix}${first.message}`;
        }
        return data?.message || data?.error || error?.message || 'err';
    }
}));

jest.unstable_mockModule('../src/config/config-manager.js', () => ({
    configManager: { load: mockLoad, save: mockSave }
}));

jest.unstable_mockModule('../src/commands/sync.js', () => ({
    sync: mockSync
}));

jest.unstable_mockModule('../src/utils/logger.js', () => ({
    logger: {
        setJsonMode: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
        success: jest.fn(),
        debug: jest.fn(),
        json: jest.fn(),
        raw: jest.fn(),
        startSpinner: jest.fn(),
        updateSpinner: jest.fn(),
        stopSpinner: jest.fn()
    }
}));

const { init } = await import('../src/commands/init.js');
const { push } = await import('../src/commands/push.js');
const { findGitRoot } = await import('../src/commands/hook.js');
const { normalizeBackendUrl } = await import('../src/lib/url.js');

const originalCwd = process.cwd();
let workdir;

beforeEach(async () => {
    workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-seams-'));
    process.chdir(workdir);
    jest.clearAllMocks();
    process.exitCode = 0;
});

afterAll(() => {
    process.chdir(originalCwd);
    process.exitCode = 0;
});

describe('CLI cross-service seams', () => {
    test('normalizeBackendUrl strips trailing slashes and /api suffix', () => {
        expect(normalizeBackendUrl('https://api.example.com/api/')).toBe('https://api.example.com');
        expect(normalizeBackendUrl('http://localhost:8080/')).toBe('http://localhost:8080');
        expect(normalizeBackendUrl('http://localhost:8080/API')).toBe('http://localhost:8080');
    });

    test('init --backend-url forwards baseURL to /api/auth/me before saving', async () => {
        mockLoad.mockResolvedValue({ token: 'sra_live_abc', backendUrl: 'https://old.example.com' });
        mockGet.mockResolvedValue({ id: 'u1', email: 'dev@example.com' });
        mockSync.mockResolvedValue({});

        await init({ backendUrl: 'http://localhost:8080/api/', analysis: 'analysis-99' });

        expect(mockGet).toHaveBeenCalledWith('/api/auth/me', { baseURL: 'http://localhost:8080' });
        expect(mockSave).toHaveBeenCalledWith({
            backendUrl: 'http://localhost:8080',
            analysisId: 'analysis-99',
            projectId: null
        });
        expect(process.exitCode).toBe(0);
    });

    test('push --new-version updates sra.config.json and sra.spec.json when server creates a new version', async () => {
        mockLoad.mockResolvedValue({ analysisId: 'analysis-v1' });
        mockGet.mockResolvedValue({
            data: {
                id: 'analysis-v1',
                version: 1,
                resultJson: {
                    formatId: 'ieee830',
                    systemFeatures: [{ name: 'Auth', functionalRequirements: ['The system shall auth.'] }]
                }
            }
        });
        mockPut.mockResolvedValue({ data: { id: 'analysis-v2', version: 2 } });

        await fs.writeFile(path.join(workdir, 'sra.spec.json'), JSON.stringify({
            analysisId: 'analysis-v1',
            version: 1,
            formatId: 'ieee830',
            features: [{
                id: 'F1',
                name: 'Auth',
                status: 'verified',
                verification_files: ['src/auth.js'],
                functionalRequirements: ['The system shall auth.'],
                source: { section: 'systemFeatures', index: 0, kind: 'feature-list' }
            }]
        }));

        await push({ newVersion: true });

        expect(mockSave).toHaveBeenCalledWith({ analysisId: 'analysis-v2' });
        const updatedSpec = JSON.parse(await fs.readFile(path.join(workdir, 'sra.spec.json'), 'utf8'));
        expect(updatedSpec.analysisId).toBe('analysis-v2');
        expect(updatedSpec.version).toBe(2);
    });

    test('findGitRoot resolves gitdir from a .git worktree pointer file', async () => {
        const realGitDir = path.join(workdir, '.real-git', 'worktrees', 'wt-1');
        await fs.mkdir(realGitDir, { recursive: true });
        await fs.writeFile(path.join(workdir, '.git'), 'gitdir: .real-git/worktrees/wt-1\n');

        const found = await findGitRoot(workdir);
        expect(found).toBe(path.resolve(realGitDir));
    });
});
