import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    ieee830,
    iso29148,
    volere,
    agilePrd,
    FORMAT_SPECS,
    SUITE_FORMAT_SPECS,
    ALL_BUILTIN_FORMAT_SPECS,
    SUITE_FORMAT_LIST,
    BUILTIN_SUITE_BLUEPRINTS,
    VALID_SECTION_KINDS,
    VALID_FIELD_KINDS,
    VALID_TABLE_COLUMN_TYPES,
    DOCUMENT_CATEGORIES,
    DEFAULT_FORMAT_ID,
    FORMAT_LIST
} from '../packages/contracts/src/formats.js';
import {
    CANONICAL_PROVIDERS,
    PROVIDER_ALIASES
} from '../packages/contracts/src/providers.js';

const PROVIDER_INPUT_VALUES = Object.freeze([
    ...new Set([...Object.keys(PROVIDER_ALIASES), ...CANONICAL_PROVIDERS])
]);
const FORMAT_IDS = Object.freeze(FORMAT_LIST.map((f) => f.id));

const providersModuleContent = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
export const CANONICAL_PROVIDERS = Object.freeze(${JSON.stringify(CANONICAL_PROVIDERS, null, 4)});

export const PROVIDER_ALIASES = Object.freeze(${JSON.stringify(PROVIDER_ALIASES, null, 4)});

