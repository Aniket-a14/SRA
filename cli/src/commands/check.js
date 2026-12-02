import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { readSpec, writeSpec, specToDocFallback, SPEC_FILE, reqToString } from '../lib/spec.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { extractCanonicalRequirements } from '../lib/contracts/requirements.js';
import { scanCodebase, findEvidence, extractTerms } from '../lib/scanner.js';

const TEST_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.feature']);
const TEST_IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const PENDING_CALL_RE = /(\btest\.todo\s*\(|\btest\.fixme\s*\(|\bit\.todo\s*\(|\bit\.skip\s*\(|\btest\.skip\s*\()/;
const ASSERTION_RE = /(expect\s*\(|assert\b|should\.|Given\s+|When\s+|Then\s+)/i;
const JS_TEST_START_RE = /^\s*(?:test|it)(?:\.(?:only|skip|todo|fixme|concurrent))?\s*\(/;
const SKIPPED_SUITE_RE = /^\s*describe\.(?:skip|todo|fixme)\s*\(/;

function stripQuotedText(line) {
    return line
        .replace(/\\./g, ' ')
        .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ' ');
}

function stripJsStringsAndComments(source) {
    let out = '';
    let i = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    while (i < source.length) {
        const ch = source[i];
        const next = source[i + 1];
        if (inLineComment) {
            if (ch === '\n') {
                inLineComment = false;
                out += '\n';
            } else {
                out += ' ';
            }
            i += 1;
            continue;
        }
        if (inBlockComment) {
            if (ch === '*' && next === '/') {
                inBlockComment = false;
                out += '  ';
                i += 2;
            } else {
                out += ch === '\n' ? '\n' : ' ';
                i += 1;
            }
            continue;
        }
        if (inSingle || inDouble || inTemplate) {
            if (ch === '\\') {
                out += '  ';
                i += 2;
                continue;
            }
            if ((inSingle && ch === "'") || (inDouble && ch === '"') || (inTemplate && ch === '`')) {
                inSingle = false;
                inDouble = false;
                inTemplate = false;
            }
            out += ch === '\n' ? '\n' : ' ';
            i += 1;
            continue;
        }
        if (ch === '/' && next === '/') {
            inLineComment = true;
            out += '  ';
            i += 2;
            continue;
        }
        if (ch === '/' && next === '*') {
            inBlockComment = true;
            out += '  ';
            i += 2;
            continue;
        }
        if (ch === "'") { inSingle = true; out += ' '; i += 1; continue; }
        if (ch === '"') { inDouble = true; out += ' '; i += 1; continue; }
        if (ch === '`') { inTemplate = true; out += ' '; i += 1; continue; }
        out += ch;
        i += 1;
    }
    return out;
}

function isInsideSkippedSuite(lines, lineIdx) {
    let depth = 0;
    let minDepth = 0;
    for (let j = lineIdx - 1; j >= 0; j -= 1) {
        const clean = stripJsStringsAndComments(lines[j]);
        for (let k = clean.length - 1; k >= 0; k -= 1) {
            if (clean[k] === '}') depth += 1;
            else if (clean[k] === '{') depth -= 1;
        }
        if (depth < minDepth) {
            minDepth = depth;
            if (SKIPPED_SUITE_RE.test(clean)) {
                return true;
            }
        }
    }
    return false;
}

const SKIPPED_GHERKIN_TAGS = new Set(['todo', 'skip', 'pending', 'wip', 'slow', 'smoke', 'only', 'sra-req']);

function extractCommentText(line) {
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        const next = line[i + 1];
        if (inSingle || inDouble || inTemplate) {
            if (ch === '\\') { i += 1; continue; }
            if ((inSingle && ch === "'") || (inDouble && ch === '"') || (inTemplate && ch === '`')) {
                inSingle = false;
                inDouble = false;
                inTemplate = false;
            }
            continue;
        }
        if (ch === '/' && next === '/') return line.slice(i);
        if (ch === '/' && next === '*') return line.slice(i);
        if (ch === "'") inSingle = true;
        else if (ch === '"') inDouble = true;
        else if (ch === '`') inTemplate = true;
    }
    return '';
}

function extractFeatureTagBlocks(lines) {
    const blocks = [];
    let pendingTags = [];
    let pendingFlag = false;
    for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (!trimmed) continue;
        if (trimmed.startsWith('@')) {
            if (/@(?:todo|skip|pending)\b/i.test(trimmed)) pendingFlag = true;
            for (const m of trimmed.matchAll(/@sra-req\s+([A-Za-z][A-Za-z0-9._-]*)|@([A-Za-z][A-Za-z0-9._-]*)/g)) {
                const rawTag = m[1] || m[2];
                if (rawTag && !SKIPPED_GHERKIN_TAGS.has(rawTag.toLowerCase())) {
                    pendingTags.push(rawTag);
                }
            }
            continue;
        }
        if (/^(?:Scenario|Scenario Outline|Background):/i.test(trimmed)) {
            let end = lines.length - 1;
            for (let j = i + 1; j < lines.length; j += 1) {
                const next = lines[j].trim();
                if (next.startsWith('@') || /^(?:Scenario|Scenario Outline|Background|Rule|Feature):/i.test(next)) {
                    end = j - 1;
                    break;
                }
            }
            const blockText = lines.slice(i, end + 1).join('\n');
            for (const reqId of pendingTags) {
                blocks.push({ reqId, blockText, forcePending: pendingFlag });
            }
            pendingTags = [];
            pendingFlag = false;
        } else if (/^(?:Feature|Rule):/i.test(trimmed)) {
            pendingTags = [];
            pendingFlag = false;
        }
    }
    return blocks;
}

function extractScopedJsTestBlock(lines, tagLineIndex) {
    let cursor = tagLineIndex + 1;
    while (cursor < lines.length) {
        const trimmed = lines[cursor].trim();
        if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
            cursor += 1;
            continue;
        }
        break;
    }

    const startsExternalTest = cursor < lines.length && JS_TEST_START_RE.test(lines[cursor]);
    const startIdx = startsExternalTest ? cursor : tagLineIndex + 1;
    let braceDepth = 0;
    let enteredBlock = false;
    let parenDepth = 0;
    let enteredCall = false;
    let endIdx = startIdx;

    for (let j = startIdx; j < lines.length; j += 1) {
        const clean = stripQuotedText(lines[j]).replace(/\/\/.*$/, '');
        if (!startsExternalTest && j > startIdx && (/@sra-req\b/.test(lines[j]) || JS_TEST_START_RE.test(lines[j]))) {
            endIdx = j - 1;
            break;
        }
        for (const ch of clean) {
            if (ch === '{') {
                braceDepth += 1;
                enteredBlock = true;
            } else if (ch === '}') {
                braceDepth -= 1;
            } else if (ch === '(') {
                parenDepth += 1;
                enteredCall = true;
            } else if (ch === ')') {
                parenDepth -= 1;
            }
        }
        endIdx = j;
        if (!startsExternalTest && braceDepth < 0) {
            break;
        }
        if (startsExternalTest && enteredBlock && braceDepth <= 0) {
            break;
        }
        if (startsExternalTest && !enteredBlock && enteredCall && parenDepth <= 0) {
            break;
        }
    }

    return lines.slice(startIdx, endIdx + 1).join('\n');
}

async function collectTestFiles(dir, acc = []) {
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return acc;
    }
    for (const entry of entries) {
        if (TEST_IGNORE_DIRS.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            await collectTestFiles(fullPath, acc);
        } else if (TEST_EXTENSIONS.has(path.extname(entry.name))) {
            const isTestLike = /\.(test|spec|e2e)\.|^requirements\.feature$|\.feature$|__tests__|\.sra\/generated\/tests/.test(fullPath);
            if (isTestLike) acc.push(fullPath);
        }
    }
    return acc;
}

/**
 * Verify `@sra-req <ID>` coverage across local test directories.
 * Distinguishes `implemented` (real assertions, no pending marker), `scaffolded`
 * (stub with SRA_STUB_PENDING / todo / fixme), and `untested`.
 */
export async function verifyTestCoverage(specOrFeatures, testDirs = ['.']) {
    const fileSet = new Set();
    for (const d of testDirs) {
        await collectTestFiles(path.resolve(d), []).then((found) => found.forEach((f) => fileSet.add(f)));
    }

    const reqEvidence = new Map();
    for (const filePath of fileSet) {
        let content;
        try {
            content = await fs.readFile(filePath, 'utf8');
        } catch {
            continue;
        }
        const lines = content.split(/\r?\n/);
        const relFile = path.relative(process.cwd(), filePath);
        const stripExecutableSource = (raw, isFeature) => {
            if (isFeature) {
                return raw
                    .split(/\r?\n/)
                    .filter((l) => !l.trim().startsWith('#'))
                    .map((l) => stripQuotedText(l))
                    .join('\n');
            }
            return stripJsStringsAndComments(raw);
        };
        const recordEvidence = (reqId, blockText, forcePending = false, isFeature = false) => {
            const executable = stripExecutableSource(blockText, isFeature);
            const hasPendingMarker = blockText.includes('SRA_STUB_PENDING');
            const isPending = forcePending || hasPendingMarker || (!isFeature && PENDING_CALL_RE.test(executable));
            const hasAssertion = ASSERTION_RE.test(executable);
            const state = !isPending && hasAssertion ? 'implemented' : 'scaffolded';
            const prev = reqEvidence.get(reqId);
            if (!prev || state === 'implemented') {
                reqEvidence.set(reqId, { state, file: relFile });
            }
        };

        if (filePath.endsWith('.feature')) {
            for (const block of extractFeatureTagBlocks(lines)) {
                recordEvidence(block.reqId, block.blockText, block.forcePending, true);
            }
            continue;
        }

        for (let i = 0; i < lines.length; i += 1) {
            const commentSegment = extractCommentText(lines[i]);
            if (!commentSegment) continue;
            const tagMatches = [...commentSegment.matchAll(/@sra-req\s+([A-Za-z0-9._-]+)/g)];
            if (tagMatches.length === 0) continue;
            const blockText = extractScopedJsTestBlock(lines, i);
            const hasAttachedTestDecl = blockText
                .split(/\r?\n/)
                .some((blkLine) => JS_TEST_START_RE.test(stripJsStringsAndComments(blkLine)));
            if (!hasAttachedTestDecl) continue;
            const inSkippedSuite = isInsideSkippedSuite(lines, i);
            for (const match of tagMatches) {
                recordEvidence(match[1], blockText, inSkippedSuite, false);
            }
        }
    }

    const allReqs = [];
    const seenIds = new Set();
    const isSpecObject = specOrFeatures && !Array.isArray(specOrFeatures) && typeof specOrFeatures === 'object';
    const features = isSpecObject ? (specOrFeatures.features || []) : (specOrFeatures || []);

    for (const feature of features) {
        for (const req of feature.functionalRequirements || []) {
            const reqId = typeof req === 'object' ? (req.id || req.reqId) : null;
            if (!reqId || seenIds.has(reqId)) continue;
            seenIds.add(reqId);
            const hit = reqEvidence.get(reqId);
            allReqs.push({
                reqId,
                featureName: feature.name,
                state: hit ? hit.state : 'untested',
                file: hit ? hit.file : null
            });
        }
    }

    if (isSpecObject) {
        const formatSpec = getFallbackFormatSpec(specOrFeatures.formatId || 'ieee830');
        const canonical = extractCanonicalRequirements(specToDocFallback(specOrFeatures), formatSpec);
        for (const req of canonical) {
            if (!req?.reqId || seenIds.has(req.reqId)) continue;
            seenIds.add(req.reqId);
            const hit = reqEvidence.get(req.reqId);
            allReqs.push({
                reqId: req.reqId,
                featureName: req.groupName || req.sectionTitle || 'Specification',
                state: hit ? hit.state : 'untested',
                file: hit ? hit.file : null
            });
        }
    }

    return {
        scannedFiles: fileSet.size,
        totalRequirements: allReqs.length,
        implemented: allReqs.filter((r) => r.state === 'implemented').length,
        scaffolded: allReqs.filter((r) => r.state === 'scaffolded').length,
        untested: allReqs.filter((r) => r.state === 'untested').length,
        items: allReqs
    };
}

const SUGGEST_MIN_SCORE = 6;
const SUGGEST_MAX_FILES = 5;

const STATUS_LABEL = {
    verified: chalk.green('verified'),
    partial: chalk.yellow('partial'),
    proposed: chalk.blue('proposed'),
    failed: chalk.red('missing'),
    pending: chalk.gray('unlinked')
};

/**
 * Verify that the linked requirements are traceable to code in this working tree.
 *
 * Two levels, because they answer different questions and cost differently:
 *   - default: do the linked files exist? Cheap, and enough for a pre-commit hook.
 *   - `--deep`: do those files actually mention the requirement's own terms? Catches a
 *     link that pointed somewhere real and then rotted as the code moved.
 *
 * Neither level is a correctness proof, and the output says so — a file existing, or
 * containing a matching identifier, does not mean the requirement is implemented right.
 *
 * @param {{ deep?: boolean, suggest?: boolean, strict?: boolean, json?: boolean }} [options]
 */
export async function check(options = {}) {
    logger.setJsonMode(options.json);

    let spec;
    try {
        spec = await readSpec();
    } catch (error) {
        logger.error(
            error.code === 'ENOENT'
                ? `${SPEC_FILE} not found. Run "sra sync" first.`
                : `Could not read ${SPEC_FILE}`,
            error.code === 'ENOENT' ? null : error.message
        );
        process.exitCode = 1;
        return;
    }

    const features = spec.features || [];
    if (features.length === 0) {
        logger.warn('The local spec has no requirement groups to check.');
        return;
    }

    // The scan is only needed for the modes that read file *contents*.
    let scan = null;
    if (options.deep || options.suggest) {
        logger.startSpinner('Scanning codebase...');
        scan = await scanCodebase();
        logger.stopSpinner(true, `Scanned ${scan.scannedFileCount} source files.`);
    }

    logger.startSpinner(options.deep ? 'Tracing requirements to source...' : 'Checking linked files...');

    const rows = [];
    let changed = false;

    for (const feature of features) {
        const files = feature.verification_files || [];

        if (files.length === 0) {
            const suggestions = options.suggest ? suggestFiles(scan, feature) : [];
            if (suggestions.length > 0) {
                feature.verification_files = suggestions;
                feature.status = 'proposed';
                changed = true;
                rows.push([feature.name, STATUS_LABEL.proposed, `${suggestions.length} proposed`]);
            } else {
                feature.status = 'pending';
                rows.push([feature.name, STATUS_LABEL.pending, 'no files linked']);
            }
            continue;
        }

        const missing = [];
        const unsupported = [];

        for (const file of files) {
            try {
                await fs.access(path.resolve(file));
            } catch {
                missing.push(file);
                continue;
            }

            if (options.deep && !(await fileSupports(file, feature))) unsupported.push(file);
        }

        if (missing.length > 0) {
            feature.status = 'failed';
            rows.push([feature.name, STATUS_LABEL.failed, `${missing.length}/${files.length} file(s) not on disk`]);
        } else if (unsupported.length > 0) {
            feature.status = 'partial';
            rows.push([feature.name, STATUS_LABEL.partial, `${unsupported.length}/${files.length} file(s) show no matching identifiers`]);
        } else {
            feature.status = 'verified';
            rows.push([feature.name, STATUS_LABEL.verified, `${files.length} file(s)`]);
        }
        changed = true;
    }

    await writeSpec(spec);
    logger.stopSpinner(true, 'Check complete');

    logger.raw('');
    logger.table(rows, ['REQUIREMENT GROUP', 'STATUS', 'DETAIL']);
    logger.raw('');

    const tally = features.reduce((acc, f) => {
        acc[f.status] = (acc[f.status] || 0) + 1;
        return acc;
    }, {});

    const summary = {
        total: features.length,
        verified: tally.verified || 0,
        partial: tally.partial || 0,
        proposed: tally.proposed || 0,
        failed: tally.failed || 0,
        pending: tally.pending || 0,
        mode: options.deep ? 'deep' : 'existence'
    };

    let testCoverage = null;
    if (options.verifyTests) {
        const testDirs = Array.isArray(options.testDir) && options.testDir.length > 0 ? options.testDir : ['.'];
        testCoverage = await verifyTestCoverage(spec, testDirs);
        spec.testCoverage = {
            checkedAt: new Date().toISOString(),
            ...testCoverage
        };
        await writeSpec(spec);
    }

    if (summary.verified) logger.success(`${summary.verified} group(s) trace to files that exist${options.deep ? ' and mention their own terms' : ''}.`);
    if (summary.partial) logger.warn(`${summary.partial} group(s) link to files with no matching identifiers — the link may have rotted.`);
    if (summary.proposed) logger.info(`${summary.proposed} group(s) got proposed links. Review them in ${SPEC_FILE} before pushing.`);
    if (summary.failed) logger.error(`${summary.failed} group(s) link to files that are not on disk.`);
    if (summary.pending) logger.warn(`${summary.pending} group(s) have no files linked yet.${options.suggest ? '' : ' Try --suggest.'}`);

    if (testCoverage) {
        summary.testCoverage = {
            scannedFiles: testCoverage.scannedFiles,
            totalRequirements: testCoverage.totalRequirements,
            implemented: testCoverage.implemented,
            scaffolded: testCoverage.scaffolded,
            untested: testCoverage.untested
        };
        logger.info(`Test verification: ${testCoverage.implemented} implemented, ${testCoverage.scaffolded} scaffolded (todo/pending), ${testCoverage.untested} untested across ${testCoverage.scannedFiles} test file(s).`);
    }

    if (!options.deep) {
        logger.info('This checks that links resolve, not that requirements are correctly implemented. Use --deep for identifier tracing.');
    }
    if (changed) logger.debug(`Updated statuses in ${SPEC_FILE}.`);

    if (options.json) logger.json(summary);

    // Only --strict fails the process, so `sra check` stays usable as an informational
    // step while a team is still filling in links.
    const testFailedStrict = Boolean(
        options.strict &&
        testCoverage &&
        (testCoverage.scaffolded > 0 || testCoverage.untested > 0)
    );
    if (
        testFailedStrict ||
        (options.strict && (summary.failed > 0 || summary.pending > 0 || summary.partial > 0))
    ) {
        process.exitCode = 1;
    } else if (summary.failed > 0) {
        process.exitCode = 1;
    }
}

/** Does this file mention any of the requirement group's distinctive terms? */
async function fileSupports(file, feature) {
    let content;
    try {
        content = await fs.readFile(path.resolve(file), 'utf-8');
    } catch {
        return false;
    }

    const haystack = `${file}\n${content}`.toLowerCase();
    const terms = extractTerms([
        feature.name,
        feature.description,
        ...(feature.functionalRequirements || []).map(reqToString)
    ].join(' '));

    return terms.some(term => haystack.includes(term));
}

function suggestFiles(scan, feature) {
    if (!scan) return [];

    const text = [
        feature.name,
        feature.description,
        ...(feature.functionalRequirements || []).map(reqToString)
    ].join(' ');

    return findEvidence(scan, text, { limit: SUGGEST_MAX_FILES })
        .filter(e => e.score >= SUGGEST_MIN_SCORE)
        .map(e => e.file);
}
