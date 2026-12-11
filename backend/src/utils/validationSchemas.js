import { z } from 'zod';
import { listAllSectionIds, ALL_BUILTIN_FORMAT_SPECS, DOCUMENT_CATEGORIES } from '../formats/index.js';
import { CANONICAL_PROVIDERS, PROVIDER_INPUT_VALUES } from '../services/providers/constants.js';

/**
 * The AI settings a client is allowed to choose, and nothing else.
 *
 * `settings` used to be `.passthrough()` (or `z.record(z.string(), z.any())`), so any key a caller invented
 * travelled all the way into `analyzeText`. Two of those keys steer the *system* prompt —
 * `systemPrompt` replaces it outright and `systemPromptExtension` is interpolated into it — and
 * `apiKey` would let a request nominate the credential the call is billed to. None of the three
 * are the client's to set: the key is resolved server-side from the user's stored provider keys
 * (`asAiSettings`), and the prompts are the platform's.
 *
 * Zod strips unknown keys by default, and `validate()` writes the parsed body back, so leaving
 * `.passthrough()` off is what actually enforces this. Every key here is one both the web app
 * and the CLI already send; `promptVersion` is the documented pin for reproducing an older
 * prompt revision.
 */
// SRA is BYOK: the platform only carries its own model default for GEMINI (it runs Gemini
// itself for embeddings/utility work). OpenAI/Claude/Grok have no platform key and no
// platform default (see getDefaultModel in config/models.js), so a request naming one of
// them without a modelName would otherwise reach the provider adapter and throw there —
// this rejects it earlier, at the boundary, with a message that says what to fix.
// CANONICAL_PROVIDERS and PROVIDER_INPUT_VALUES are imported from services/providers/constants.js
// (synced from @sra/contracts).
const NON_GEMINI_PROVIDERS = new Set(
    PROVIDER_INPUT_VALUES.filter((p) => p !== 'google' && p !== 'gemini' && p !== 'GEMINI')
);
const requireModelNameForByokProvider = (settings, ctx, pathPrefix = []) => {
    if (settings.modelProvider && NON_GEMINI_PROVIDERS.has(settings.modelProvider) && !settings.modelName) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [...pathPrefix, 'modelName'],
            message: `modelName is required when modelProvider is "${settings.modelProvider}" — SRA is BYOK for every provider except Gemini's platform-run embedding/utility calls.`
        });
    }
};

const roleModelOverrideSchema = z.object({
    modelProvider: z.enum(PROVIDER_INPUT_VALUES),
    modelName: z.string().min(1).max(200).optional()
});

export const clientAiSettingsSchema = z.object({
    profile: z.string().optional(),
    depth: z.number().int().min(1).max(5).optional(),
    strictness: z.number().int().min(1).max(5).optional(),
    modelProvider: z.enum(PROVIDER_INPUT_VALUES).optional(),
    modelName: z.string().optional(),
    promptVersion: z.string().max(20).optional(),
    format: z.string().min(2).max(64).refine(
        (val) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, val),
        { message: 'Unsupported format identifier' }
    ).optional(),
    templateId: z.guid("Invalid template ID").optional(),
    // Model fallback is opt-in and ordered. The backend only considers these exact
    // provider/model pairs, so a quota failure never silently changes the user's provider,
    // billing source, or quality/cost preference.
    allowModelFallback: z.boolean().optional(),
    fallbackModels: z.array(z.object({
        modelProvider: z.enum(PROVIDER_INPUT_VALUES),
        modelName: z.string().min(1).max(200)
    })).max(8).optional(),
    roleModels: z.object({
        architect: roleModelOverrideSchema.optional(),
        developer: roleModelOverrideSchema.optional(),
        reviewer: roleModelOverrideSchema.optional(),
        critic: roleModelOverrideSchema.optional(),
        evaluator: roleModelOverrideSchema.optional()
    }).optional()
}).superRefine((settings, ctx) => {
    const hasFallbacks = Array.isArray(settings.fallbackModels) && settings.fallbackModels.length > 0;
    if (hasFallbacks && settings.allowModelFallback !== true) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['allowModelFallback'],
            message: 'Explicit permission is required before automatic model fallback can be used.'
        });
    }
    if (settings.allowModelFallback === true && !hasFallbacks) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['fallbackModels'],
            message: 'Choose at least one fallback model before enabling automatic fallback.'
        });
    }
    requireModelNameForByokProvider(settings, ctx);
    if (settings.roleModels) {
        for (const [role, cfg] of Object.entries(settings.roleModels)) {
            if (cfg) requireModelNameForByokProvider(cfg, ctx, ['roleModels', role]);
        }
    }
});

export const analyzeSchema = z.object({
    body: z.object({
        text: z.string()
            .min(1, "Text input cannot be empty")
            .max(50000, "Text input exceeds 50,000 characters"),
        projectId: z.union([z.guid(), z.literal(""), z.null()]).optional(),
        teamId: z.union([z.guid(), z.literal(""), z.null()]).optional(),
        organizationId: z.union([z.guid(), z.literal(""), z.null()]).optional(),
        templateId: z.guid("Invalid template ID").optional(),
        suiteId: z.guid("Invalid suite ID").optional(),
        suiteSlotKey: z.string().trim().min(1).max(64).optional(),
        documentCategory: z.enum(DOCUMENT_CATEGORIES).optional(),
        parentId: z.guid().optional(),
        rootId: z.guid().optional(),
        settings: clientAiSettingsSchema.optional(),
        srsData: z.object({
            details: z.object({
                projectName: z.object({ content: z.string().optional() }).optional(),
                fullDescription: z.object({ content: z.string().optional() }).optional()
            }).passthrough().optional(),
            metadata: z.record(z.string(), z.any()).optional()
        }).passthrough().nullish(),
        draft: z.boolean().optional(),
        artifactIds: z.array(z.guid("Invalid artifact ID")).max(10).optional(),
        validationResult: z.object({
            validation_status: z.string(),
            issues: z.array(z.any()).optional(),
            clarification_questions: z.array(z.string()).optional()
        }).passthrough().optional()
    })
});

