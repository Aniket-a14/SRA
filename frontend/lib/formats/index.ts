import { ieee830, iso29148, volere, agilePrd, SUITE_FORMAT_SPECS, BUILTIN_SUITE_BLUEPRINTS } from "./specs";
import type { FormatSpec, FormatMeta } from "./types";

export type { FormatSpec, FormatSection, FormatMeta, SectionKind, RequirementShell, TableColumnSpec, TableColumnType, CustomAttributeSpec, SuiteBlueprint, SuiteBlueprintNode } from "./types";
export { SUITE_FORMAT_SPECS, BUILTIN_SUITE_BLUEPRINTS };

const REGISTRY: Record<string, FormatSpec> = {
    ieee830,
    iso29148,
    volere,
    "agile-prd": agilePrd,
};

const ALL_BUILTIN_REGISTRY: Record<string, FormatSpec> = {
    ...REGISTRY,
    ...SUITE_FORMAT_SPECS,
};

export const DEFAULT_FORMAT_ID = "ieee830";

export const getFormatSpec = (id?: string | null, customSpec?: FormatSpec | null): FormatSpec => {
    if (customSpec && Array.isArray(customSpec.sections) && customSpec.sections.length > 0) {
        return customSpec;
    }
    return ALL_BUILTIN_REGISTRY[id || ""] || REGISTRY[DEFAULT_FORMAT_ID];
};

export const listFormatSpecs = (includeSuiteFormats = false): FormatMeta[] =>
    Object.values(includeSuiteFormats ? ALL_BUILTIN_REGISTRY : REGISTRY).map(({ id, name, description, tier, category, idPrefix }) => ({
        id,
        name,
        description,
        tier,
        ...(category ? { category } : {}),
        ...(idPrefix ? { idPrefix } : {}),
    }));

/** Resolve the format id an analysis was generated with (falls back to IEEE for legacy rows). */
export const resolveFormatId = (data: { formatId?: string; formatSpecSnapshot?: FormatSpec } | null | undefined): string => {
    if (data?.formatId && ALL_BUILTIN_REGISTRY[data.formatId]) return data.formatId;
    if (data?.formatId && data?.formatSpecSnapshot) return data.formatId;
    return DEFAULT_FORMAT_ID;
};

/** Resolve the full FormatSpec (prefers an embedded template snapshot over built-in defaults). */
export const resolveFormatSpec = (
    data: { formatId?: string; formatSpecSnapshot?: FormatSpec } | null | undefined,
    customSpec?: FormatSpec | null,
): FormatSpec => {
    if (customSpec && Array.isArray(customSpec.sections) && customSpec.sections.length > 0) return customSpec;
    if (data?.formatSpecSnapshot && Array.isArray(data.formatSpecSnapshot.sections)) return data.formatSpecSnapshot;
    return getFormatSpec(data?.formatId);
};
