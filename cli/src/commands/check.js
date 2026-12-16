import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { logger } from '../utils/logger.js';
import { readSpec, writeSpec, specToDocFallback, SPEC_FILE, reqToString } from '../lib/spec.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { extractCanonicalRequirements } from '../lib/contracts/requirements.js';
import { scanCodebase, findEvidence, extractTerms } from '../lib/scanner.js';
import {
    JS_TEST_START_RE,
    PENDING_JS_TEST_RE,
    extractCommentRequirementTags,
    extractGherkinRequirementTags,
    scanJsTestSource
} from '../lib/testSource.js';

const TEST_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.feature']);
const TEST_IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const ASSERTION_RE = /(expect\s*\(|assert\b|should\.|Given\s+|When\s+|Then\s+)/i;
const SKIPPED_GHERKIN_TAGS = new Set(['todo', 'skip', 'pending', 'wip', 'slow', 'smoke', 'only', 'sra-req']);
// Only an explicit `@sra-req <ID>` names a requirement for certain. A bare Gherkin tag such as
// `@regression` may be a team's own label, so it never counts as an unknown requirement.
const EXPLICIT_TAG_RE = /@sra-req[ \t]+([A-Za-z0-9._-]+)/g;
const explicitTags = (text) => [...String(text || '').matchAll(EXPLICIT_TAG_RE)].map((match) => match[1]);

function stripQuotedText(line) {
    return line
        .replace(/\\./g, ' ')
        .replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ' ');
}