export const signupSchema = z.object({
    body: z.object({
        email: z.string().email("Invalid email format"),
        password: z.string().min(8, "Password must be at least 8 characters"),
        name: z.string().min(2, "Name must be at least 2 characters").optional()
    })
});

export const signupOrganizationSchema = z.object({
    body: z.object({
        email: z.string().trim().email("Invalid email format"),
        password: z.string().min(8, "Password must be at least 8 characters"),
        name: z.string().trim().min(2, "Name must be at least 2 characters").max(120).optional(),
        organizationName: z.string().trim().min(2, "Organization name must be at least 2 characters").max(120),
        slug: z.preprocess(
            (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
            z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Slug must be lowercase alphanumeric/dashes").nullable().optional()
        ),
        domain: z.preprocess(
            (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
            z.string().trim().max(120).nullable().optional()
        )
    })
});

export const loginSchema = z.object({
    body: z.object({
        email: z.string().email("Invalid email format"),
        password: z.string().min(1, "Password is required")
    })
});

// POST /auth/me/restore — cancels a pending account deletion. Takes credentials rather than
// a bearer token because requesting deletion revokes every session.
export const restoreAccountSchema = z.object({
    body: z.object({
        email: z.string().email("Invalid email format"),
        password: z.string().min(1, "Password is required")
    })
});

export const revokeSessionsSchema = z.object({
    body: z.object({
        sessionIds: z.array(z.guid("Invalid session ID")).min(1).max(500)
    })
});

export const projectCreateSchema = z.object({
    body: z.object({
        name: z.string().trim().min(1, "Project name is required").max(100),
        description: z.string().trim().max(1000).nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional()
    })
});

export const projectIdParamSchema = z.object({
    params: z.object({ id: z.guid("Invalid project ID") })
});

export const createApiKeySchema = z.object({
    body: z.object({
        name: z.string().trim().min(1, "Key name required").max(100),
        scopes: z.array(z.enum(['read', 'write', 'admin'])).min(1).optional(),
        expiresInDays: z.number().finite().positive().max(3650).optional()
    })
});

// base64url(sha256(verifier)) is always 43 characters; the verifier is 43 to 128 of the same alphabet.
export const cliAuthorizeSchema = z.object({
    body: z.object({
        challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid challenge"),
        name: z.string().trim().min(1, "Key name required").max(100),
        scopes: z.array(z.enum(['read', 'write', 'admin'])).min(1).max(3).optional(),
        expiresInDays: z.number().int().min(1).max(365).optional()
    })
});

export const cliTokenSchema = z.object({
    body: z.object({
        code: z.string().min(16).max(4096),
        verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/, "Invalid verifier")
    })
});

export const apiKeyIdParamSchema = z.object({
    params: z.object({ id: z.guid("Invalid API key ID") })
});

export const projectUpdateSchema = z.object({
    params: z.object({ id: z.guid("Invalid project ID") }),
    body: z.object({
        name: z.string().trim().min(1, "Project name is required").max(100).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        settings: z.record(z.string(), z.any()).optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        expectedTeamId: z.guid("Invalid expected team ID").nullable().optional()
    })
});

// --- Analysis routes (BE-06: these previously took raw req.body with no schema) ---

// Generic `:id` param check for routes that don't take a meaningful body (finalize,
// validate, getChatHistory) — still worth validating so a malformed ID
// gets a clean 400 instead of falling through to a Prisma cast error.
export const idParamSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") })
});

export const projectGraphQuerySchema = z.object({
    params: z.object({ id: z.guid("Invalid project ID") }),
    query: z.object({ analysisId: z.guid("Invalid analysis ID").optional() }).optional()
});

/**
 * Resume, optionally on a different model.
 *
 * Only the model may be changed — not the prompt, the format, or anything else that would
 * make the already-completed stages in the checkpoint inconsistent with the ones still to run.
 * Zod strips unknown keys, so that restriction is enforced by omission.
 */
export const resumeAnalysisSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).optional(),
        modelName: z.string().min(1).max(200).optional()
    }).superRefine(requireModelNameForByokProvider).optional()
});

export const getAnalysisSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    query: z.object({
        mode: z.string().optional(),
        view: z.enum(['compact', 'full']).optional()
    }).passthrough().optional()
});

export const rootIdParamSchema = z.object({
    params: z.object({ rootId: z.guid("Invalid root ID") })
});

// DELETE /api/analysis/:id — `chain=true` deletes the entire rootId lineage in one
// shot; omitted/false restricts deletion to a childless leaf version (see BE-19/Phase 5
// reconciliation — avoids orphaning parentId pointers on a partial delete).
export const deleteAnalysisSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    query: z.object({ chain: z.enum(['true', 'false']).optional() }).optional()
});

export const diffParamSchema = z.object({
    params: z.object({
        id1: z.guid("Invalid analysis ID"),
        id2: z.guid("Invalid analysis ID")
    })
});

// Cross-format document keys: pipeline-derived analysis attached to every result
// regardless of which standard produced it, so they aren't in any format's section list.
const CROSS_FORMAT_RESULT_KEYS = [
    'projectTitle',
    'systemArchitecture',
    'qualityAudit',
    'benchmarks',
    'alignmentResult',
    'layer3Status',
    'diff',
    'missingLogic',
    'contradictions'
];