export const PROVIDER_INPUT_VALUES = Object.freeze(${JSON.stringify(PROVIDER_INPUT_VALUES, null, 4)});
`;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');

function toCamelVar(id) {
    return id.replace(/[-_]+([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
}

function stripFrontendFields(spec) {
    return {
        id: spec.id,
        name: spec.name,
        description: spec.description,
        tier: spec.tier,
        ...(spec.category ? { category: spec.category } : {}),
        ...(spec.idPrefix ? { idPrefix: spec.idPrefix } : {}),
        ...(spec.legacyPipeline ? { legacyPipeline: true } : {}),
        coverSubtitle: spec.coverSubtitle,
        requirementModel: spec.requirementModel,
        sections: spec.sections.map((section) => ({
            id: section.id,
            number: section.number,
            title: section.title,
            kind: section.kind,
            ...(section.idPrefix ? { idPrefix: section.idPrefix } : {}),
            ...(section.requirementModel ? { requirementModel: section.requirementModel } : {}),
            ...(section.appendix ? { appendix: true } : {}),
            ...(section.columns ? { columns: section.columns } : {}),
            ...(section.customAttributes ? { customAttributes: section.customAttributes } : {}),
            ...(section.fields
                ? {
                    fields: section.fields.map((f) => ({
                        id: f.id,
                        label: f.label,
                        kind: f.kind
                    }))
                }
                : {})
        }))
    };
}

function unquoteKeys(jsonStr) {
    return jsonStr.replace(/^(\s*)"([a-zA-Z_$][a-zA-Z0-9_$]*)":/gm, '$1$2:');
}

function serializeFrontendSpec(spec) {
    const clean = stripFrontendFields(spec);
    const sections = clean.sections.map((section) => {
        const inlineProps = Object.entries(section)
            .map(([k, v]) => `${k}: ${v && typeof v === 'object' ? unquoteKeys(JSON.stringify(v)).replace(/"([a-zA-Z_$][a-zA-Z0-9_$]*)":/g, '$1:') : JSON.stringify(v)}`)
            .join(', ');
        return `        { ${inlineProps} }`;
    }).join(',\n');

    const topLines = [
        `    id: ${JSON.stringify(clean.id)},`,
        `    name: ${JSON.stringify(clean.name)},`,
        `    description: ${JSON.stringify(clean.description)},`,
        `    tier: ${JSON.stringify(clean.tier)},`,
        ...(clean.category ? [`    category: ${JSON.stringify(clean.category)},`] : []),
        ...(clean.idPrefix ? [`    idPrefix: ${JSON.stringify(clean.idPrefix)},`] : []),
        ...(clean.legacyPipeline ? ['    legacyPipeline: true,'] : []),
        `    coverSubtitle: ${JSON.stringify(clean.coverSubtitle)},`,
        `    requirementModel: ${JSON.stringify(clean.requirementModel)},`,
        `    sections: [\n${sections}\n    ]`
    ];
    return `{\n${topLines.join('\n')}\n}`;
}

const eventsContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${await fs.readFile(path.join(ROOT, 'packages/contracts/src/events.js'), 'utf8')}`;
const pdfContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${await fs.readFile(path.join(ROOT, 'packages/contracts/src/pdf.js'), 'utf8')}`;
const requirementsContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${await fs.readFile(path.join(ROOT, 'packages/contracts/src/requirements.js'), 'utf8')}`;
const codegenContractRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/codegen.js'), 'utf8');
const backendCodegenSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${codegenContractRaw}`;
const cliCodegenSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${codegenContractRaw}`;
const mcpServerRaw = await fs.readFile(path.join(ROOT, 'packages/mcp-server/src/index.js'), 'utf8');
const cliMcpServerSource = `// AUTO-GENERATED from @sra/mcp-server — run "pnpm run contracts:sync" to update.\n${mcpServerRaw}`;
const collabContractRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/collab.js'), 'utf8');
const backendCollabSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${collabContractRaw.replace("from './formats.js';", "from '../formats/index.js';")}`;
const frontendCollabSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${collabContractRaw.replace("from './formats.js';", "from '@/lib/formats';")}`;
const spreadsheetContractRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/spreadsheet.js'), 'utf8');
const spreadsheetContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${spreadsheetContractRaw}`;
const xlsxContractRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/xlsx.js'), 'utf8');
const xlsxContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${xlsxContractRaw}`;
const reqifContractRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/reqif.js'), 'utf8');
const reqifContractSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${reqifContractRaw}`;
const generatedFrom = async (name) => `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${await fs.readFile(path.join(ROOT, `packages/contracts/src/${name}`), 'utf8')}`;
const xmlContractSource = await generatedFrom('xml.js');
const sheetContractSource = await generatedFrom('sheet.js');
const formatsRaw = await fs.readFile(path.join(ROOT, 'packages/contracts/src/formats.js'), 'utf8');
const backendContractsFormatsSource = `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\n${formatsRaw}`;

const STRIPPED_FORMAT_SPECS = Object.fromEntries(
    Object.entries(ALL_BUILTIN_FORMAT_SPECS).map(([id, spec]) => [id, stripFrontendFields(spec)])
);
const STRIPPED_SUITE_SPECS = Object.fromEntries(
    Object.entries(SUITE_FORMAT_SPECS).map(([id, spec]) => [id, stripFrontendFields(spec)])
);

const frontendSuiteExports = Object.entries(SUITE_FORMAT_SPECS)
    .map(([id, spec]) => `export const ${toCamelVar(id)}: FormatSpec = ${serializeFrontendSpec(spec)};`)
    .join('\n\n');

const frontendSuiteRegistryLines = Object.keys(SUITE_FORMAT_SPECS)
    .map((id) => {
        const varName = toCamelVar(id);
        return varName === id ? `    ${varName},` : `    ${JSON.stringify(id)}: ${varName},`;
    })
    .join('\n');

const TARGETS = [
    {
        file: path.join(ROOT, 'backend/src/formats/specs/ieee830.js'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nexport const ieee830 = ${JSON.stringify(ieee830, null, 4)};\n`
    },
    {
        file: path.join(ROOT, 'backend/src/formats/specs/iso29148.js'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nexport const iso29148 = ${JSON.stringify(iso29148, null, 4)};\n`
    },
    {
        file: path.join(ROOT, 'backend/src/formats/specs/volere.js'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nexport const volere = ${JSON.stringify(volere, null, 4)};\n`
    },
    {
        file: path.join(ROOT, 'backend/src/formats/specs/agilePrd.js'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nexport const agilePrd = ${JSON.stringify(agilePrd, null, 4)};\n`
    },
    {
        file: path.join(ROOT, 'backend/src/formats/specs/contractsFormats.js'),
        content: backendContractsFormatsSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/formats/specs.ts'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nimport type { FormatSpec, SuiteBlueprint } from "./types";\n\nexport const ieee830: FormatSpec = ${serializeFrontendSpec(ieee830)};\n\nexport const iso29148: FormatSpec = ${serializeFrontendSpec(iso29148)};\n\nexport const volere: FormatSpec = ${serializeFrontendSpec(volere)};\n\nexport const agilePrd: FormatSpec = ${serializeFrontendSpec(agilePrd)};\n\n${frontendSuiteExports}\n\nexport const SUITE_FORMAT_SPECS: Record<string, FormatSpec> = {\n${frontendSuiteRegistryLines}\n};\n\nexport const BUILTIN_SUITE_BLUEPRINTS: SuiteBlueprint[] = ${JSON.stringify(BUILTIN_SUITE_BLUEPRINTS, null, 4)};\n`
    },
    {
        file: path.join(ROOT, 'cli/src/lib/fallbackFormats.js'),
        content: `// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.\nexport const DEFAULT_FORMAT_ID = ${JSON.stringify(DEFAULT_FORMAT_ID)};\n\nexport const FORMAT_IDS = Object.freeze(${JSON.stringify(FORMAT_IDS)});\n\nexport const FALLBACK_FORMATS = Object.freeze(${JSON.stringify(FORMAT_LIST, null, 4)});\n\nexport const FALLBACK_SUITE_FORMATS = Object.freeze(${JSON.stringify(SUITE_FORMAT_LIST, null, 4)});\n\nexport const FALLBACK_SUITE_BLUEPRINTS = Object.freeze(${JSON.stringify(BUILTIN_SUITE_BLUEPRINTS, null, 4)});\n\nexport const FALLBACK_FORMAT_SPECS = Object.freeze(${JSON.stringify(STRIPPED_FORMAT_SPECS, null, 4)});\n\nexport const FALLBACK_SUITE_SPECS = Object.freeze(${JSON.stringify(STRIPPED_SUITE_SPECS, null, 4)});\n`
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/spreadsheet.js'),
        content: spreadsheetContractSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/contracts/spreadsheet.js'),
        content: spreadsheetContractSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/spreadsheet.js'),
        content: spreadsheetContractSource
    },
    {
        file: path.join(ROOT, 'backend/src/services/providers/constants.js'),
        content: providersModuleContent
    },
    {
        file: path.join(ROOT, 'cli/src/lib/fallbackProviders.js'),
        content: providersModuleContent
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/events.js'),
        content: eventsContractSource
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/pdf.js'),
        content: pdfContractSource
    },
    {
        file: path.join(ROOT, 'services/pdf-renderer/src/contracts/pdf.js'),
        content: pdfContractSource
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/collab.js'),
        content: backendCollabSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/contracts/collab.js'),
        content: frontendCollabSource
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/requirements.js'),
        content: requirementsContractSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/contracts/requirements.js'),
        content: requirementsContractSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/requirements.js'),
        content: requirementsContractSource
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/codegen.js'),
        content: backendCodegenSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/codegen.js'),
        content: cliCodegenSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/mcpServer.js'),
        content: cliMcpServerSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/spreadsheet.js'),
        content: spreadsheetContractSource
    },
    ...['backend/src/contracts', 'frontend/lib/contracts', 'cli/src/lib/contracts'].flatMap((dir) => [
        { file: path.join(ROOT, dir, 'xml.js'), content: xmlContractSource },
        { file: path.join(ROOT, dir, 'sheet.js'), content: sheetContractSource }
    ]),
    {
        file: path.join(ROOT, 'backend/src/contracts/xlsx.js'),
        content: xlsxContractSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/contracts/xlsx.js'),
        content: xlsxContractSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/xlsx.js'),
        content: xlsxContractSource
    },
    {
        file: path.join(ROOT, 'backend/src/contracts/reqif.js'),
        content: reqifContractSource
    },
    {
        file: path.join(ROOT, 'frontend/lib/contracts/reqif.js'),
        content: reqifContractSource
    },
    {
        file: path.join(ROOT, 'cli/src/lib/contracts/reqif.js'),
        content: reqifContractSource
    }
];

let drifted = [];
for (const { file, content } of TARGETS) {
    const existing = await fs.readFile(file, 'utf8').catch(() => null);
    if (existing !== content) {
        drifted.push(path.relative(ROOT, file));
        if (!checkOnly) {
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, content, 'utf8');
        }
    }
}

if (checkOnly) {
    if (drifted.length > 0) {
        console.error(`Contract drift detected in:\n- ${drifted.join('\n- ')}\nRun "pnpm run contracts:sync" to synchronize.`);
        process.exit(1);
    }
    console.log('All contracts are synchronized with @sra/contracts.');
} else {
    console.log(drifted.length > 0
        ? `Synchronized ${drifted.length} file(s):\n- ${drifted.join('\n- ')}`
        : 'All contract files already up to date.');
}