function findSkippedSuiteLines(codeLines) {
    const code = codeLines.join('\n');
    const skippedOpeners = new Set(
        [...code.matchAll(/\bdescribe\s*\.\s*(?:skip|todo|fixme)\s*\(/g)]
            .map((match) => match.index + match[0].length - 1)
    );
    const parentheses = [];
    const skippedLines = new Set();
    let depth = 0;
    let line = 0;
    // The skipped suite spans its entire argument list, even when the declaration,
    // suite title, and callback start occupy different lines.
    for (const token of code.matchAll(/[()\n]/g)) {
        if (token[0] === '(') {
            const skipped = skippedOpeners.has(token.index);
            parentheses.push(skipped);
            if (skipped) depth += 1;
        } else if (token[0] === ')') {
            if (parentheses.pop()) depth -= 1;
        } else {
            line += 1;
            if (depth > 0) skippedLines.add(line);
        }
    }
    return skippedLines;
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
            pendingTags.push(...extractGherkinRequirementTags(trimmed)
                .filter((id) => !SKIPPED_GHERKIN_TAGS.has(id.toLowerCase())));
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

function hasChainedCallAfterClose(codeLines, lineIdx, charIdx) {
    const rest = codeLines[lineIdx].slice(charIdx + 1).trimStart();
    if (rest.length > 0) return rest.startsWith('(');
    for (let k = lineIdx + 1; k < codeLines.length; k += 1) {
        const next = codeLines[k].trimStart();
        if (next.length > 0) return next.startsWith('(');
    }
    return false;
}

/** Map each source line index inside a `test(...)` / `it(...)` call to its declaration line. */
function findEnclosingTestStarts(codeLines) {
    const enclosing = new Map();
    const stack = [];
    let parenDepth = 0;

    for (let lineIdx = 0; lineIdx < codeLines.length; lineIdx += 1) {
        const line = codeLines[lineIdx];
        if (stack.length > 0) enclosing.set(lineIdx, stack[stack.length - 1].startLine);
        let pendingStart = JS_TEST_START_RE.test(line) ? { startLine: lineIdx, isEach: /\.\s*each\b/.test(line) } : null;

        for (let chIdx = 0; chIdx < line.length; chIdx += 1) {
            const ch = line[chIdx];
            if (ch === '(') {
                if (pendingStart) {
                    stack.push({ ...pendingStart, targetDepth: parenDepth });
                    pendingStart = null;
                    if (!enclosing.has(lineIdx)) enclosing.set(lineIdx, lineIdx);
                }
                parenDepth += 1;
            } else if (ch === ')') {
                parenDepth -= 1;
                const top = stack[stack.length - 1];
                if (top && parenDepth === top.targetDepth) {
                    if (top.isEach && hasChainedCallAfterClose(codeLines, lineIdx, chIdx)) {
                        // Keep the frame alive for `test.each(table)(name, fn)`'s callback call.
                        top.isEach = false;
                    } else {
                        stack.pop();
                    }
                }
            }
        }
    }
    return enclosing;
}

function extractScopedJsTestBlock(codeLines, comments, tagLineIndex) {
    let cursor = tagLineIndex + 1;
    while (cursor < codeLines.length && !codeLines[cursor].trim()) cursor += 1;

    const startsExternalTest = cursor < codeLines.length && JS_TEST_START_RE.test(codeLines[cursor]);
    const startIdx = startsExternalTest ? cursor : tagLineIndex + 1;
    let isEachCall = startsExternalTest && /\.\s*each\b/.test(codeLines[startIdx]);
    let braceDepth = 0;
    let parenDepth = 0;
    let enteredCall = false;
    let endIdx = startIdx;

    for (let j = startIdx; j < codeLines.length; j += 1) {
        const clean = codeLines[j];
        if (!startsExternalTest && j > startIdx && (extractCommentRequirementTags(comments[j]).length > 0 || JS_TEST_START_RE.test(clean))) {
            break;
        }
        let stoppedEarly = false;
        for (let chIdx = 0; chIdx < clean.length; chIdx += 1) {
            const ch = clean[chIdx];
            if (ch === '{') {
                braceDepth += 1;
            } else if (ch === '}') {
                braceDepth -= 1;
            } else if (ch === '(') {
                parenDepth += 1;
                enteredCall = true;
            } else if (ch === ')') {
                parenDepth -= 1;
                if (startsExternalTest && enteredCall && parenDepth <= 0) {
                    if (isEachCall && hasChainedCallAfterClose(codeLines, j, chIdx)) {
                        isEachCall = false;
                        enteredCall = false;
                    } else {
                        stoppedEarly = true;
                    }
                }
            }
        }
        endIdx = j;
        if (!startsExternalTest && braceDepth < 0) {
            break;
        }
        if (stoppedEarly) {
            break;
        }
    }

    return { startIdx, endIdx };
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
    // Every explicit `@sra-req` tag seen, with the first file it appeared in.
    const taggedIds = new Map();
    const noteTags = (ids, file) => {
        for (const id of ids) if (!taggedIds.has(id)) taggedIds.set(id, file);
    };
    for (const filePath of fileSet) {
        let content;
        try {
            content = await fs.readFile(filePath, 'utf8');
        } catch {
            continue;
        }
        const lines = content.split(/\r\n?|[\n\u2028\u2029]/);
        const relFile = path.relative(process.cwd(), filePath);
        const recordEvidence = (reqId, blockText, executable, forcePending, isFeature) => {
            const hasPendingMarker = blockText.includes('SRA_STUB_PENDING');
            const isPending = forcePending || hasPendingMarker || (!isFeature && PENDING_JS_TEST_RE.test(executable));
            const hasAssertion = ASSERTION_RE.test(executable);
            const state = !isPending && hasAssertion ? 'implemented' : 'scaffolded';
            const prev = reqEvidence.get(reqId);
            if (!prev || state === 'implemented') {
                reqEvidence.set(reqId, { state, file: relFile });
            }
        };

        if (filePath.endsWith('.feature')) {
            for (const line of lines) {
                if (line.trimStart().startsWith('@')) noteTags(explicitTags(line), relFile);
            }
            for (const block of extractFeatureTagBlocks(lines)) {
                const executable = block.blockText
                    .split(/\r?\n/)
                    .filter((line) => !line.trim().startsWith('#'))
                    .map(stripQuotedText)
                    .join('\n');
                recordEvidence(block.reqId, block.blockText, executable, block.forcePending, true);
            }
            continue;
        }

        const testSource = scanJsTestSource(lines, filePath);
        if (!testSource) continue;
        const { code, comments } = testSource;
        const skippedLines = findSkippedSuiteLines(code);
        const enclosingTestStarts = findEnclosingTestStarts(code);
        for (let i = 0; i < lines.length; i += 1) {
            const reqIds = extractCommentRequirementTags(comments[i]);
            if (reqIds.length === 0) continue;
            noteTags(reqIds, relFile);
            const { startIdx, endIdx } = extractScopedJsTestBlock(code, comments, i);
            const enclosingStart = enclosingTestStarts.get(i);
            const executableLines = code.slice(startIdx, endIdx + 1);
            if (!executableLines.some((line) => JS_TEST_START_RE.test(line)) && enclosingStart === undefined) continue;
            const blockText = lines.slice(startIdx, endIdx + 1).join('\n');
            const executable = executableLines.join('\n');
            const forcePending = skippedLines.has(startIdx)
                || (enclosingStart !== undefined && (skippedLines.has(enclosingStart) || PENDING_JS_TEST_RE.test(code[enclosingStart])));
            for (const reqId of reqIds) {
                recordEvidence(reqId, blockText, executable, forcePending, false);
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
        const canonical = extractCanonicalRequirements(specToDocFallback(specOrFeatures, formatSpec), formatSpec);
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

    // Tags that point at no requirement in the spec: usually a typo or a requirement that was
    // renumbered or removed. Reported, never counted as coverage.
    const unknownTags = [...taggedIds]
        .filter(([reqId]) => !seenIds.has(reqId))
        .map(([reqId, file]) => ({ reqId, file }))
        .sort((a, b) => a.reqId.localeCompare(b.reqId));

    return {
        scannedFiles: fileSet.size,
        totalRequirements: allReqs.length,
        implemented: allReqs.filter((r) => r.state === 'implemented').length,
        scaffolded: allReqs.filter((r) => r.state === 'scaffolded').length,
        untested: allReqs.filter((r) => r.state === 'untested').length,
        items: allReqs,
        unknownTags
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
            untested: testCoverage.untested,
            unknownTags: testCoverage.unknownTags
        };
        logger.info(`Test verification: ${testCoverage.implemented} implemented, ${testCoverage.scaffolded} scaffolded (todo/pending), ${testCoverage.untested} untested across ${testCoverage.scannedFiles} test file(s).`);
        const unknown = testCoverage.unknownTags;
        if (unknown.length > 0) {
            const listed = unknown.slice(0, 5).map((t) => `${t.reqId} (${t.file})`).join(', ');
            logger.warn(`${unknown.length} @sra-req tag(s) name IDs that are not in ${SPEC_FILE}: ${listed}${unknown.length > 5 ? `, and ${unknown.length - 5} more` : ''}. Fix the tag, or run "sra sync" if the requirement is new.`);
        }
    }

    if (!options.deep) {
        logger.info('This checks that links resolve, not that requirements are correctly implemented. Use --deep for identifier tracing.');
    }
    if (changed) logger.debug(`Updated statuses in ${SPEC_FILE}.`);

    if (options.json) logger.json(summary);

    // Exit 1 when a linked file is not on disk, with or without --strict: that link is broken,
    // not just unfinished. Everything else (unlinked groups, rotted links, test stubs) fails only
    // under --strict, so `sra check` stays usable as an informational step while a team is still
    // filling in links. Unknown @sra-req tags are a warning and never fail the process.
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
