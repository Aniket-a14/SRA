// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
/**
 * Deterministic Contract & Test Scaffold Generators (@sra/contracts).
 *
 * Pure ES module (no external dependencies) producing reproducible OpenAPI 3.1 YAML,
 * Prisma/SQL draft proposals, and Vitest/Playwright/Gherkin test skeletons from any
 * canonical SRA specification document without hallucinating unverified semantics.
 */

import { extractCanonicalRequirements, deterministicReqId, fnv1aHex } from './requirements.js';

const cleanSingleLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
const cleanCommentId = (value) => String(value ?? 'REQ').replace(/[^A-Za-z0-9._-]/g, '-');
const RESERVED_SCHEMA_FIELDS = new Set(['id', 'created_at', 'updated_at', 'createdat', 'updatedat']);

const ENDPOINT_PATTERN = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/\S+)/g;
const VALID_PATH_TOKEN_RE = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/{}-]*$/;
const VALID_PERCENT_ESCAPE_RE = /%(?![0-9A-Fa-f]{2})/;
const PRISMA_STOP_WORDS = new Set([
    'api', 'http', 'https', 'json', 'yaml', 'jwt', 'oauth', 'rbac', 'srs', 'ieee', 'iso',
    'volere', 'agile', 'prd', 'crud', 'rest', 'grpc', 'sql', 'pdf', 'docx', 'ui', 'ux',
    'sla', 'kpi', 'tls', 'ssl', 'cors', 'csrf', 'xss', 'pii', 'gdpr', 'cli', 'mcp', 'sse'
]);

const sortObjectDeep = (value) => {
    if (Array.isArray(value)) return value.map(sortObjectDeep);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
        Object.keys(value)
            .sort((a, b) => a.localeCompare(b))
            .map((k) => [k, sortObjectDeep(value[k])])
    );
};

const formatYamlScalar = (val) => {
    if (val === null || val === undefined) return 'null';
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    const str = String(val);
    if (str === '') return '""';
    if (/^[A-Za-z_][A-Za-z0-9_./:-]*$/.test(str) && !/:(\s|$)/.test(str) && !/^(true|false|null|yes|no|on|off)$/i.test(str)) {
        return str;
    }
    return JSON.stringify(str);
};

/**
 * Deterministic sorted YAML serializer for plain OpenAPI JSON objects.
 *
 * @param {unknown} value
 * @param {number} [indent]
 * @returns {string}
 */
export function toDeterministicYaml(value, indent = 0) {
    const pad = '  '.repeat(indent);
    if (Array.isArray(value)) {
        if (value.length === 0) return '[]';
        return value.map((item) => {
            if (item && typeof item === 'object' && (!Array.isArray(item) || item.length > 0)) {
                const nested = toDeterministicYaml(item, indent + 1);
                const lines = nested.split('\n');
                return `${pad}- ${lines[0].trimStart()}${lines.length > 1 ? `\n${lines.slice(1).join('\n')}` : ''}`;
            }
            return `${pad}- ${formatYamlScalar(item)}`;
        }).join('\n');
    }

    if (value && typeof value === 'object') {
        const keys = Object.keys(value).sort((a, b) => a.localeCompare(b));
        if (keys.length === 0) return '{}';
        return keys.map((key) => {
            const v = value[key];
            const safeKey = (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) && !/^(true|false|null|yes|no|on|off)$/i.test(key))
                ? key
                : JSON.stringify(key);
            if (v && typeof v === 'object') {
                if (Array.isArray(v) && v.length === 0) return `${pad}${safeKey}: []`;
                if (!Array.isArray(v) && Object.keys(v).length === 0) return `${pad}${safeKey}: {}`;
                return `${pad}${safeKey}:\n${toDeterministicYaml(v, indent + 1)}`;
            }
            return `${pad}${safeKey}: ${formatYamlScalar(v)}`;
        }).join('\n');
    }

    return `${pad}${formatYamlScalar(value)}`;
}

const slugify = (text, max = 48) => String(text || 'item')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, max) || 'item';

const pascalCase = (text) => String(text || 'Entity')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('') || 'Entity';