// updateAnalysis merges `resultUpdates` directly into the stored resultJson — this
// whitelists which top-level SRS keys may be overwritten (unlisted keys are stripped, not
// just rejected, since the schema has no .passthrough()).
//
// The section half is derived from the format registry rather than hand-listed. Hand-listed
// it only ever covered IEEE 830's sections, so an edit to a Volere, ISO 29148 or Agile PRD
// section — from the web editor or from `sra push` — was silently dropped by validation.
const writableResultKeys = Object.fromEntries(
    [...new Set([...CROSS_FORMAT_RESULT_KEYS, ...listAllSectionIds()])].map(key => [key, z.any().optional()])
);
writableResultKeys.customSections = z.record(z.string(), z.any()).optional();

export const updateAnalysisSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        metadata: z.record(z.string(), z.any()).optional(),
        inPlace: z.boolean().optional(),
        skipAlignment: z.boolean().optional(),
        expectedVersion: z.number().int().min(1).optional(),
        expectedContentRevision: z.number().int().min(0).optional(),
        ...writableResultKeys
    })
});

export const finalizeAnalysisSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        expectedContentRevision: z.number().int().min(0).optional(),
        idempotencyKey: z.string().min(8).max(128).optional()
    }).optional()
});

export const chatSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        message: z.string().min(1, "Message cannot be empty").max(10000, "Message is too long"),
        clientMessageId: z.guid("Invalid client message ID").optional()
    })
});

export const regenerateSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        improvementNotes: z.string().min(1, "Improvement notes are required").max(5000),
        affectedSections: z.array(z.string()).optional()
    })
});

export const autoFixSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        issueId: z.string().min(1, "Issue ID is required")
    })
});

export const expandFeatureSchema = z.object({
    body: z.object({
        name: z.string().min(1, "Feature name is required").max(200),
        prompt: z.string().min(1, "Prompt is required").max(5000),
        settings: clientAiSettingsSchema.optional()
    })
});

export const repairDiagramSchema = z.object({
    body: z.object({
        code: z.string().min(1, "Diagram code is required").max(20000),
        error: z.string().min(1, "Error message is required").max(2000),
        settings: clientAiSettingsSchema.optional(),
        syntaxExplanation: z.string().max(5000).optional()
    })
});

// POST /validation took `req.body` whole, with no schema at all, and passed it to an LLM.
// The only guard was Express's 10mb JSON limit, so a caller could post megabytes of
// arbitrary structure into a paid generation call. `settings` goes through the same shared
// schema as every other AI route so `systemPrompt`/`apiKey` are stripped here too — this
// route reads `srsData?.settings` directly and would otherwise be the one way around it.
//
// The body itself stays a passthrough: it is a whole SRS document, and `validateRequirements`
// stringifies it wholesale into the LLM prompt regardless of shape — enumerating every field
// would mean a schema per drafting standard (IEEE 830, ISO 29148, Volere, Agile PRD each have
// materially different conventions per srs_drafting_standard.js), which this route has no
// format context to pick between. What `.passthrough()` at the root must not do is wave
// through the top-level shape unconstrained — a `superRefine` bounds both field count and
// total serialized size, so an oversized or deeply-padded object still gets rejected before
// it reaches the LLM call.
const MAX_TOP_LEVEL_KEYS = 100;
const MAX_BODY_BYTES = 200_000;
export const validateRequirementsSchema = z.object({
    body: z.object({
        settings: clientAiSettingsSchema.optional(),
        details: z.object({
            projectName: z.object({ content: z.string().max(500).optional() }).passthrough().optional(),
            fullDescription: z.object({ content: z.string().max(50000).optional() }).passthrough().optional()
        }).passthrough().optional()
    }).passthrough().superRefine((body, ctx) => {
        if (Object.keys(body).length > MAX_TOP_LEVEL_KEYS) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Request body has too many top-level fields (max ${MAX_TOP_LEVEL_KEYS})`
            });
        }
        if (JSON.stringify(body).length > MAX_BODY_BYTES) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Request body is too large (max ${MAX_BODY_BYTES} bytes)`
            });
        }
    })
});

// POST /reuse/suggest embeds `query` and runs a vector search. Unbounded, it was an
// embedding call sized by the caller.
export const reuseSuggestSchema = z.object({
    body: z.object({
        query: z.string().min(1, "Search query is required").max(5000),
        type: z.string().max(100).optional()
    })
});

export const providerKeyBodySchema = z.object({
    body: z.object({
        provider: z.enum(CANONICAL_PROVIDERS),
        apiKey: z.string().min(1, "API key is required").max(500),
        label: z.string().max(100).optional()
    })
});

export const indexingChoiceSchema = z.object({
    body: z.object({
        // null = the shared platform indexing.
        provider: z.enum(['GEMINI', 'OPENAI']).nullable()
    })
});

export const sharedKnowledgeSchema = z.object({
    body: z.object({
        contribute: z.boolean().optional(),
        use: z.boolean().optional()
    }).refine((b) => b.contribute !== undefined || b.use !== undefined, { message: 'Provide contribute or use' })
});

export const providerParamSchema = z.object({
    params: z.object({
        provider: z.enum(CANONICAL_PROVIDERS)
    })
});

export const verifyProviderKeySchema = z.object({
    body: z.object({
        provider: z.enum(CANONICAL_PROVIDERS),
        apiKey: z.string().min(1, "API key is required").max(500)
    })
});

const SAFE_PDF_ASSET_PATH = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+\.(?:png|jpe?g)$/;

export const exportPdfSchema = z.object({
    body: z.object({
        tex: z.string().min(1, "LaTeX source is required").max(2_000_000, "LaTeX source exceeds 2MB limit"),
        filename: z.string().max(180).optional(),
        assets: z.record(
            z.string().regex(SAFE_PDF_ASSET_PATH, "Unsafe or unsupported asset path"),
            z.string().max(4_000_000)
        ).refine((obj) => Object.keys(obj).length <= 25, "Too many diagram assets (max 25)").optional()
    })
});

