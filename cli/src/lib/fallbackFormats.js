// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
export const DEFAULT_FORMAT_ID = "ieee830";

export const FORMAT_IDS = Object.freeze(["ieee830","iso29148","volere","agile-prd"]);

export const FALLBACK_FORMATS = Object.freeze([
    {
        "id": "ieee830",
        "name": "IEEE 830-1998",
        "description": "Classic Software Requirements Specification (6 chapters + appendices).",
        "tier": "detailed"
    },
    {
        "id": "iso29148",
        "name": "ISO/IEC/IEEE 29148:2018",
        "description": "Modern requirements-engineering standard (successor to IEEE 830).",
        "tier": "detailed"
    },
    {
        "id": "volere",
        "name": "Volere",
        "description": "Robertson Volere template — use-case driven, requirement shells with fit criteria.",
        "tier": "detailed"
    },
    {
        "id": "agile-prd",
        "name": "Agile PRD",
        "description": "Lightweight Product Requirements Document with personas and user stories.",
        "tier": "light"
    }
]);
