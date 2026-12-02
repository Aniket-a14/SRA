import { describe, test, expect } from '@jest/globals';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { normalizeRequirement } from '../src/lib/spec.js';
import { generate } from '../src/commands/generate.js';
import { verifyTestCoverage } from '../src/commands/check.js';

describe('Phase 1 CLI: deterministic IDs, offline codegen, and strict stub verification', () => {
    test('normalizeRequirement without embedded ID produces identical ID across repeated calls', () => {
        const a = normalizeRequirement('The system shall enforce TLS 1.3.', 'systemFeatures:Security');
        const b = normalizeRequirement('The system shall enforce TLS 1.3.', 'systemFeatures:Security');
        expect(a.id).toBe(b.id);
        expect(a.id).toMatch(/^FR-[A-F0-9]{8}$/);
    });

    test('generate --offline writes deterministic files and detects drift with --check', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-gen-'));
        const prevCwd = process.cwd();
        process.chdir(tmpDir);
        try {
            await fs.writeFile('sra.spec.json', JSON.stringify({
                analysisId: '22222222-2222-4222-8222-222222222222',
                projectTitle: 'CLI Test App',
                formatId: 'ieee830',
                version: 1,
                features: [
                    {
                        id: 'FEAT-1',
                        name: 'Payments',
                        description: 'POST /api/v1/payments creates a payment intent.',
                        functionalRequirements: [
                            { id: 'FR-PAY-1', description: 'Validate webhook HMAC signature.', metadata: { verification_status: 'DRAFT_AI' } }
                        ],
                        source: { section: 'systemFeatures', index: 0, kind: 'feature-list' }
                    }
                ]
            }));

            const genRes = await generate({ offline: true, out: '.sra/generated' });
            expect(genRes.files).toContain('openapi.yaml');
            expect(genRes.files).toContain('tests/sra/requirements.spec.ts');

            const checkPass = await generate({ offline: true, out: '.sra/generated', check: true });
            expect(checkPass.inSync).toBe(true);

            // Simulate user edits causing drift
            await fs.appendFile(path.join(tmpDir, '.sra/generated/openapi.yaml'), '\n# drift\n');
            const checkDrift = await generate({ offline: true, out: '.sra/generated', check: true });
            expect(checkDrift.inSync).toBe(false);
            expect(checkDrift.drifted).toContain('openapi.yaml');
        } finally {
            process.exitCode = 0;
            process.chdir(prevCwd);
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('verifyTestCoverage classifies pending stubs as scaffolded and real assertions as implemented', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-verify-'));
        try {
            await fs.writeFile(path.join(tmpDir, 'pending.spec.ts'), `
// @sra-req FR-1
test.todo("[FR-1] Pending stub - SRA_STUB_PENDING");
`);
            await fs.writeFile(path.join(tmpDir, 'real.spec.ts'), `
// @sra-req FR-2
test('FR-2 implemented', () => {
  expect(1 + 1).toBe(2);
});
`);

            const report = await verifyTestCoverage([
                {
                    name: 'Core',
                    functionalRequirements: [
                        { id: 'FR-1', description: 'One' },
                        { id: 'FR-2', description: 'Two' },
                        { id: 'FR-3', description: 'Three' }
                    ]
                }
            ], [tmpDir]);

            expect(report.implemented).toBe(1);
            expect(report.scaffolded).toBe(1);
            expect(report.untested).toBe(1);
            expect(report.items.find((r) => r.reqId === 'FR-1')?.state).toBe('scaffolded');
            expect(report.items.find((r) => r.reqId === 'FR-2')?.state).toBe('implemented');
            expect(report.items.find((r) => r.reqId === 'FR-3')?.state).toBe('untested');
        } finally {
            fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('verifyTestCoverage scopes assertions strictly per test block without 8-line sliding window bleed', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-scope-verify-'));
        try {
            await fs.writeFile(path.join(tmpDir, 'adjacent.spec.ts'), `
// @sra-req FR-REAL
test('real behavior', () => {
  expect(2 * 2).toBe(4);
});

// @sra-req FR-TODO
test.todo('[FR-TODO] Pending stub');

// @sra-req FR-AFTER-TODO
test('implemented after todo', () => {
  expect('ok').toBe('ok');
});
`);

            const report = await verifyTestCoverage([
                {
                    name: 'Core',
                    functionalRequirements: [
                        { id: 'FR-REAL', description: 'Real' },
                        { id: 'FR-TODO', description: 'Todo' },
                        { id: 'FR-AFTER-TODO', description: 'After' }
                    ]
                }
            ], [tmpDir]);

            const byId = Object.fromEntries(report.items.map((item) => [item.reqId, item.state]));
            expect(byId['FR-REAL']).toBe('implemented');
            expect(byId['FR-TODO']).toBe('scaffolded');
            expect(byId['FR-AFTER-TODO']).toBe('implemented');
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('generate --offline preserves Volere requirement sections using synced fallback descriptor', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-volere-offline-'));
        const prevCwd = process.cwd();
        process.chdir(tmpDir);
        try {
            await fs.writeFile('sra.spec.json', JSON.stringify({
                analysisId: '44444444-4444-4444-8444-444444444444',
                projectTitle: 'Volere Offline App',
                formatId: 'volere',
                version: 1,
                features: [
                    {
                        id: 'FEAT-VOL',
                        name: 'Functional Requirements',
                        functionalRequirements: [
                            { id: 'VOL-1', description: 'Audit every approval transition.' }
                        ],
                        source: { section: 'functionalRequirements', index: null, kind: 'shell-list' }
                    }
                ]
            }));

            const res = await generate({ offline: true, out: '.sra/generated' });
            expect(res.files).toContain('tests/sra/requirements.spec.ts');
            expect(res.files).toContain('tests/sra/requirements.e2e.spec.ts');
            const stub = await fs.readFile(path.join(tmpDir, '.sra/generated/tests/sra/requirements.spec.ts'), 'utf8');
            expect(stub).toContain('@sra-req VOL-1');

            // User implements test while keeping the line-1 SRA banner comment (which itself mentions SRA_STUB_PENDING) -> preserved without --force
            const bannerTest = `${stub.split('\n')[0]}\n// @sra-req VOL-1\ntest('real volere test', () => { expect(1).toBe(1); });\n`;
            await fs.writeFile(path.join(tmpDir, '.sra/generated/tests/sra/requirements.spec.ts'), bannerTest);
            const regen = await generate({ offline: true, out: '.sra/generated' });
            expect(regen.preserved).toContain('tests/sra/requirements.spec.ts');
            expect(await fs.readFile(path.join(tmpDir, '.sra/generated/tests/sra/requirements.spec.ts'), 'utf8')).toBe(bannerTest);

            // generate --check does not report preserved implemented tests as pending-stub drift
            const checkWithUserTest = await generate({ offline: true, out: '.sra/generated', check: true });
            expect(checkWithUserTest.inSync).toBe(true);

            // Unknown --tests target fails cleanly with non-zero exit code
            const badTarget = await generate({ offline: true, tests: 'bogus-framework' });
            expect(badTarget).toBeNull();
            expect(process.exitCode).toBe(1);
            process.exitCode = 0;

            // Requesting a mismatched --analysis ID fails instead of falling back silently
            const mismatch = await generate({ offline: true, analysis: '99999999-9999-4999-8999-999999999999' });
            expect(mismatch).toBeNull();
            expect(process.exitCode).toBe(1);
        } finally {
            process.exitCode = 0;
            process.chdir(prevCwd);
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('verifyTestCoverage ignores expect(...) inside comments and string literals', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-comment-verify-'));
        try {
            await fs.writeFile(path.join(tmpDir, 'commented.spec.ts'), `
// @sra-req FR-CMT
test('empty test mentioning expect(1) in comment and string', () => {
  // expect(1).toBe(1);
  const msg = "expect(true).toBe(true)";
  void msg;
});

// @sra-req FR-URL
test('real test with URL string containing double slash', () => {
  const endpoint = 'https://api.example.com/v1/health';
  expect(endpoint).toContain('https://');
});

describe.skip(
  'skipped suite',
  () => {
  // @sra-req FR-SKIP-SUITE
  test('descendant of skipped suite', () => {
    expect(1).toBe(1);
  });
});

const multiline = \`
// @sra-req FR-TEMPLATE-DECOY
test('text that looks like a test', () => {
  expect(true).toBe(true);
});
\`;
const nested = \`outer \${\`
// @sra-req FR-NESTED-TEMPLATE-DECOY
test('nested fixture', () => { expect(true).toBe(true); });
\`}\`;
const quotes = /['"]/;

/**
 * @sra-req FR-AFTER-SKIP
 */
test('sibling test after closed skipped suite', () => {
  const decoy = '// @sra-req FR-DECOY';
  void decoy;
  expect(2 + 2).toBe(4);
});
`);
            await fs.writeFile(path.join(tmpDir, 'custom.feature'), `Feature: Custom Tags
  @REQ_CUSTOM
  Scenario: Custom token
    Given custom setup
    Then custom holds
  @123 @sra-req 456
  Scenario: Numeric requirement IDs
    Given numeric setup
    Then numeric scenario holds
`);
            const report = await verifyTestCoverage([
                {
                    name: 'Comments',
                    functionalRequirements: [
                        { id: 'FR-CMT', description: 'Check' },
                        { id: 'FR-URL', description: 'URL test' },
                        { id: 'FR-SKIP-SUITE', description: 'Skipped suite' },
                        { id: 'FR-AFTER-SKIP', description: 'Sibling after skip' },
                        { id: 'FR-DECOY', description: 'String decoy tag' },
                        { id: 'FR-TEMPLATE-DECOY', description: 'Multiline fixture decoy tag' },
                        { id: 'FR-NESTED-TEMPLATE-DECOY', description: 'Nested multiline fixture decoy tag' },
                        { id: 'REQ_CUSTOM', description: 'Custom Gherkin token' },
                        { id: '123', description: 'Numeric Gherkin token' },
                        { id: '456', description: 'Numeric @sra-req token' }
                    ]
                }
            ], [tmpDir]);
            const byId = Object.fromEntries(report.items.map((it) => [it.reqId, it.state]));
            expect(byId['FR-CMT']).toBe('scaffolded');
            expect(byId['FR-URL']).toBe('implemented');
            expect(byId['FR-SKIP-SUITE']).toBe('scaffolded');
            expect(byId['FR-AFTER-SKIP']).toBe('implemented');
            expect(byId['FR-DECOY']).toBe('untested');
            expect(byId['FR-TEMPLATE-DECOY']).toBe('untested');
            expect(byId['FR-NESTED-TEMPLATE-DECOY']).toBe('untested');
            expect(byId['REQ_CUSTOM']).toBe('implemented');
            expect(byId['123']).toBe('implemented');
            expect(byId['456']).toBe('implemented');
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('normalizeRequirement preserves Agile story ID/criteria and verifyTestCoverage includes NFR IDs + untouched Gherkin drift', async () => {
        const story = normalizeRequirement({
            id: 'US-1',
            role: 'reviewer',
            action: 'approve baselines',
            benefit: 'contracts stay locked',
            acceptanceCriteria: ['Given IN_REVIEW, approve succeeds']
        }, 'userStories:User Stories', 'US');
        expect(story.id).toBe('US-1');
        expect(story.acceptanceCriteria).toEqual(['Given IN_REVIEW, approve succeeds']);

        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-gherkin-nfr-'));
        const prevCwd = process.cwd();
        process.chdir(tmpDir);
        try {
            const specObj = {
                projectTitle: 'Gherkin Drift App',
                formatId: 'ieee830',
                features: [
                    {
                        id: 'FEAT-1',
                        name: 'Core',
                        functionalRequirements: [{ id: 'FR-1', description: 'Original description.' }]
                    }
                ],
                nonFunctionalRequirements: {
                    securityRequirements: ['NFR-SEC-1: Encrypt all tokens at rest.']
                }
            };
            await fs.writeFile('sra.spec.json', JSON.stringify(specObj));

            await generate({ offline: true, tests: 'gherkin' });
            const initialCheck = await generate({ offline: true, tests: 'gherkin', check: true });
            expect(initialCheck.inSync).toBe(true);

            // Change requirement wording while Gherkin stub is still untouched (SRA_STUB_PENDING in # comment)
            specObj.features[0].functionalRequirements[0].description = 'Updated requirement wording.';
            await fs.writeFile('sra.spec.json', JSON.stringify(specObj));
            const driftedCheck = await generate({ offline: true, tests: 'gherkin', check: true });
            expect(driftedCheck.inSync).toBe(false);
            expect(driftedCheck.drifted).toContain('tests/sra/requirements.feature');

            const cov = await verifyTestCoverage(specObj, [path.join(tmpDir, '.sra/generated')]);
            const byId = Object.fromEntries(cov.items.map((it) => [it.reqId, it.state]));
            expect(byId['FR-1']).toBe('scaffolded');
            expect(byId['NFR-SEC-1']).toBe('scaffolded');

            // Implemented Vitest suite missing a newly added requirement triggers --check drift
            await generate({ offline: true, tests: 'vitest' });
            const vitestPath = path.join(tmpDir, '.sra/generated/tests/sra/requirements.spec.ts');
            await fs.writeFile(vitestPath, '// @sra-req FR-1\ntest("impl fr1", () => { expect(1).toBe(1); });\n// @sra-req NFR-SEC-1\ntest("impl nfr", () => { expect(2).toBe(2); });\n');
            expect((await generate({ offline: true, tests: 'vitest', check: true })).inSync).toBe(true);
            specObj.features[0].functionalRequirements.push({ id: 'FR-2', description: 'Added requirement.' });
            await fs.writeFile('sra.spec.json', JSON.stringify(specObj));
            const addedDrift = await generate({ offline: true, tests: 'vitest', check: true });
            expect(addedDrift.inSync).toBe(false);
            expect(addedDrift.drifted).toContain('tests/sra/requirements.spec.ts');
        } finally {
            process.exitCode = 0;
            process.chdir(prevCwd);
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('generation preserves mixed implemented and pending tests and accepts generated numeric tags during drift checks', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-modified-stubs-'));
        const prevCwd = process.cwd();
        process.chdir(tmpDir);
        try {
            const spec = {
                formatId: 'ieee830',
                projectTitle: 'Contract tests',
                features: [{ name: 'Core', functionalRequirements: [
                    { id: '123', description: 'Check a numeric ID.' },
                    { id: 'FR-2', description: 'Implement a second workflow.' }
                ] }]
            };
            await fs.writeFile('sra.spec.json', JSON.stringify(spec));
            const options = { offline: true, tests: 'vitest,gherkin' };
            await generate(options);
            const jsPath = '.sra/generated/tests/sra/requirements.spec.ts';
            const featurePath = '.sra/generated/tests/sra/requirements.feature';
            const originalJs = await fs.readFile(jsPath, 'utf8');
            const originalFeature = await fs.readFile(featurePath, 'utf8');
            expect(originalFeature).toContain('@123');

            const implementedJs = originalJs.replace(/^ {2}test\.todo\("\[123\][^\n]+$/m,
                '  test.only("Implement 123", () => { expect(1).toBe(1); });');
            expect(implementedJs).toContain('test.todo');
            expect(implementedJs).toContain('test.only');
            await fs.writeFile(jsPath, implementedJs);
            await fs.writeFile(featurePath, originalFeature.replace('    # SRA_STUB_PENDING\n', ''));

            const check = await generate({ ...options, check: true });
            expect(check.inSync).toBe(true);
            expect(check.preserved).toEqual(expect.arrayContaining(['tests/sra/requirements.spec.ts', 'tests/sra/requirements.feature']));
            await generate(options);
            expect(await fs.readFile(jsPath, 'utf8')).toBe(implementedJs);

            await fs.writeFile(jsPath, originalJs);
            spec.features[0].functionalRequirements[1].description = 'Regenerate the untouched second stub.';
            await fs.writeFile('sra.spec.json', JSON.stringify(spec));
            const regenerated = await generate(options);
            expect(regenerated.files).toContain('tests/sra/requirements.spec.ts');
            expect(await fs.readFile(jsPath, 'utf8')).toContain('Regenerate the untouched second stub.');

            const inProgressTest = `${originalJs}\ntest.only(`;
            await fs.writeFile(jsPath, inProgressTest);
            expect((await generate(options)).preserved).toContain('tests/sra/requirements.spec.ts');
            expect(await fs.readFile(jsPath, 'utf8')).toBe(inProgressTest);
        } finally {
            process.exitCode = 0;
            process.chdir(prevCwd);
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });

    test('verifyTestCoverage recognizes tags inside enclosing tests and parameterized test.each cases', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-interior-each-'));
        try {
            await fs.writeFile(path.join(tmpDir, 'interior.spec.ts'), `
test('works inside body', () => {
  // @sra-req FR-INTERIOR
  expect(1).toBe(1);
});

test.skip('skipped interior test', () => {
  // @sra-req FR-SKIP-INTERIOR
  expect(1).toBe(1);
});

// @sra-req FR-OUTSIDE
expect(1).toBe(1);
`);
            await fs.writeFile(path.join(tmpDir, 'each.spec.ts'), `
// @sra-req FR-EACH
test.each([[1], [2]])('parameterized row %s', (value) => {
  expect(value).toBeGreaterThan(0);
});
`);

            const report = await verifyTestCoverage([
                {
                    name: 'Suite',
                    functionalRequirements: [
                        { id: 'FR-INTERIOR', description: 'Interior tag' },
                        { id: 'FR-SKIP-INTERIOR', description: 'Skipped interior tag' },
                        { id: 'FR-OUTSIDE', description: 'Top-level assertion outside test' },
                        { id: 'FR-EACH', description: 'Parameterized each test' }
                    ]
                }
            ], [tmpDir]);

            const stateOf = (id) => report.items.find((r) => r.reqId === id)?.state;
            expect(stateOf('FR-INTERIOR')).toBe('implemented');
            expect(stateOf('FR-SKIP-INTERIOR')).toBe('scaffolded');
            expect(stateOf('FR-OUTSIDE')).toBe('untested');
            expect(stateOf('FR-EACH')).toBe('implemented');
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