export const createInviteSchema = z.object({
    params: z.object({ id: z.guid("Invalid project ID") }),
    body: z.object({
        role: z.enum(['EDITOR', 'VIEWER']).default('EDITOR'),
        email: z.string().email("Invalid email format").optional(),
        expiresInDays: z.number().int().min(1).max(30).optional()
    })
});

export const acceptInviteSchema = z.object({
    body: z.object({
        token: z.string().min(16, "Invite token is required").max(256)
    })
});

export const memberParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid project ID"),
        memberId: z.guid("Invalid member ID")
    })
});

export const inviteParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid project ID"),
        inviteId: z.guid("Invalid invite ID")
    })
});

export const updateMemberRoleSchema = z.object({
    params: z.object({
        id: z.guid("Invalid project ID"),
        memberId: z.guid("Invalid member ID")
    }),
    body: z.object({
        role: z.enum(['EDITOR', 'VIEWER'])
    })
});

export const collabAnalysisParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid analysis ID")
    })
});

export const collabSyncSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        docEpoch: z.guid("Invalid document epoch"),
        clientRequestId: z.string().min(8).max(128),
        updateBase64: z.string().min(4).max(524_288),
        stateVectorBase64: z.string().min(2).max(65_536).optional()
    })
});

export const collabPresenceSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        tabId: z.string().min(4).max(64).regex(/^[a-zA-Z0-9_-]+$/),
        activeSectionId: z.string().max(64).regex(/^[a-zA-Z0-9._-]*$/).nullable().optional(),
        editingLabel: z.string().max(80).nullable().optional(),
        fieldPath: z.string().max(160).regex(/^[a-zA-Z0-9._:-]*$/).nullable().optional(),
        selectionStartRelBase64: z.string().max(1024).nullable().optional(),
        selectionEndRelBase64: z.string().max(1024).nullable().optional(),
        status: z.enum(['viewing', 'editing', 'away']).optional()
    })
});

export const listCommentsSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    query: z.object({
        status: z.enum(['OPEN', 'RESOLVED', 'ORPHANED', 'ALL']).optional(),
        sectionId: z.string().max(64).regex(/^[a-zA-Z0-9._-]*$/).optional()
    }).optional()
});

export const createCommentSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        sectionId: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9._-]+$/),
        fieldPath: z.string().trim().max(160).regex(/^[a-zA-Z0-9._:-]*$/).nullable().optional(),
        parentId: z.guid("Invalid parent comment ID").nullable().optional(),
        anchorQuote: z.string().max(300).nullable().optional(),
        anchorStartRel: z.string().max(1024).nullable().optional(),
        anchorEndRel: z.string().max(1024).nullable().optional(),
        anchorEpoch: z.guid("Invalid anchor epoch").nullable().optional(),
        body: z.string().trim().min(1, "Comment cannot be empty").max(2000)
    })
});

export const updateCommentSchema = z.object({
    params: z.object({
        id: z.guid("Invalid analysis ID"),
        commentId: z.guid("Invalid comment ID")
    }),
    body: z.object({
        status: z.enum(['OPEN', 'RESOLVED']).optional(),
        body: z.string().trim().min(1, "Comment cannot be empty").max(2000).optional()
    }).refine((v) => v.status !== undefined || v.body !== undefined, {
        message: "Provide status or body to update"
    })
});

export const commentParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid analysis ID"),
        commentId: z.guid("Invalid comment ID")
    })
});

export const teamParamSchema = z.object({
    params: z.object({ id: z.guid("Invalid team ID") })
});

export const createTeamSchema = z.object({
    body: z.object({
        name: z.string().trim().min(2, "Team name must be at least 2 characters").max(80),
        description: z.string().trim().max(500).nullable().optional()
    })
});

export const updateTeamSchema = z.object({
    params: z.object({ id: z.guid("Invalid team ID") }),
    body: z.object({
        name: z.string().trim().min(2, "Team name must be at least 2 characters").max(80).optional(),
        description: z.string().trim().max(500).nullable().optional()
    }).refine((v) => v.name !== undefined || v.description !== undefined, {
        message: "Provide name or description to update"
    })
});

export const createTeamInviteSchema = z.object({
    params: z.object({ id: z.guid("Invalid team ID") }),
    body: z.object({
        role: z.enum(['ADMIN', 'EDITOR', 'VIEWER']).default('EDITOR'),
        email: z.string().trim().email("Invalid email format").optional(),
        expiresInDays: z.number().int().min(1).max(30).optional()
    })
});

export const acceptTeamInviteSchema = z.object({
    body: z.object({
        token: z.string().min(16, "Invite token is required").max(256)
    })
});

export const updateTeamMemberRoleSchema = z.object({
    params: z.object({
        id: z.guid("Invalid team ID"),
        memberId: z.guid("Invalid member ID")
    }),
    body: z.object({
        role: z.enum(['ADMIN', 'EDITOR', 'VIEWER'])
    })
});

export const teamMemberParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid team ID"),
        memberId: z.guid("Invalid member ID")
    })
});

export const teamInviteParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid team ID"),
        inviteId: z.guid("Invalid invite ID")
    })
});

export const assignTeamProjectSchema = z.object({
    params: z.object({ id: z.guid("Invalid team ID") }),
    body: z.object({
        projectId: z.guid("Invalid project ID"),
        expectedTeamId: z.guid("Invalid expected team ID").nullable().optional()
    })
});

export const teamProjectParamSchema = z.object({
    params: z.object({
        id: z.guid("Invalid team ID"),
        projectId: z.guid("Invalid project ID")
    })
});

export const getAnalysisContractsSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    query: z.object({
        type: z.string().trim().max(120).optional()
    }).optional()
});

export const baselineSubmitSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        notes: z.string().trim().max(1000).nullable().optional()
    }).optional()
});

export const baselineReviewSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        decision: z.enum(['APPROVE', 'REQUEST_CHANGES', 'REOPEN']),
        notes: z.string().trim().max(1000).nullable().optional(),
        expectedContentHash: z.string().trim().min(16).max(128).nullable().optional()
    })
});

