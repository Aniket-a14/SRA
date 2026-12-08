// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
/**
 * Minimal XML helpers shared by the XLSX and ReqIF codecs (@sra/contracts).
 *
 * These are deliberately not a general XML parser: no DTDs, no entity declarations.
 * Every scan is linear in the input size, including on truncated or hostile markup,
 * which backtracking `<tag>([\s\S]*?)</tag>` expressions are not.
 */

export function stripInvalidXmlChars(raw) {
    const str = String(raw ?? '');
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const c = str.codePointAt(i);
        if (c > 0xffff) i++;
        if (
            c === 0x09 || c === 0x0a || c === 0x0d ||
            (c >= 0x20 && c <= 0xd7ff) ||
            (c >= 0xe000 && c <= 0xfffd) ||
            (c >= 0x10000 && c <= 0x10ffff)
        ) {
            out += String.fromCodePoint(c);
        }
    }
    return out;
}

export const xmlEscape = (value) => stripInvalidXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/** Attribute values need whitespace as character references, or parsers fold it to spaces. */
export const xmlEscapeAttribute = (value) => xmlEscape(value)
    .replace(/\r/g, '&#13;')
    .replace(/\n/g, '&#10;')
    .replace(/\t/g, '&#9;');

const NAMED_ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const safeCodePoint = (cp) => (Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '');

/** Single pass, so `&amp;lt;` decodes to the literal text `&lt;` and not to `<`. */
export const xmlUnescape = (value) => String(value ?? '').replace(
    /&(lt|gt|quot|apos|amp|#\d{1,8}|#x[0-9a-fA-F]{1,8});/g,
    (_, body) => {
        if (body[0] !== '#') return NAMED_ENTITIES[body];
        return safeCodePoint(body[1] === 'x'
            ? Number.parseInt(body.slice(2), 16)
            : Number.parseInt(body.slice(1), 10));
    }
);

/**
 * Index of the `>` that ends a tag starting at `from`, honouring quoted attribute values.
 * Returns -1 when another `<` arrives first: XML forbids it, and stopping there bounds the scan.
 */
function findTagEnd(xml, from) {
    let quote = '';
    for (let i = from; i < xml.length; i++) {
        const ch = xml[i];
        if (ch === '<') return -1;
        if (quote) {
            if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
            quote = ch;
        } else if (ch === '>') {
            return i;
        }
    }
    return -1;
}

/**
 * Every opening tag whose name matches `namePattern` (a regex source).
 * @returns {Generator<{ name: string, attrs: string, selfClosing: boolean, contentStart: number }>}
 */
export function* scanOpenTags(xml, namePattern) {
    const open = new RegExp(`<(${namePattern})(?=[\\s/>])`, 'gi');
    let match;
    while ((match = open.exec(xml)) !== null) {
        const attrsStart = open.lastIndex;
        const tagEnd = findTagEnd(xml, attrsStart);
        if (tagEnd === -1) continue;
        const selfClosing = xml[tagEnd - 1] === '/';
        yield {
            name: match[1],
            attrs: xml.slice(attrsStart, selfClosing ? tagEnd - 1 : tagEnd),
            selfClosing,
            contentStart: tagEnd + 1
        };
        open.lastIndex = tagEnd + 1;
    }
}

/**
 * Matching elements with their inner XML. Does not handle an element nested inside
 * another of the same name (neither codec reads such elements).
 * @returns {Generator<{ name: string, attrs: string, inner: string }>}
 */
export function* scanElements(xml, namePattern) {
    const unclosed = new Set();
    let consumedUpTo = 0;
    for (const tag of scanOpenTags(xml, namePattern)) {
        if (tag.contentStart <= consumedUpTo) continue;
        if (tag.selfClosing) {
            yield { name: tag.name, attrs: tag.attrs, inner: '' };
            continue;
        }
        // No closer after an earlier opener means none after this one either.
        if (unclosed.has(tag.name)) continue;
        const close = new RegExp(`</${tag.name}\\s*>`, 'gi');
        close.lastIndex = tag.contentStart;
        const end = close.exec(xml);
        if (!end) {
            unclosed.add(tag.name);
            continue;
        }
        consumedUpTo = close.lastIndex;
        yield { name: tag.name, attrs: tag.attrs, inner: xml.slice(tag.contentStart, end.index) };
    }
}

export function firstElement(xml, namePattern) {
    return scanElements(xml, namePattern).next().value || null;
}
