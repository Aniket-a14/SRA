import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dockerfile = readFileSync(
    fileURLToPath(new URL('../../Dockerfile', import.meta.url)),
    'utf8'
);
const dockerIgnore = readFileSync(
    fileURLToPath(new URL('../../../.dockerignore', import.meta.url)),
    'utf8'
);

describe('backend Docker image packaging', () => {
    test('runner stage copies backend workspace dependencies alongside the root pnpm store', () => {
        const runnerStage = dockerfile.split(/^FROM /m).find(section => section.startsWith('node:26.13.1-alpine AS runner'));
        expect(runnerStage).toBeDefined();
        expect(runnerStage).toMatch(/^COPY --from=build --chown=nodejs:nodejs \/app\/node_modules \.\/node_modules$/m);
        expect(runnerStage).toMatch(/^COPY --from=build --chown=nodejs:nodejs \/app\/backend\/node_modules \.\/backend\/node_modules$/m);
    });

    test.each([
        '**/.env*',
        '**/.npmrc',
        '**/g_key.txt',
        '**/*.pem',
        '**/*.tfvars',
        '**/*.tfvars.*',
        '**/*.tfstate*'
    ])('excludes sensitive Docker context pattern %s', pattern => {
        expect(dockerIgnore.split(/\r?\n/)).toContain(pattern);
    });
});