export const changeImpactSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        reqIds: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
        maxDepth: z.number().int().min(1).max(5).optional()
    }).optional()
});

export const traceabilityLinksSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        links: z.array(z.object({
            reqId: z.string().trim().min(1).max(64),
            filePath: z.string().trim().min(1).max(400),
            status: z.enum(['PROPOSED', 'PARTIAL', 'VERIFIED', 'FAILED', 'PENDING', 'proposed', 'partial', 'verified', 'failed', 'pending']).optional()
        })).min(1).max(200)
    })
});

export const ingestBriefSchema = z.object({
    body: z.object({
        filename: z.string().trim().min(1, "Filename is required").max(200),
        mimeType: z.string().trim().max(120).nullable().optional(),
        base64Data: z.string().max(14_000_000).nullable().optional(),
        textData: z.string().max(500_000).nullable().optional(),
        projectId: z.guid("Invalid project ID").nullable().optional(),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional()
    }).refine((v) => Boolean(v.base64Data || v.textData), {
        message: "Provide base64Data or textData to ingest"
    })
});

export const createTemplateSchema = z.object({
    body: z.object({
        name: z.string().trim().min(2, "Template name must be at least 2 characters").max(120),
        slug: z.string().trim().max(80).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        category: z.enum(['SRS', 'URS', 'FRS', 'DS', 'IQ', 'OQ', 'PQ', 'RTM', 'PRD', 'CUSTOM']).default('CUSTOM'),
        scope: z.enum(['PERSONAL', 'TEAM', 'ORGANIZATION']).optional(),
        organizationId: z.guid("Invalid organization ID").nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        formatSpecJson: z.record(z.string(), z.any()),
        exportProfileJson: z.record(z.string(), z.any()).nullable().optional(),
        isDefault: z.boolean().optional()
    })
});

export const updateTemplateSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        name: z.string().trim().min(2).max(120).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        category: z.enum(['SRS', 'URS', 'FRS', 'DS', 'IQ', 'OQ', 'PQ', 'RTM', 'PRD', 'CUSTOM']).optional(),
        formatSpecJson: z.record(z.string(), z.any()).optional(),
        exportProfileJson: z.record(z.string(), z.any()).nullable().optional(),
        isDefault: z.boolean().optional(),
        isArchived: z.boolean().optional(),
        publishNewVersion: z.boolean().optional(),
        inPlace: z.boolean().optional()
    })
});

export const createBlueprintSchema = z.object({
    body: z.object({
        organizationId: z.guid("Invalid organization ID"),
        name: z.string().trim().min(2).max(120),
        slug: z.string().trim().max(80).optional(),
        description: z.string().trim().max(1000).nullable().optional(),
        documentsJson: z.array(z.object({
            slotKey: z.string().trim().min(1).max(64),
            title: z.string().trim().min(1).max(120),
            category: z.enum(['SRS', 'URS', 'FRS', 'DS', 'IQ', 'OQ', 'PQ', 'RTM', 'PRD', 'CUSTOM']),
            templateId: z.string().trim().min(1).max(120),
            dependsOn: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
            idPrefix: z.string().trim().max(24).optional(),
            required: z.boolean().optional()
        })).min(1).max(20),
        isDefault: z.boolean().optional()
    })
});

export const orgParamSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) })
});

const orgEmbeddingPolicySchema = z.object({
    mode: z.enum([
        'lexical_only',
        'zero_third_party_tei',
        'org_byok_openai',
        'org_byok_gemini',
        'platform_hybrid'
    ]).optional(),
    provisioningStatus: z.enum(['PENDING_DEDICATED_TEI', 'ACTIVE', 'SUSPENDED']).optional(),
    privateTeiUrl: z.string().trim().max(512).nullable().optional(),
    privateTeiToken: z.string().trim().max(512).nullable().optional(),
    clearPrivateTeiToken: z.boolean().optional(),
    allowThirdPartyEmbeddings: z.boolean().optional(),
    openaiModel: z.string().trim().max(120).optional(),
    geminiModel: z.string().trim().max(120).regex(/^[a-z0-9][a-z0-9.-]*$/i).optional()
}).passthrough();

const orgSecurityPolicySchema = z.object({
    restrictInvitesToDomain: z.boolean().optional(),
    watermarkExports: z.boolean().optional(),
    confidentialityLabel: z.string().trim().max(120).nullable().optional(),
    ssoRequested: z.boolean().optional(),
    ipAllowlistNotes: z.string().trim().max(400).nullable().optional(),
    customSecurityApprovals: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    customApprovalNotes: z.string().trim().max(2000).nullable().optional()
}).passthrough();

// Policies enforced server-side are type-checked on the way in; "false" as a string
// would otherwise read as on, and a misspelt format or embedding mode would silently fail.
const orgPoliciesSchema = z.object({
    defaultFormatId: z.string().refine(
        (val) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, val),
        { message: 'Unsupported format identifier' }
    ).optional(),
    defaultTemplateId: z.string().trim().min(1).max(120).nullable().optional(),
    defaultSuiteBlueprintId: z.string().trim().min(1).max(120).nullable().optional(),
    complianceProfile: z.string().trim().max(120).nullable().optional(),
    customComplianceProfile: z.string().trim().max(500).nullable().optional(),
    // Not asked any more. A saved value stays; a null here would wipe it, so it is refused.
    region: z.enum(['US', 'EU', 'INDIA', 'APAC']).optional(),
    idPrefix: z.string().trim().max(24).nullable().optional(),
    idPrefixesByCategory: z.record(z.string().trim().min(1).max(32), z.string().trim().min(1).max(24)).optional(),
    customPrefixNotes: z.string().trim().max(1000).nullable().optional(),
    preferredProviders: z.array(z.string().trim().min(1).max(80)).max(25).optional(),
    pinnedFormatIds: z.array(
        z.string().refine(
            (val) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, val),
            { message: 'Unsupported format identifier in pinnedFormatIds' }
        )
    ).max(30).optional(),
    requireOrgProviderKeys: z.boolean().optional(),
    // false: drafts inside this organization never draw on the shared pool. The organization's own
    // documents are never part of it either way.
    allowSharedKnowledge: z.boolean().optional(),
    security: orgSecurityPolicySchema.optional(),
    embeddings: orgEmbeddingPolicySchema.optional()
}).passthrough();