function extractExplicitEndpoints(doc, requirements) {
    const endpoints = [];
    const seen = new Set();

    const scanText = (text, reqId, sourceLabel) => {
        if (typeof text !== 'string' || !text.trim()) return;
        ENDPOINT_PATTERN.lastIndex = 0;
        let match;
        while ((match = ENDPOINT_PATTERN.exec(text)) !== null) {
            const method = match[1].toLowerCase();
            const rawToken = match[2].replace(/[.,;:!'*=)]+$/, '');
            if (!VALID_PATH_TOKEN_RE.test(rawToken) || VALID_PERCENT_ESCAPE_RE.test(rawToken)) {
                continue;
            }
            const rawPath = rawToken.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
            const key = `${method} ${rawPath} ${reqId}`;
            if (seen.has(key)) continue;
            seen.add(key);
            endpoints.push({ method, path: rawPath, reqId, sourceLabel, summary: text.slice(0, 140) });
        }
    };

    for (const req of requirements) {
        scanText(req.text, req.reqId, req.groupName || req.sectionTitle);
    }

    const interfaceBuckets = [
        doc?.externalInterfaceRequirements,
        doc?.specificRequirements
    ];
    for (const bucket of interfaceBuckets) {
        if (!bucket || typeof bucket !== 'object') continue;
        for (const [k, v] of Object.entries(bucket)) {
            if (typeof v === 'string') {
                scanText(v, deterministicReqId('IF', v, k), `interfaces.${k}`);
            }
        }
    }

    return endpoints.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

/**
 * Generate deterministic OpenAPI 3.1.0 specification YAML from explicit endpoints in an SRS.
 */
export function generateOpenApiContract({ doc, formatSpec = null, analysisMeta = {} }) {
    const requirements = extractCanonicalRequirements(doc, formatSpec);
    const endpoints = extractExplicitEndpoints(doc, requirements);
    const title = String(doc?.projectTitle || analysisMeta?.title || 'SRA Specification API').trim();
    const version = String(analysisMeta?.version ? `1.0.${analysisMeta.version}` : '1.0.0');

    const paths = {};
    const shapeToPath = new Map();
    const operations = new Map();
    const reqIds = new Set();
    for (const ep of endpoints) {
        reqIds.add(ep.reqId);
        const shapeKey = ep.path.replace(/\{[A-Za-z0-9_-]+\}/g, '{}');
        const canonicalPath = shapeToPath.get(shapeKey) || ep.path;
        if (!shapeToPath.has(shapeKey)) shapeToPath.set(shapeKey, canonicalPath);
        const operationKey = `${ep.method} ${canonicalPath}`;
        if (!operations.has(operationKey)) {
            operations.set(operationKey, { method: ep.method, canonicalPath, endpoints: [] });
        }
        operations.get(operationKey).endpoints.push(ep);
    }

    for (const { method, canonicalPath, endpoints: declarations } of operations.values()) {
        if (!paths[canonicalPath]) paths[canonicalPath] = {};
        const paramNames = [...new Set([...canonicalPath.matchAll(/\{([A-Za-z0-9_-]+)\}/g)].map((m) => m[1]))];
        const opSuffix = fnv1aHex(`${method}:${canonicalPath}`).slice(0, 6).toLowerCase();
        const operationReqIds = [...new Set(declarations.map((ep) => ep.reqId))];
        const operation = {
            operationId: `${method}_${slugify(canonicalPath, 34)}_${opSuffix}`,
            summary: [...new Set(declarations.map((ep) => ep.summary))].join(' | '),
            tags: [...new Set(declarations.map((ep) => ep.sourceLabel || 'api'))],
            // Keep the original scalar extension for consumers of single-ID operations.
            'x-sra-req-id': operationReqIds[0],
            ...(operationReqIds.length > 1 ? { 'x-sra-req-ids': operationReqIds } : {}),
            'x-sra-source': 'declared',
            responses: {
                200: { description: `Successful response for ${operationReqIds.join(', ')}` },
                400: { description: 'Validation error' },
                401: { description: 'Authentication required' }
            }
        };
        if (paramNames.length > 0) {
            operation.parameters = paramNames.sort().map((name) => ({
                in: 'path',
                name,
                required: true,
                schema: { type: 'string' }
            }));
        }
        paths[canonicalPath][method] = operation;
    }

    const pendingInterfaces = requirements
        .filter((r) => /\b(?:interface|interfaces|api|endpoint|endpoints|webhook|webhooks|sync|auth)\b/i.test(`${r.sectionId} ${r.text}`) && !reqIds.has(r.reqId))
        .map((r) => ({ reqId: r.reqId, summary: r.text.slice(0, 120) }));

    const specObject = sortObjectDeep({
        openapi: '3.1.0',
        info: {
            title,
            version,
            description: 'Deterministically generated OpenAPI 3.1 scaffold from SRA specification.',
            'x-sra-analysis-id': analysisMeta?.id || null,
            'x-sra-format': doc?.formatId || formatSpec?.id || 'ieee830'
        },
        paths,
        components: {
            schemas: {
                ErrorResponse: {
                    type: 'object',
                    required: ['success', 'message'],
                    properties: {
                        success: { type: 'boolean' },
                        message: { type: 'string' },
                        code: { type: 'string' }
                    }
                }
            }
        },
        ...(pendingInterfaces.length > 0 ? { 'x-sra-pending-endpoints': pendingInterfaces } : {})
    });

    const header = [
        '# Deterministically generated by SRA v5.0 codegen. Do not add timestamps.',
        '# Declared endpoints are parsed verbatim from specification interface/feature requirements.'
    ].join('\n');

    return {
        path: 'openapi.yaml',
        kind: 'openapi',
        content: `${header}\n${toDeterministicYaml(specObject)}\n`,
        reqIds: [...reqIds]
    };
}

function extractCandidateEntities(doc, requirements) {
    const entities = new Map();

    const addEntity = (rawName, reqId = null, fields = []) => {
        const baseName = pascalCase(String(rawName || '').replace(/\b(entity|table|model)\b$/i, '').trim() || rawName);
        if (!baseName || baseName.length < 3 || PRISMA_STOP_WORDS.has(baseName.toLowerCase())) return;
        const existing = entities.get(baseName) || { name: baseName, reqIds: new Set(), fields: new Set() };
        if (reqId) existing.reqIds.add(reqId);
        fields.forEach((f) => existing.fields.add(f));
        entities.set(baseName, existing);
    };

    const glossary = doc?.glossary || doc?.namingConventions || [];
    if (Array.isArray(glossary)) {
        for (const entry of glossary) {
            const term = typeof entry === 'string' ? entry.split(/[:-]/)[0].trim() : String(entry?.term || entry?.name || '').trim();
            if (term && /\b(entity|table|model|record)\b/i.test(term)) {
                addEntity(term, null);
            }
        }
    }

    const explicitDeclRe = /\b(?:Model|Entity|Table)\s*:\s*([A-Za-z][A-Za-z0-9_]{2,32})(?:\s*\(([^)]+)\))?/gi;
    for (const req of requirements) {
        explicitDeclRe.lastIndex = 0;
        let match;
        while ((match = explicitDeclRe.exec(req.text)) !== null) {
            const rawFields = match[2]
                ? match[2]
                    .split(',')
                    .map((s) => slugify(s, 32))
                    .filter((f) => Boolean(f) && !RESERVED_SCHEMA_FIELDS.has(f.toLowerCase()))
                : [];
            addEntity(match[1], req.reqId, rawFields);
        }
    }

    return [...entities.values()]
        .map((e) => ({
            name: e.name,
            reqIds: [...e.reqIds].sort(),
            fields: [...e.fields].sort()
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Generate additive Prisma model and PostgreSQL DDL draft proposals (never auto-applied).
 */
export function generateSchemaDraftContracts({ doc, formatSpec = null }) {
    const requirements = extractCanonicalRequirements(doc, formatSpec);
    const entities = extractCandidateEntities(doc, requirements);
    const allReqIds = [...new Set(entities.flatMap((e) => e.reqIds))];

    const prismaLines = [
        '// DRAFT PROPOSAL GENERATED BY SRA - REVIEW BEFORE ADDING TO schema.prisma',
        '// Never auto-applied to production migrations.',
        ''
    ];
    const sqlLines = [
        '-- DRAFT PROPOSAL GENERATED BY SRA - DO NOT AUTO-APPLY WITHOUT REVIEW',
        '-- Additive PostgreSQL DDL scaffold derived from specification entities.',
        ''
    ];

    if (entities.length === 0) {
        prismaLines.push('// No explicit "Entity: Name (field1, field2)" or domain entity glossary definitions found yet.');
        sqlLines.push('-- No explicit "Entity: Name (field1, field2)" or domain entity glossary definitions found yet.');
    } else {
        const usedTableNames = new Set();
        for (const entity of entities) {
            const baseTableName = `${slugify(entity.name, 48)}s`;
            let tableName = baseTableName;
            if (usedTableNames.has(tableName)) {
                tableName = `${slugify(entity.name, 42)}_${fnv1aHex(entity.name).slice(0, 4).toLowerCase()}s`;
            }
            usedTableNames.add(tableName);
            const safeReqList = entity.reqIds.map(cleanCommentId).join(', ');
            const filteredFields = entity.fields.filter((f) => !RESERVED_SCHEMA_FIELDS.has(f.toLowerCase()));
            if (entity.reqIds.length > 0) {
                prismaLines.push(`/// @sra-req ${safeReqList}`);
                sqlLines.push(`-- @sra-req ${safeReqList}`);
            }
            prismaLines.push(`model ${entity.name}Draft {`);
            prismaLines.push('  id        String   @id @default(dbgenerated("gen_random_uuid()")) @db.Uuid');
            for (const field of filteredFields) {
                const prismaField = /^[0-9]/.test(field) ? `f_${field} String? @map("${field}")` : `${field}    String?`;
                prismaLines.push(`  ${prismaField}`);
            }
            prismaLines.push('  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)');
            prismaLines.push('  updatedAt DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)');
            prismaLines.push(`  @@map("${tableName}")`);
            prismaLines.push('}');
            prismaLines.push('');

            sqlLines.push(`CREATE TABLE IF NOT EXISTS "${tableName}" (`);
            sqlLines.push('  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),');
            for (const field of filteredFields) {
                sqlLines.push(`  "${field}" TEXT,`);
            }
            sqlLines.push('  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),');
            sqlLines.push('  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW()');
            sqlLines.push(');');
            sqlLines.push('');
        }
    }

    return [
        { path: 'schema.draft.prisma', kind: 'prisma', content: `${prismaLines.join('\n').trimEnd()}\n`, reqIds: allReqIds },
        { path: 'schema.draft.sql', kind: 'sql', content: `${sqlLines.join('\n').trimEnd()}\n`, reqIds: allReqIds }
    ];
}

/**
 * Generate deterministic Gherkin, Vitest, and Playwright test skeletons linked to reqIds.
 * Placeholders use explicit pending markers so unimplemented stubs cannot false-pass `--strict`.
 */
export function generateTestStubContracts({ doc, formatSpec = null, testTargets = ['vitest', 'playwright', 'gherkin'] }) {
    const requirements = extractCanonicalRequirements(doc, formatSpec);
    const targets = new Set(testTargets);
    const title = String(doc?.projectTitle || 'SRA Specification').trim();
    const reqIds = requirements.map((r) => r.reqId);
    const files = [];

    if (targets.has('gherkin')) {
        const lines = [
            `# Deterministically generated by SRA v5.0. Replace SRA_STUB_PENDING steps once automated.`,
            `Feature: ${cleanSingleLine(title)}`,
            ''
        ];
        if (requirements.length === 0) {
            lines.push('  # No canonical requirements found in specification.');
        } else {
            for (const req of requirements) {
                const safeId = cleanCommentId(req.reqId);
                lines.push(`  @${safeId}`);
                lines.push(`  Scenario: [${safeId}] ${cleanSingleLine(req.text).slice(0, 110)}`);
                lines.push('    # SRA_STUB_PENDING');
                if (req.acceptanceCriteria.length > 0) {
                    req.acceptanceCriteria.forEach((ac, idx) => {
                        lines.push(`    ${idx === 0 ? 'Given' : 'And'} ${cleanSingleLine(ac)}`);
                    });
                } else {
                    lines.push(`    Given the system satisfies ${safeId}`);
                    lines.push(`    When "${cleanSingleLine(req.groupName)}" workflow executes`);
                    lines.push(`    Then ${req.fitCriterion ? cleanSingleLine(req.fitCriterion) : 'the acceptance condition holds'}`);
                }
                lines.push('');
            }
        }
        files.push({
            path: 'tests/sra/requirements.feature',
            kind: 'gherkin',
            content: `${lines.join('\n').trimEnd()}\n`,
            reqIds
        });
    }

    if (targets.has('vitest')) {
        const lines = [
            '// Deterministically generated by SRA v5.0. Remove test.todo / SRA_STUB_PENDING after implementing assertions.',
            "import { describe, test } from 'vitest';",
            '',
            `describe(${JSON.stringify(title)}, () => {`
        ];
        for (const req of requirements) {
            const safeId = cleanCommentId(req.reqId);
            lines.push(`  // @sra-req ${safeId}`);
            lines.push(`  test.todo(${JSON.stringify(`[${safeId}] ${cleanSingleLine(req.text).slice(0, 110)} - SRA_STUB_PENDING`)});`);
        }
        lines.push('});');
        files.push({
            path: 'tests/sra/requirements.spec.ts',
            kind: 'vitest',
            content: `${lines.join('\n')}\n`,
            reqIds: requirements.map((r) => cleanCommentId(r.reqId))
        });
    }

    if (targets.has('playwright')) {
        const uiReqs = requirements.filter(
            (r) => r.kind === 'user-stories' || /\b(?:ui|page|pages|form|forms|login|button|buttons|dashboard|screen|screens|user|users)\b/i.test(`${r.sectionId} ${r.text}`)
        );
        const selected = uiReqs.length > 0 ? uiReqs : requirements;
        const lines = [
            '// Deterministically generated by SRA v5.0. Replace test.fixme / SRA_STUB_PENDING with real Playwright assertions.',
            "import { test } from '@playwright/test';",
            '',
            `test.describe(${JSON.stringify(`${title} E2E`)}, () => {`
        ];
        for (const req of selected) {
            const safeId = cleanCommentId(req.reqId);
            lines.push(`  // @sra-req ${safeId}`);
            lines.push(`  test.fixme(${JSON.stringify(`[${safeId}] ${cleanSingleLine(req.text).slice(0, 110)} - SRA_STUB_PENDING`)}, async () => {});`);
        }
        lines.push('});');
        files.push({
            path: 'tests/sra/requirements.e2e.spec.ts',
            kind: 'playwright',
            content: `${lines.join('\n')}\n`,
            reqIds: selected.map((r) => r.reqId)
        });
    }

    return files;
}

/**
 * Generate the full requested bundle of deterministic contracts & test stubs.
 */
export function generateContractsBundle({ doc, formatSpec = null, analysisMeta = {}, types = ['all'] }) {
    const rawSelectors = Array.isArray(types) ? types : [types];
    const normalizedSelectors = rawSelectors
        .flatMap((entry) => String(entry || '').split(','))
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    const requested = new Set(normalizedSelectors.length > 0 ? normalizedSelectors : ['all']);
    const includeAll = requested.has('all');
    const files = [];

    if (includeAll || requested.has('openapi')) {
        files.push(generateOpenApiContract({ doc, formatSpec, analysisMeta }));
    }
    if (includeAll || requested.has('schema') || requested.has('prisma') || requested.has('sql')) {
        const drafts = generateSchemaDraftContracts({ doc, formatSpec });
        for (const file of drafts) {
            if (includeAll || requested.has('schema') || requested.has(file.kind)) {
                files.push(file);
            }
        }
    }
    const testTargets = ['vitest', 'playwright', 'gherkin'].filter((t) => includeAll || requested.has('tests') || requested.has(t));
    if (testTargets.length > 0) {
        files.push(...generateTestStubContracts({ doc, formatSpec, testTargets }));
    }

    const totalRequirements = extractCanonicalRequirements(doc, formatSpec).length;
    return {
        files,
        summary: {
            totalRequirements,
            generatedFiles: files.length,
            types: files.map((f) => f.kind)
        }
    };
}
