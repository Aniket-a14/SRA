import fs from 'fs/promises';
import path from 'path';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';
import { readSpec, SPEC_FILE } from '../lib/spec.js';
import { fetchFormatSpec, getFallbackFormatSpec } from '../lib/formats.js';
import { generateContractsBundle } from '../lib/contracts/codegen.js';

export const DEFAULT_GENERATED_DIR = '.sra/generated';

const ALLOWED_CONTRACT_PATHS = new Set([
    'openapi.yaml',
    'schema.draft.prisma',
    'schema.draft.sql',
    'tests/sra/requirements.spec.ts',
    'tests/sra/requirements.e2e.spec.ts',
    'tests/sra/requirements.feature'
]);
const TEST_FILE_KINDS = new Set(['vitest', 'playwright', 'gherkin']);
const PENDING_TEST_RE = /(SRA_STUB_PENDING|\btest\.todo\s*\(|\btest\.fixme\s*\(|\bit\.todo\s*\(|\bit\.skip\s*\(|\btest\.skip\s*\(|@todo\b|@skip\b)/;

function hasUserImplementedTests(existingContent) {
    if (typeof existingContent !== 'string') return false;
    const executableLines = existingContent
        .split(/\r?\n/)
        .filter((line) => {
            const trimmed = line.trim();
            return trimmed && !trimmed.startsWith('//') && !trimmed.startsWith('#') && !trimmed.startsWith('/*') && !trimmed.startsWith('*');
        })
        .join('\n');
    if (!PENDING_TEST_RE.test(executableLines)) {
        return true;
    }
    return /\b(?:test|it)\s*\(/.test(executableLines);
}

async function resolveConfinedOutputPath(outDir, rawRelPath, { createDirs = false } = {}) {
    const relPath = String(rawRelPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!ALLOWED_CONTRACT_PATHS.has(relPath)) {
        throw new Error(`Refusing unexpected contract artifact path "${rawRelPath}"`);
    }
    const targetPath = path.resolve(outDir, relPath);
    const outPrefix = outDir.endsWith(path.sep) ? outDir : `${outDir}${path.sep}`;
    if (targetPath !== outDir && !targetPath.startsWith(outPrefix)) {
        throw new Error(`Refusing contract path outside output directory: "${rawRelPath}"`);
    }
    const existingOutStat = await fs.lstat(outDir).catch(() => null);
    if (existingOutStat && existingOutStat.isSymbolicLink()) {
        throw new Error(`Refusing symbolic link output directory: "${outDir}"`);
    }
    const realOut = await fs.realpath(outDir).catch(() => outDir);
    const realPrefix = realOut.endsWith(path.sep) ? realOut : `${realOut}${path.sep}`;
    const segments = relPath.split('/');
    let probe = outDir;
    for (const seg of segments) {
        probe = path.join(probe, seg);
        const st = await fs.lstat(probe).catch(() => null);
        if (st) {
            if (st.isSymbolicLink()) {
                throw new Error(`Refusing symbolic link inside generated output path: "${relPath}"`);
            }
            const realProbe = await fs.realpath(probe).catch(() => null);
            if (realProbe && realProbe !== realOut && !realProbe.startsWith(realPrefix)) {
                throw new Error(`Refusing escaped symlink output directory for "${relPath}"`);
            }
        }
    }
    if (createDirs) {
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
    }
    const parentReal = await fs.realpath(path.dirname(targetPath)).catch(() => null);
    if (parentReal && parentReal !== realOut && !parentReal.startsWith(realPrefix)) {
        throw new Error(`Refusing escaped symlink output directory for "${relPath}"`);
    }
    return { relPath, targetPath };
}

const VALID_TEST_TARGETS = new Set(['all', 'tests', 'vitest', 'playwright', 'gherkin']);

function resolveSelectedTypes(options) {
    const types = [];
    if (options.openapi) types.push('openapi');
    if (options.schema) types.push('schema');
    if (options.tests) {
        const raw = typeof options.tests === 'string' ? options.tests : 'tests';
        raw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).forEach((t) => {
            if (!VALID_TEST_TARGETS.has(t)) {
                throw new Error(`Unknown --tests target "${t}". Valid targets: vitest, playwright, gherkin, tests.`);
            }
            types.push(t);
        });
    }
    return types.length > 0 ? types : ['all'];
}

function specToDocFallback(spec) {
    const doc = {
        projectTitle: spec.projectTitle,
        formatId: spec.formatId,
        introduction: spec.introduction || {},
        overallDescription: spec.overallDescription || {},
        externalInterfaceRequirements: spec.externalInterfaceRequirements || {},
        nonFunctionalRequirements: spec.nonFunctionalRequirements || {},
        otherRequirements: spec.otherRequirements || []
    };
    for (const feature of spec.features || []) {
        const sectionId = feature.source?.section || 'systemFeatures';
        if (feature.source?.kind === 'feature-list' || !feature.source?.kind) {
            if (!Array.isArray(doc[sectionId])) doc[sectionId] = [];
            doc[sectionId].push({
                id: feature.id,
                name: feature.name,
                description: feature.description,
                functionalRequirements: feature.functionalRequirements || []
            });
        } else {
            doc[sectionId] = feature.functionalRequirements || [];
        }
    }
    return doc;
}

/**
 * Generate deterministic OpenAPI, Prisma/SQL drafts, and test scaffolds from an SRA spec.
 *
 * @param {{
 *   analysis?: string,
 *   out?: string,
 *   openapi?: boolean,
 *   schema?: boolean,
 *   tests?: string|boolean,
 *   check?: boolean,
 *   dryRun?: boolean,
 *   offline?: boolean,
 *   json?: boolean
 * }} [options]
 */
export async function generate(options = {}) {
    if (options.json !== undefined) logger.setJsonMode(options.json);

    const outDir = path.resolve(options.out || DEFAULT_GENERATED_DIR);
    let types;
    try {
        types = resolveSelectedTypes(options);
    } catch (targetErr) {
        logger.error('Invalid contract generation options', targetErr.message);
        process.exitCode = 1;
        return null;
    }
    let bundle = null;

    let remoteFetchError = null;
    if (!options.offline) {
        const config = await configManager.load();
        const analysisId = options.analysis || config.analysisId;
        if (analysisId && config.token) {
            try {
                const res = await api.get(`/api/analyze/${analysisId}/contracts?type=${encodeURIComponent(types.join(','))}`);
                bundle = res?.data || res;
            } catch (error) {
                remoteFetchError = error;
                logger.debug(`Remote contract fetch fell back to local spec: ${describeError(error)}`);
            }
        }
    }

    if (!bundle) {
        let localSpec;
        try {
            localSpec = await readSpec();
        } catch (error) {
            logger.error(
                error.code === 'ENOENT'
                    ? `${SPEC_FILE} not found. Run "sra sync" or link an analysis with "sra init".`
                    : `Could not read ${SPEC_FILE}`,
                error.message
            );
            process.exitCode = 1;
            return null;
        }
        if (options.analysis && localSpec.analysisId && localSpec.analysisId !== options.analysis) {
            logger.error(
                `Could not generate contracts for analysis ${options.analysis}`,
                remoteFetchError
                    ? `${describeError(remoteFetchError)} (and local ${SPEC_FILE} belongs to ${localSpec.analysisId})`
                    : `Local ${SPEC_FILE} belongs to analysis ${localSpec.analysisId}, not ${options.analysis}`
            );
            process.exitCode = 1;
            return null;
        }
        const doc = specToDocFallback(localSpec);
        const formatSpec = options.offline
            ? getFallbackFormatSpec(localSpec.formatId)
            : ((await fetchFormatSpec(localSpec.formatId)) || getFallbackFormatSpec(localSpec.formatId));
        bundle = {
            analysisId: localSpec.analysisId,
            formatId: localSpec.formatId,
            version: localSpec.version,
            ...generateContractsBundle({
                doc,
                formatSpec,
                analysisMeta: { id: localSpec.analysisId, title: localSpec.projectTitle, version: localSpec.version },
                types
            })
        };
    }

    const files = bundle.files || [];
    const drifted = [];
    const written = [];
    const preserved = [];

    for (const file of files) {
        let resolved;
        try {
            resolved = await resolveConfinedOutputPath(outDir, file.path, {
                createDirs: !options.check && !options.dryRun
            });
        } catch (pathErr) {
            logger.error('Unsafe generated artifact path rejected', pathErr.message);
            process.exitCode = 1;
            return null;
        }
        const { relPath, targetPath } = resolved;
        let existing = null;
        try {
            existing = await fs.readFile(targetPath, 'utf8');
        } catch (readErr) {
            if (readErr?.code !== 'ENOENT') {
                logger.error(`Could not read existing generated artifact ${relPath}`, readErr.message);
                process.exitCode = 1;
                return null;
            }
        }
        const isPreservedUserTest = !options.force && TEST_FILE_KINDS.has(file.kind) && existing !== null && hasUserImplementedTests(existing);
        if (options.check) {
            if (isPreservedUserTest) {
                preserved.push(relPath);
                continue;
            }
            if (existing !== file.content) drifted.push(relPath);
            continue;
        }
        if (isPreservedUserTest) {
            preserved.push(relPath);
            logger.info(`Preserved implemented test file ${relPath} (pass --force to overwrite)`);
            continue;
        }
        if (!options.dryRun) {
            await fs.mkdir(path.dirname(targetPath), { recursive: true });
            await fs.writeFile(targetPath, file.content, 'utf8');
        }
        written.push(relPath);
    }

    if (options.check) {
        if (drifted.length > 0) {
            logger.error(`Generated contract drift detected in ${drifted.length} file(s): ${drifted.join(', ')}`);
            process.exitCode = 1;
        } else {
            logger.success(`All ${files.length} generated contract file(s) match the specification.`);
        }
        if (options.json) {
            logger.json({ inSync: drifted.length === 0, drifted, preserved, totalFiles: files.length, outDir });
        }
        return { inSync: drifted.length === 0, drifted, preserved };
    }

    logger.success(`${options.dryRun ? 'Previewed' : 'Generated'} ${written.length} deterministic contract file(s) in ${path.relative(process.cwd(), outDir) || '.'}`);
    if (options.json) {
        logger.json({ outDir, files: written, preserved, summary: bundle.summary });
    }
    return { outDir, files: written, preserved, summary: bundle.summary };
}