const onboardingReferenceFileSchema = z.object({
    id: z.string().trim().min(1).max(120).optional(),
    artifactId: z.string().trim().min(1).max(120).optional(),
    filename: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().max(120).nullable().optional(),
    byteSize: z.number().int().nonnegative().optional(),
    sha256: z.string().trim().max(128).optional(),
    excerpt: z.string().trim().max(5000).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    uploadedAt: z.string().trim().max(64).optional()
});

export const orgOnboardingFileSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        filename: z.string().trim().min(1, 'Filename is required').max(200),
        mimeType: z.string().trim().max(120).nullable().optional(),
        base64Data: z.string().max(14_000_000).nullable().optional(),
        textData: z.string().max(500_000).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional()
    }).refine((v) => Boolean(v.base64Data || v.textData), {
        message: 'Provide base64Data or textData to upload an onboarding file'
    })
});

const FORBIDDEN_ONBOARDING_KEY_FIELDS = ['apiKey', 'apiKeys', 'rawKey', 'secret', 'providerKeys', 'keys'];

export const orgOnboardingSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        organizationName: z.string().trim().min(2).max(120).optional(),
        domain: z.string().trim().max(120).nullable().optional(),
        // Required for a request to our team (checked in the service); optional when a paid organization just saves.
        opsContactEmail: z.string().trim().email('Valid technical contact email is required').optional(),
        complianceProfile: z.string().trim().min(1).max(120),
        customComplianceProfile: z.string().trim().max(500).nullable().optional(),
        // No longer asked: nothing uses it. An older open page may still send one, and a saved value stays.
        region: z.enum(['US', 'EU', 'INDIA', 'APAC']).optional(),
        idPrefix: z.string().trim().max(24).optional(),
        idPrefixesByCategory: z.record(z.string().trim().min(1).max(32), z.string().trim().min(1).max(24)).optional(),
        customPrefixNotes: z.string().trim().max(1000).nullable().optional(),
        preferredProviders: z.array(z.string().trim().min(1).max(80)).max(25).default([]),
        otherProviders: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
        otherProvidersNotes: z.string().trim().max(2000).nullable().optional(),
        requireOrgProviderKeys: z.boolean().default(false),
        indexingMode: z.enum(['lexical_only', 'zero_third_party_tei', 'org_byok_openai', 'org_byok_gemini', 'platform_hybrid', 'custom']),
        needsDedicatedTei: z.boolean().default(false),
        privateTeiUrl: z.string().trim().max(512).nullable().optional(),
        privateTeiToken: z.string().trim().max(512).nullable().optional(),
        clearPrivateTeiToken: z.boolean().optional(),
        customIndexingProvider: z.string().trim().max(200).nullable().optional(),
        customIndexingNotes: z.string().trim().max(2000).nullable().optional(),
        networkNotes: z.string().trim().max(1000).nullable().optional(),
        pinnedFormatIds: z.array(
            z.string().refine(
                (val) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, val),
                { message: 'Unsupported built-in standard identifier' }
            )
        ).min(1, 'Select at least one standard').max(30),
        defaultFormatId: z.string().refine(
            (val) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, val),
            { message: 'Unsupported default format identifier' }
        ).optional(),
        defaultTemplateId: z.string().trim().min(1).max(120).nullable().optional(),
        defaultSuiteBlueprintId: z.string().trim().min(1).max(120).nullable().optional(),
        baselineRulesByCategory: z.record(
            z.string(),
            z.object({ requiredApproverRole: z.enum(['APPROVER', 'STANDARDS_ARCHITECT', 'ADMIN', 'OWNER']) })
        ).optional(),
        restrictInvitesToDomain: z.boolean().default(false),
        watermarkExports: z.boolean().default(false),
        confidentialityLabel: z.string().trim().max(120).nullable().optional(),
        ssoRequested: z.boolean().default(false),
        ipAllowlistNotes: z.string().trim().max(400).nullable().optional(),
        customSecurityApprovals: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
        customApprovalNotes: z.string().trim().max(2000).nullable().optional(),
        customSetupNotes: z.string().trim().max(10_000).nullable().optional(),
        referenceFiles: z.array(onboardingReferenceFileSchema).max(50).optional(),
        starterTeams: z.array(z.string().trim().min(2).max(80)).max(20).optional()
    }).passthrough().superRefine((val, ctx) => {
        for (const field of FORBIDDEN_ONBOARDING_KEY_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(val, field) && val[field] !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: [field],
                    message: 'API keys cannot be submitted during onboarding; select providers only and add keys under Settings after provisioning.'
                });
            }
        }
        const hasAnyProvider = (val.preferredProviders?.length || 0) > 0
            || (val.otherProviders?.length || 0) > 0
            || Boolean(val.otherProvidersNotes?.trim());
        if (!hasAnyProvider) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['preferredProviders'],
                message: 'Select at least one AI provider or specify custom provider details.'
            });
        }
        if (val.complianceProfile === 'Custom' && !val.customComplianceProfile?.trim()) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['customComplianceProfile'],
                message: 'Describe your custom compliance or engineering framework.'
            });
        }
    })
});

export const orgTestTeiSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        url: z.string().trim().max(512).nullable().optional(),
        token: z.string().trim().max(512).nullable().optional()
    }).optional()
});

