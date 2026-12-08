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
    isValidFormatId,
    getFormatSpec,
    resolveFormatId,
    resolveFormatSpec,
    validateFormatSpecV2,
} from './specs/contractsFormats.js';
import { buildFormatSchema } from './schemaBuilder.js';
import { buildFormatGuidelines } from './guidelineBuilder.js';

export {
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
    isValidFormatId,
    getFormatSpec,
    resolveFormatId,
    resolveFormatSpec,
    validateFormatSpecV2,
    buildFormatSchema,
    buildFormatGuidelines,
};

export const getFormat = getFormatSpec;

export const listFormats = ({ includeSuiteSpecs = false } = {}) =>
    Object.values(includeSuiteSpecs ? ALL_BUILTIN_FORMAT_SPECS : FORMAT_SPECS).map(({ id, name, description, tier, category }) => ({
        id,
        name,
        description,
        tier,
        ...(category ? { category } : {}),
    }));

/**
 * Every section id across every registered built-in format (core + GxP/V-model suite specs).
 */
export const listAllSectionIds = () => {
    const ids = new Set();
    for (const spec of Object.values(ALL_BUILTIN_FORMAT_SPECS)) {
        for (const section of spec.sections) ids.add(section.id);
    }
    return [...ids];
};

/** Section-id chunks for generation; falls back to one chunk of all sections. */
export const getGenerationChunks = (spec) => {
    if (Array.isArray(spec?.chunks) && spec.chunks.length) return spec.chunks;
    return [Array.isArray(spec?.sections) ? spec.sections.map((s) => s.id) : []];
};
