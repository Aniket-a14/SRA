import { load as loadYaml } from 'js-yaml';
import { getFormat, resolveFormatId } from '../../formats/index.js';
import { generateContractsBundle } from '../../contracts/codegen.js';
import { extractCanonicalRequirements } from '../../contracts/requirements.js';

export const ALLOWED_CONTRACT_TYPES = Object.freeze([
    'all',
    'openapi',
    'schema',
    'prisma',
    'sql',
    'tests',
    'vitest',
    'playwright',
    'gherkin'
]);

/**
 * Deterministically generate OpenAPI 3.1, Prisma/SQL drafts, and test stubs
 * for a persisted Analysis record, validating YAML syntax with js-yaml.
 *
 * @param {object} analysis
 * @param {string|string[]} [type='all']
 */
export function buildContractsForAnalysis(analysis, type = 'all') {
    const doc = analysis?.resultJson || {};
    const formatId = resolveFormatId(doc);
    const formatSpec = getFormat(formatId);
    const types = Array.isArray(type)
        ? type
        : String(type || 'all').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

    const bundle = generateContractsBundle({
        doc,
        formatSpec,
        analysisMeta: {
            id: analysis?.id || null,
            title: analysis?.title || doc?.projectTitle || null,
            version: analysis?.version || 1
        },
        types: types.length > 0 ? types : ['all']
    });

    const openApiFile = bundle.files.find((f) => f.kind === 'openapi');
    if (openApiFile) {
        loadYaml(openApiFile.content);
    }

    return {
        analysisId: analysis?.id || null,
        formatId,
        version: analysis?.version || 1,
        requirements: extractCanonicalRequirements(doc, formatSpec),
        ...bundle
    };
}