export const createOrgSchema = z.object({
    body: z.object({
        name: z.string().trim().min(2, "Organization name must be at least 2 characters").max(120),
        slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "Slug must be lowercase alphanumeric/dashes").optional(),
        domain: z.string().trim().max(120).nullable().optional(),
        branding: z.record(z.string(), z.any()).nullable().optional(),
        policies: orgPoliciesSchema.nullable().optional()
    })
});

export const updateOrgSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        name: z.string().trim().min(2).max(120).optional(),
        domain: z.string().trim().max(120).nullable().optional(),
        branding: z.record(z.string(), z.any()).nullable().optional(),
        policies: orgPoliciesSchema.nullable().optional()
    }).refine((b) => Object.keys(b).length > 0, { message: 'Provide at least one field to update' })
});

export const createOrgInviteSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        role: z.enum(['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR']).default('MEMBER'),
        email: z.string().email().nullable().optional(),
        expiresInDays: z.number().int().min(1).max(30).optional()
    })
});

export const acceptOrgInviteSchema = z.object({
    body: z.object({
        token: z.string().trim().min(10, "Invite token is required")
    })
});

export const updateOrgMemberRoleSchema = z.object({
    params: z.object({
        id: z.string().trim().min(1),
        memberId: z.string().trim().min(1)
    }),
    body: z.object({
        role: z.enum(['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR'])
    })
});

export const attachTeamOrgSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        teamId: z.guid("Invalid team ID")
    })
});

export const createOrgTeamSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(500).nullable().optional()
    })
});

export const createOrgProjectSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional()
    })
});

export const orgProviderKeySchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        provider: z.enum(CANONICAL_PROVIDERS),
        apiKey: z.string().min(1).max(500),
        label: z.string().max(100).nullable().optional()
    })
});

export const importSrsSchema = z.object({
    body: z.object({
        filename: z.string().trim().min(1, "Filename is required").max(200),
        mimeType: z.string().trim().max(120).nullable().optional(),
        base64Data: z.string().max(14_000_000).nullable().optional(),
        textData: z.string().max(500_000).nullable().optional(),
        projectId: z.guid("Invalid project ID").nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        organizationId: z.guid("Invalid organization ID").nullable().optional(),
        templateId: z.string().trim().max(120).nullable().optional(),
        formatId: z.string().trim().max(120).nullable().optional(),
        inferCustomTemplate: z.boolean().optional(),
        title: z.string().trim().max(200).nullable().optional(),
        dryRun: z.boolean().optional(),
        suiteId: z.guid("Invalid suite ID").nullable().optional(),
        suiteSlotKey: z.string().trim().min(1).max(64).nullable().optional(),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional()
    }).refine((v) => Boolean(v.base64Data || v.textData), {
        message: "Provide base64Data or textData to import"
    })
});

export const importMergeSrsSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        filename: z.string().trim().min(1, "Filename is required").max(200),
        mimeType: z.string().trim().max(120).nullable().optional(),
        base64Data: z.string().max(14_000_000).nullable().optional(),
        textData: z.string().max(500_000).nullable().optional(),
        dryRun: z.boolean().optional(),
        inPlace: z.boolean().optional()
    }).refine((v) => Boolean(v.base64Data || v.textData), {
        message: "Provide base64Data or textData to merge"
    })
});

export const evolveSrsSchema = z.object({
    params: z.object({ id: z.guid("Invalid analysis ID") }),
    body: z.object({
        changeRequest: z.string().trim().min(3, "Change request description is required").max(10_000),
        dryRun: z.boolean().optional()
    })
});

export const compileTemplateUploadSchema = z.object({
    body: z.object({
        filename: z.string().trim().min(1, "Filename is required").max(200),
        mimeType: z.string().trim().max(120).nullable().optional(),
        base64Data: z.string().max(14_000_000).nullable().optional(),
        textData: z.string().max(500_000).nullable().optional(),
        name: z.string().trim().max(120).nullable().optional(),
        category: z.enum(['SRS', 'URS', 'FRS', 'DS', 'IQ', 'OQ', 'PQ', 'RTM', 'PRD', 'CUSTOM']).optional(),
        scope: z.enum(['PERSONAL', 'TEAM', 'ORGANIZATION']).optional(),
        organizationId: z.guid("Invalid organization ID").nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        idPrefix: z.string().trim().max(16).nullable().optional(),
        save: z.boolean().optional()
    }).refine((v) => Boolean(v.base64Data || v.textData), {
        message: "Provide base64Data or textData to compile a template"
    })
});

const SUITE_TRACE_RELATIONS = [
    'DERIVES',
    'DESIGNED_BY',
    'VERIFIED_BY_IQ',
    'VERIFIED_BY_OQ',
    'VERIFIED_BY_PQ',
    'CONSOLIDATES',
    'RELATED'
];

const suiteCustomNodeSchema = z.object({
    slotKey: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,40}$/i, "Slot key must be alphanumeric/dashes"),
    label: z.string().trim().min(1).max(120).optional(),
    title: z.string().trim().min(1).max(120).optional(),
    category: z.enum(DOCUMENT_CATEGORIES).optional(),
    templateId: z.string().trim().max(120).optional(),
    formatId: z.string().trim().max(120).optional(),
    dependsOn: z.array(z.string().trim().min(1).max(64)).max(12).optional(),
    upstreamSlots: z.array(z.string().trim().min(1).max(64)).max(12).optional(),
    traceRelation: z.enum(SUITE_TRACE_RELATIONS).optional(),
    required: z.boolean().optional()
});

const slotOverrideSchema = z.object({
    label: z.string().trim().min(1).max(120).optional(),
    templateId: z.string().trim().max(120).nullable().optional(),
    formatId: z.string().trim().max(120).optional()
});

