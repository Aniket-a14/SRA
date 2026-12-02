import { parse, tokTypes } from '@babel/parser';

export const JS_TEST_START_RE = /^\s*(?:test|it)(?:\s*\.\s*(?:only|concurrent|skip|todo|fixme|each))*\s*(?:\(|`)/;
export const RUNNABLE_JS_TEST_RE = /\b(?:test|it)(?:\s*\.\s*(?:only|concurrent))*(?:\s*\.\s*each)?\s*(?:\(|`)/;
export const PENDING_JS_TEST_RE = /\b(?:test|it)(?:\s*\.\s*(?:only|concurrent|each))*\s*\.\s*(?:skip|todo|fixme)(?:\s*\.\s*each)?\s*(?:\(|`)/;

const REQUIREMENT_ID = '[A-Za-z0-9._-]+';
const COMMENT_TAG_RE = new RegExp(String.raw`@sra-req\s+(${REQUIREMENT_ID})`, 'g');
const GHERKIN_TAG_RE = new RegExp(String.raw`@(?:sra-req[ \t]+)?(${REQUIREMENT_ID})`, 'g');

export function extractCommentRequirementTags(comment) {
    return [...comment.matchAll(COMMENT_TAG_RE)].map((match) => match[1]);
}

export function extractGherkinRequirementTags(line) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith('@')) return [];
    return [...trimmed.matchAll(GHERKIN_TAG_RE)].map((match) => match[1]);
}

const NON_CODE_TOKENS = new Set([
    tokTypes.string, tokTypes.regexp, tokTypes.templateNonTail, tokTypes.templateTail, tokTypes.jsxText
]);

/** Parse JS/TS fixtures once so comments, literals, and code retain their source positions. */
export function scanJsTestSource(lines, filename) {
    const source = lines.join('\n');
    const plugins = ['decorators-legacy'];
    if (/\.[cm]?tsx?$/.test(filename)) plugins.push('typescript');
    if (!/\.[cm]?ts$/.test(filename)) plugins.push('jsx');

    let ast;
    try {
        ast = parse(source, {
            sourceType: filename.endsWith('.cjs') ? 'commonjs' : 'unambiguous',
            plugins,
            attachComment: false,
            tokens: true
        });
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }

    const code = source.split('');
    const mask = (start, end) => {
        for (let i = start; i < end; i += 1) {
            if (code[i] !== '\n') code[i] = ' ';
        }
    };
    for (const token of ast.tokens) {
        if (NON_CODE_TOKENS.has(token.type)) mask(token.start, token.end);
    }

    const comments = lines.map(() => '');
    for (const comment of ast.comments) {
        mask(comment.start, comment.end);
        const startLine = comment.loc.start.line - 1;
        source.slice(comment.start, comment.end).split('\n').forEach((text, lineOffset) => {
            comments[startLine + lineOffset] += ' ' + text;
        });
    }
    return { code: code.join('').split('\n'), comments };
}
