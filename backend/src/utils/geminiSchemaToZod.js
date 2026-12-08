import { z } from 'zod';

const TEXT_KEYS = ['description', 'statement', 'requirement', 'text', 'rule'];
const ID_KEYS = ['id', 'identifier', 'reqId'];

/**
 * Providers without schema enforcement often answer a list of requirement sentences with
 * `[{ id, description }]`. The content is all there, so fold it back into one sentence, keeping
 * the identifier and every other scalar. Anything without a recognisable sentence, or with
 * nested data that a string would mangle, is left alone to fail validation.
 */
function flattenTextItem(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const entries = Object.entries(item).filter(([, v]) => v !== null && v !== '');
    if (entries.some(([, v]) => typeof v === 'object')) return item;
    const textKey = TEXT_KEYS.find((key) => typeof item[key] === 'string' && item[key].trim());
    if (!textKey) return item;
    const idKey = ID_KEYS.find((key) => item[key]);
    const extras = entries
        .filter(([key]) => key !== textKey && key !== idKey)
        .map(([key, value]) => `${key}: ${value}`);
    return `${idKey ? `${item[idKey]}: ` : ''}${item[textKey]}${extras.length ? ` (${extras.join('; ')})` : ''}`;
}

/**
 * Converts a Gemini-native `SchemaType`-shaped descriptor (see utils/aiSchemas.js and
 * formats/schemaBuilder.js) into an equivalent zod schema, so the exact same shape already
 * declared for Gemini's `responseSchema` can also validate every OTHER provider's output —
 * OpenAI, Claude, and Grok are never constrained by `responseSchema` (that's a Gemini-only
 * API feature), so before this, a malformed response from any of them only had
 * `jsonRepair.js`'s best-effort syntactic repair between it and persistence, no shape check
 * at all. One converter over the existing declarative schemas beats hand-writing a second,
 * parallel set of zod schemas that would inevitably drift from the Gemini ones.
 *
 * Deliberately permissive, not a strict mirror of the JSON-schema-like input:
 * - Objects are `.passthrough()` — extra fields a provider adds are kept, not rejected.
 *   Gemini's `responseSchema` constrains generation to exactly these fields; the other three
 *   providers were never told that constraint, so rejecting extras would fail providers that
 *   are behaving reasonably, not catch a real defect.
 * - Fields not listed in `required` become `.optional()`. Fields that ARE required stay
 *   required — a required field that's missing or `null` is exactly the kind of malformed
 *   output this exists to catch.
 * - An unrecognized `type` (schema evolves faster than this converter) falls back to
 *   `z.unknown()` rather than throwing, so a new field kind degrades to "unchecked" instead
 *   of breaking validation for the whole document.
 */
export function geminiSchemaToZod(schema) {
    if (!schema || typeof schema !== 'object') return z.unknown();

    if (Array.isArray(schema.enum) && schema.enum.length > 0 && (!schema.type || schema.type === 'string')) {
        return z.enum(schema.enum);
    }

    switch (schema.type) {
        case 'string': {
            let s = z.string();
            if (typeof schema.minLength === 'number') s = s.min(schema.minLength);
            if (typeof schema.maxLength === 'number') s = s.max(schema.maxLength);
            return s;
        }
        case 'number': {
            let n = z.number();
            if (typeof schema.minimum === 'number') n = n.min(schema.minimum);
            if (typeof schema.maximum === 'number') n = n.max(schema.maximum);
            return n;
        }
        case 'integer': {
            let i = z.number().int();
            if (typeof schema.minimum === 'number') i = i.min(schema.minimum);
            if (typeof schema.maximum === 'number') i = i.max(schema.maximum);
            return i;
        }
        case 'boolean':
            return z.boolean();
        case 'array': {
            let itemSchema = schema.items ? geminiSchemaToZod(schema.items) : z.unknown();
            if (schema.items?.type === 'string' && !schema.items.enum?.length) {
                itemSchema = z.preprocess(flattenTextItem, itemSchema);
            }
            let arr = z.array(itemSchema);
            if (typeof schema.minItems === 'number') arr = arr.min(schema.minItems);
            if (typeof schema.maxItems === 'number') arr = arr.max(schema.maxItems);
            return arr;
        }
        case 'object': {
            const properties = schema.properties || {};
            const required = new Set(schema.required || []);
            const shape = {};
            for (const [key, propSchema] of Object.entries(properties)) {
                const zodProp = geminiSchemaToZod(propSchema);
                shape[key] = required.has(key) ? zodProp : zodProp.optional();
            }
            return z.object(shape).passthrough();
        }
        default:
            return z.unknown();
    }
}

/**
 * Human-readable summary of a zod validation failure, fed back to the model as a correction
 * prompt (see BaseAgent.callLLM) and logged on final failure. Capped so a deeply-nested
 * schema mismatch can't blow up the prompt or the log line.
 */
export function summarizeZodIssues(zodError, maxIssues = 12) {
    const issues = zodError.issues.slice(0, maxIssues).map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
        return `- ${path}: ${issue.message}`;
    });
    const more = zodError.issues.length > maxIssues ? `\n- ...and ${zodError.issues.length - maxIssues} more` : '';
    return issues.join('\n') + more;
}

/**
 * Formats a Gemini `SchemaType` descriptor into a compact JSON shape outline for
 * providers whose APIs have no native `responseSchema` enforcement (OpenAI, Claude,
 * Grok, Groq). Much smaller than raw JSON Schema while preserving exact key names,
 * required vs optional (`?`) markers, nesting, array elements, and enum literals.
 */
export function formatCompactSchema(schema, depth = 0) {
    if (!schema || typeof schema !== 'object') return 'any';
    if (depth > 6) return 'object';

    if (Array.isArray(schema.enum) && schema.enum.length > 0) {
        return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
    }

    const type = typeof schema.type === 'string' ? schema.type.toLowerCase() : '';
    switch (type) {
        case 'string':
        case 'number':
        case 'integer':
        case 'boolean':
            return type;
        case 'array':
            return `[${formatCompactSchema(schema.items, depth + 1)}]`;
        case 'object': {
            const entries = Object.entries(schema.properties || {});
            if (entries.length === 0) return 'object';
            const required = new Set(schema.required || []);
            const indent = '  '.repeat(depth + 1);
            const closingIndent = '  '.repeat(depth);
            const fields = entries.map(([key, prop]) => {
                const opt = required.has(key) ? '' : '?';
                return `${indent}"${key}${opt}": ${formatCompactSchema(prop, depth + 1)}`;
            });
            return `{\n${fields.join(',\n')}\n${closingIndent}}`;
        }
        default:
            return 'any';
    }
}