export const createSuiteSchema = z.object({
    body: z.object({
        name: z.string().trim().min(2, "Suite name is required").max(160),
        description: z.string().trim().max(2000).nullable().optional(),
        blueprintId: z.string().trim().min(1).max(120).default('gamp5-validation'),
        organizationId: z.guid("Invalid organization ID").nullable().optional(),
        projectId: z.guid("Invalid project ID").nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        systemBrief: z.string().trim().max(20_000).optional(),
        customNodes: z.array(suiteCustomNodeSchema).min(1).max(16).nullable().optional(),
        slotOverrides: z.record(z.string().trim().min(1).max(64), slotOverrideSchema).nullable().optional()
    })
});

export const generateSuiteChainSchema = z.object({
    body: z.object({
        name: z.string().trim().min(2, "Suite name is required").max(160),
        description: z.string().trim().max(2000).nullable().optional(),
        blueprintId: z.string().trim().min(1).max(120).default('urs-frs-dsw'),
        organizationId: z.guid("Invalid organization ID").nullable().optional(),
        projectId: z.guid("Invalid project ID").nullable().optional(),
        teamId: z.guid("Invalid team ID").nullable().optional(),
        systemBrief: z.string().trim().min(3, "System brief is required").max(20_000),
        mode: z.enum(['ai', 'scaffold']).default('ai'),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional(),
        customNodes: z.array(suiteCustomNodeSchema).min(1).max(16).nullable().optional(),
        slotOverrides: z.record(z.string().trim().min(1).max(64), slotOverrideSchema).nullable().optional()
    })
});

export const generateAllNodesSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID")
    }),
    body: z.object({
        mode: z.enum(['ai', 'scaffold']).default('ai'),
        systemBriefOverride: z.string().trim().max(20_000).nullable().optional(),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional(),
        overwriteCompleted: z.boolean().optional(),
        slotKeys: z.array(z.string().trim().min(1).max(64)).max(16).nullable().optional()
    }).optional()
});

export const createSuiteFromAnalysisSchema = z.object({
    params: z.object({
        analysisId: z.guid("Invalid analysis ID")
    }),
    body: z.object({
        name: z.string().trim().min(2).max(160).nullable().optional(),
        description: z.string().trim().max(2000).nullable().optional(),
        blueprintId: z.string().trim().min(1).max(120).default('urs-frs-dsw'),
        sourceSlotKey: z.string().trim().min(1).max(64).nullable().optional(),
        autoGenerateRemaining: z.boolean().default(false),
        mode: z.enum(['ai', 'scaffold']).default('ai'),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional(),
        systemBrief: z.string().trim().max(20_000).nullable().optional(),
        customNodes: z.array(suiteCustomNodeSchema).min(1).max(16).nullable().optional()
    }).optional()
});

export const attachSuiteNodeSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID"),
        slotKey: z.string().trim().min(1).max(64)
    }),
    body: z.object({
        analysisId: z.guid("Invalid analysis ID")
    })
});

export const generateSuiteNodeSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID"),
        slotKey: z.string().trim().min(1).max(64)
    }),
    body: z.object({
        templateId: z.string().trim().max(120).nullable().optional(),
        formatId: z.string().trim().max(120).nullable().optional(),
        systemBriefOverride: z.string().trim().max(20_000).nullable().optional(),
        mode: z.enum(['ai', 'scaffold']).default('scaffold'),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional()
    }).optional()
});

export const syncSuspectNodeSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID"),
        slotKey: z.string().trim().min(1).max(64)
    }),
    body: z.object({
        mode: z.enum(['ai', 'scaffold']).default('ai'),
        modelProvider: z.enum(PROVIDER_INPUT_VALUES).nullable().optional(),
        modelName: z.string().trim().min(1).max(200).nullable().optional(),
        guidance: z.string().trim().max(4000).nullable().optional()
    }).optional()
});

export const createSuiteTraceSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID")
    }),
    body: z.object({
        upstreamAnalysisId: z.guid("Invalid upstream analysis ID"),
        upstreamReqId: z.string().trim().min(1).max(120),
        downstreamAnalysisId: z.guid("Invalid downstream analysis ID"),
        downstreamReqId: z.string().trim().min(1).max(120),
        relationType: z.enum(SUITE_TRACE_RELATIONS).default('DERIVES')
    })
});

export const deleteSuiteTraceSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID"),
        traceId: z.guid("Invalid trace link ID")
    })
});

export const resolveSuiteTraceSchema = z.object({
    params: z.object({
        id: z.guid("Invalid suite ID"),
        traceId: z.guid("Invalid trace link ID")
    }),
    body: z.object({
        isSuspect: z.boolean().default(false)
    }).optional()
});

export const orgBillingPreviewSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        cycle: z.enum(['monthly', 'annual']),
        people: z.number().int().min(1).max(10000),
        serverRegion: z.string().trim().max(32).nullable().optional(),
        // Ignored. Billing no longer asks for a data region; older open pages may still send one.
        dataRegion: z.string().trim().max(32).nullable().optional(),
        billingCountry: z.string().trim().min(2).max(2).nullable().optional()
    })
});

export const orgBillingCheckoutSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        cycle: z.enum(['monthly', 'annual']),
        people: z.number().int().min(1).max(10000),
        serverRegion: z.string().trim().max(32).nullable().optional(),
        dataRegion: z.string().trim().max(32).nullable().optional()
    })
});

export const orgQuoteRequestSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        cycle: z.enum(['monthly', 'annual']),
        people: z.number().int().min(1).max(10000),
        serverRegion: z.string().trim().max(32).nullable().optional(),
        contactEmail: z.string().trim().toLowerCase().email().max(254),
        note: z.string().trim().max(1000).nullable().optional()
    })
});

export const orgPlanChangeSchema = z.object({
    params: z.object({ id: z.string().trim().min(1) }),
    body: z.object({
        people: z.number().int().min(1).max(10000),
        serverRegion: z.string().trim().max(32).nullable().optional()
    })
});
