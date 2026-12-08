import { BaseAgent } from './BaseAgent.js';
import logger from '../config/logger.js';
import { constructMasterPrompt } from '../utils/prompts.js';
import { SRSShellSchema, SRSFeaturesSchema, SRSRequirementsSchema, SRSAppendicesSchema } from '../utils/aiSchemas.js';
import { buildFormatSchema, buildFormatGuidelines } from '../formats/index.js';
import { attachMermaidToDfd, normalizeDfdLevels } from '../utils/dfdMermaid.js';
import { TEMPERATURES } from '../utils/llmGenerationConfig.js';
import { sanitizePromptBlock } from '../utils/promptSanitizer.js';
import {
  stringifyForPrompt,
  compactShellForFeatures,
  compactSectionsForRequirements,
  compactSectionsForAppendices
} from '../utils/promptCompaction.js';
import {
  NORMATIVE_LANGUAGE_RULES,
  REQUIREMENT_FORM,
  NFR_QUANTIFICATION_RULES,
  identifierRules,
  draftingConventionFor,
  qualityAttributeRulesFor
} from '../utils/prompt_templates/srs_drafting_standard.js';

const MERMAID_RULES = `
<diagram_rules>
These rules govern ALL Mermaid 12.4 diagram generation. Violations produce invalid output or oversized layouts.

1. Flowcharts: Use 'flowchart LR' for concise/medium workflows (<= 8 nodes) or grouped 'subgraph' blocks inside 'flowchart TD' so diagrams stay balanced and scannable without huge vertical height. Shapes: '([Start/End])', '[Process]', '{Decision}', '[(Database)]'. Links: '-->', '-.->', '==>'.
2. Sequence Diagrams: Use 'sequenceDiagram'. Use 'actor User' or 'participant S as Service'.
3. Sequence Activations: FORBIDDEN. Do NOT use '+', '-', 'activate', or 'deactivate'. Use standard arrows ('A->>B:', 'B-->>A:').
4. Sequence Safety: Never quote alias IDs (use 'participant U as User', not 'participant U as "User"'). Avoid '{}' in messages.
5. ERDs: Use 'erDiagram'. Fields: 'ENTITY { type name PK, FK }' — NO COLONS in field lines. Relationships: '||--o{', '||--||'. Label must be quoted if it has spaces.
6. ERD Attributes: ONLY PK, FK, UK are valid key markers. FORBIDDEN: NN, NOT NULL.
7. Flowchart IDs: NEVER use 'end', 'subgraph', or 'class' as node IDs. Close every 'subgraph' with 'end'. Wrap labels with spaces/symbols in quotes: 'id["My Label"]'.
8. Extended Mermaid 12 Types (ALL supported in additionalDiagrams): 'stateDiagram-v2', 'classDiagram', 'journey', 'gantt', 'mindmap', 'timeline', 'quadrantChart', 'requirementDiagram', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment', 'gitGraph', 'pie', 'architecture-beta', 'block-beta'. Keep hyphenated IDs quoted in requirementDiagram ('id: "REQ-01"'); use 'Rel(a, b, "label")' inside C4*; use commit/branch/checkout/merge inside gitGraph.
9. Multi-Level DFD (dataFlowDiagram): Provide structured Gane-Sarson levels array:
   - Level 0 (Context): Exactly one process P0 paired with External Entities (EE1, EE2...) — NO data stores.
   - Level 1 (Decomposition): Preserve every EE* from Level 0, decompose P0 into 4-7 processes (P1..Pn), and add Data Stores (D1..Dk). Never connect EE directly to D.
   - Level 2 (Sub-Process Decomposition): Optionally decompose the most complex Level 1 process (e.g. P1 -> P1.1, P1.2 with parentProcessId "P1").
</diagram_rules>
`;

const CANONICAL_APPENDIX_DIAGRAMS = [
  'flowchartDiagram',
  'sequenceDiagram',
  'entityRelationshipDiagram'
];

const compileAppendicesDfd = (payload) => {
  if (!payload || typeof payload !== 'object') return payload;
  const models = payload.appendices?.analysisModels || payload.diagrams?.analysisModels;
  if (models?.dataFlowDiagram && typeof models.dataFlowDiagram === 'object') {
    models.dataFlowDiagram = attachMermaidToDfd(models.dataFlowDiagram);
  }
  return payload;
};

export const hasCompleteAppendices = (candidate) => {
  const models = candidate?.appendices?.analysisModels || candidate?.diagrams?.analysisModels;
  if (!models || typeof models !== 'object') return false;

  const hasCanonical = CANONICAL_APPENDIX_DIAGRAMS.some(
    (key) => typeof models[key]?.code === 'string' && models[key].code.trim()
  );
  const hasDfd = Boolean(
    (typeof models.dataFlowDiagram === 'string' && models.dataFlowDiagram.trim()) ||
    normalizeDfdLevels(models.dataFlowDiagram).length > 0
  );
  const hasAdditional = Array.isArray(models.additionalDiagrams) && models.additionalDiagrams.some(
    (item) => typeof item?.code === 'string' && item.code.trim()
  );

  return hasCanonical || hasDfd || hasAdditional;
};

export class DeveloperAgent extends BaseAgent {
  constructor(providerConfig = {}) {
    super("Lead Developer", providerConfig);
    // Per-run cache: the sectional methods below all resolve the same (profile, projectName,
    // version) system instruction, and each miss pays a real I/O cost inside
    // constructMasterPrompt. A DeveloperAgent instance lives for exactly one analysis run (see
    // analysisService.performAnalysis), so caching on the instance cannot leak across users or
    // requests — and it means every sectional call can go through getSystemInstruction (the
    // one sanitization choke point) instead of accepting a precomputed override, which is what
    // let a caller bypass sanitizePromptSettings entirely.
    this._systemInstructionCache = new Map();
  }

  async getSystemInstruction(settings = {}, overrides = {}) {
    const {
      projectName = "Project",
      version = "latest",
      profile: settingsProfile = "default",
      depth = 3,
      strictness = 3
    } = settings;
    const profile = overrides.profile || settingsProfile || "default";
    const noSchema = !!overrides.noSchema;
    const includeDiagrams = overrides.includeDiagrams !== false;
    const conciseDiagrams = !!overrides.conciseDiagrams;
    const sectionScope = overrides.sectionScope || null;
    const cacheKey = JSON.stringify({ projectName, version, profile, depth, strictness, noSchema, includeDiagrams, conciseDiagrams, sectionScope });

    if (this._systemInstructionCache.has(cacheKey)) {
      return this._systemInstructionCache.get(cacheKey);
    }

    const instruction = await constructMasterPrompt(null, {
      profile,
      depth,
      strictness,
      projectName,
      includeDiagrams,
      ...(conciseDiagrams && { conciseDiagrams: true }),
      ...(sectionScope && { sectionScope }),
      ...(noSchema && { noSchema: true })
    }, version);
    this._systemInstructionCache.set(cacheKey, instruction);
    return instruction;
  }

  /**
   * SECTION 1: generateShell
   * Focuses on Project Metadata, Introduction, and Overall Description.
   */
  async generateShell(rawInput, requirements, architecture, settings = {}) {
    const { projectName = "Project", version = "latest", profile, depth, strictness, ragContext = "" } = settings;
    const systemInstruction = await this.getSystemInstruction(
      { projectName, version, profile, depth, strictness },
      { includeDiagrams: false, sectionScope: 'shell' }
    );

    const prompt = `
<role>
You are the Lead Requirements Engineer drafting the opening sections of an IEEE 830-1998 SRS. These sections establish what the document covers, who it is for, and the context the product sits in.
</role>

<task>
Generate the SRS shell: 'projectTitle', 'revisionHistory', 'introduction', and 'overallDescription'. This forms the document's identity and high-level product context.
</task>

<constraints>
1. The 'productFunctions' in overallDescription summarise capability at the level a stakeholder reads for orientation. Detailed behaviour belongs in the System Features section, not here.
2. Write in the register of a specification: declarative, third-person, present tense, no marketing language and no first-person voice. This is a reference document a reader consults, not an essay.
3. Scope states what the product does AND names what it explicitly excludes — an unbounded scope statement is the most common defect in these sections.
4. Record assumptions and dependencies as such. An assumption stated as fact becomes an undetected risk downstream.
5. Each paragraph covers exactly ONE concept, runs 3-6 sentences, and stays under 120 words.
6. Do NOT introduce features or constraints absent from the requirements or architecture inputs.
</constraints>

${identifierRules(projectName)}

<context>
<requirements>${stringifyForPrompt(requirements)}</requirements>
<architecture>${stringifyForPrompt(architecture)}</architecture>
<historical_patterns>${ragContext || "No historical context available."}</historical_patterns>
</context>

<input>
Original Raw Description:
${rawInput}
</input>
`;

    return this.callLLM(prompt, TEMPERATURES.developer, true, SRSShellSchema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: this.tokenLimits.srsShell,
      onStream: settings.onStream
    });
  }

  /**
   * SECTION 2: generateFeatures
   * Focuses on a specific chunk of system features.
   */
  async generateFeatures(rawInput, section1, requirements, architecture, featuresChunk, settings = {}) {
    const { projectName = "Project", version = "latest", profile, depth, strictness, ragContext = "" } = settings;
    const systemInstruction = await this.getSystemInstruction(
      { projectName, version, profile, depth, strictness },
      { includeDiagrams: false, sectionScope: 'features' }
    );

    const prompt = `
<role>
You are the Lead Requirements Engineer specifying IEEE 830-1998 Section 4.x System Features. This is the part of the document a delivery team builds from and a test team writes cases against, so every obligation in it has to be unambiguous enough to argue over.
</role>

<task>
Generate system features for ONLY the target features listed below. For each, produce: name, description (multi-paragraph), stimulusResponseSequences, and functionalRequirements.
</task>

<constraints>
1. The 'description' explains the feature's purpose, the behaviour a user observes, and how it fits the surrounding workflow — several paragraphs, written as specification prose rather than a summary line.
2. Specify the whole behaviour, not only the success path: input validation, boundary values, contention, and what the system does when a step fails. A specification that describes only the happy path leaves the failure behaviour to be invented during implementation.
3. State behaviour, never implementation. "What the system does" belongs here; "how it is built" belongs to design and is out of scope for this document.
4. Stimulus/Response sequences follow "Stimulus: [external event] Response: [observable system behaviour]" and describe events crossing the system boundary, not internal steps.
5. Cover exactly the target features listed below — no more, and none omitted.
6. Every item in 'functionalRequirements' MUST be a complete, testable requirement sentence stating subject, "shall", condition, and observable outcome. NEVER output a bare requirement ID or placeholder (such as "P-REQ-001", "REQ-1", or "TBD") without full specification prose. Keep requirement IDs unique across features.
</constraints>

${settings.repairInstruction ? `<correction_required>\n${sanitizePromptBlock(settings.repairInstruction)}\n</correction_required>\n` : ''}${NORMATIVE_LANGUAGE_RULES}
${REQUIREMENT_FORM}
${identifierRules(projectName)}

<context>
<foundation>${stringifyForPrompt(compactShellForFeatures(section1))}</foundation>
<architecture>${stringifyForPrompt(architecture)}</architecture>
<historical_patterns>${ragContext || "None"}</historical_patterns>
</context>

<input>
Target Features to Document:
${stringifyForPrompt(featuresChunk)}

Original Raw Description:
${rawInput}
</input>
`;

    return this.callLLM(prompt, TEMPERATURES.developer, true, SRSFeaturesSchema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: this.tokenLimits.srsFeatures,
      onStream: settings.onStream
    });
  }

  /**
   * SECTION 3: generateRequirements (NFRs & Interfaces)
   * Focuses on Interfaces, NFRs, Glossary, and high-fidelity Mermaid diagrams.
   */
  async generateRequirements(rawInput, sections1And2, requirements, architecture, settings = {}) {
    const { projectName = "Project", version = "latest", profile, depth, strictness, ragContext = "" } = settings;
    const systemInstruction = await this.getSystemInstruction(
      { projectName, version, profile, depth, strictness },
      { includeDiagrams: false, sectionScope: 'requirements' }
    );

    const prompt = `
<role>
You are the Lead Requirements Engineer specifying the quality attributes and external interfaces of an IEEE 830-1998 SRS. These sections decide whether the delivered system is acceptable, so vagueness here is what makes a specification unenforceable at handover.
</role>

<task>
Generate the NFRs, interface requirements, other requirements, and glossary sections. These complete the SRS's critical technical specifications.
</task>

<constraints>
1. Every quality attribute traces back to a stated need or an unavoidable consequence of one. Say which need, in the requirement's own wording.
2. Security requirements name what is being protected, what they are protected against, and the control applied — appropriate to this product's actual scope and data sensitivity.
3. Interface requirements describe the contract at the boundary: what crosses it, in what form, and under what conditions. They do not prescribe the technology on either side unless the input fixed it.
4. The glossary defines every domain term and acronym the document uses, and the document then uses those terms consistently. One concept, one name.
5. Do NOT introduce constraints the input does not support.
</constraints>

${NORMATIVE_LANGUAGE_RULES}
${NFR_QUANTIFICATION_RULES}
${identifierRules(projectName)}

<context>
<previous_sections>${stringifyForPrompt(compactSectionsForRequirements(sections1And2))}</previous_sections>
<requirements>${stringifyForPrompt({
      projectTitle: requirements?.projectTitle,
      scopeSummary: requirements?.scopeSummary,
      features: Array.isArray(requirements?.features) ? requirements.features.map((f) => f?.name || f) : []
    })}</requirements>
<architecture>${stringifyForPrompt(architecture)}</architecture>
<historical_nfrs>${ragContext || "None"}</historical_nfrs>
</context>

<input>
Original Raw Description:
${rawInput}
</input>
`;

    return this.callLLM(prompt, TEMPERATURES.developerRequirements, true, SRSRequirementsSchema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: this.tokenLimits.srsRequirements,
      onStream: settings.onStream
    });
  }

  /**
   * SECTION 4: generateAppendices
   * Generates only the Appendices (Mermaid Diagrams, TBD list).
   * Context: Requires Shell, Features, and Requirements.
   */
  async generateAppendices(rawInput, previousSections, poOutput, architecture, settings = {}) {
    const { projectName = "Project", version = "latest", profile, depth, strictness } = settings;

    const systemInstruction = await this.getSystemInstruction(
      { projectName, version, profile, depth, strictness },
      { profile: profile && profile !== "default" ? profile : "developer", noSchema: true, includeDiagrams: true, conciseDiagrams: false, sectionScope: 'appendices' }
    );

    const prompt = `
<role>
You are the Lead Developer generating the Appendices section of an IEEE 830-1998 SRS. This section contains domain-matched visual analysis models (Mermaid diagrams) and the TBD List.
</role>

<task>
Evaluate the system's domain, workflows, architecture, data structures, lifecycles, and schedule, then produce the strongest non-redundant set of diagrams inside appendices.analysisModels alongside tbdList:
1. Canonical slots (populate when genuinely helpful for THIS system; omit redundant ones):
   - flowchartDiagram: primary system/process flow (prefer 'flowchart LR' or compact subgraphs).
   - sequenceDiagram: critical multi-actor / API handshake protocol.
   - entityRelationshipDiagram: relational schema (only when structured persistent entities exist).
   - dataFlowDiagram: structured multi-level Gane-Sarson DFD ("levels" 0, 1, optional level 2).
2. Dynamic additionalDiagrams (2-5 high-value specialized diagrams from the full Mermaid 12.4 catalog):
   Do NOT fold entity state lifecycles, C4 architecture boundaries, user journeys, schedules, or compliance traceability into flowchartDiagram. Whenever the specification describes state transitions, service/container boundaries, user workflows, rollout timelines, or formal SLAs, create distinct entries in appendices.analysisModels.additionalDiagrams chosen from:
   stateDiagram-v2 (entity/order/hardware lifecycles), C4Context/C4Container/C4Component/architecture-beta (service boundaries & stores), classDiagram (domain model), journey (UX flows), gantt/timeline (release phases/milestones), requirementDiagram (SLA & compliance traceability), mindmap/quadrantChart/pie/gitGraph/block-beta.
   Every additionalDiagrams entry MUST include "type", "title", "appliesTo", "rationale", "syntaxExplanation", "code", and "caption".
   Example additionalDiagrams shape:
   "additionalDiagrams": [{ "type": "stateDiagram-v2", "title": "Shipment Lifecycle", "appliesTo": "FR-3", "rationale": "Models deterministic state transitions cleanly", "syntaxExplanation": "Mermaid stateDiagram-v2 transitions", "code": "stateDiagram-v2\n  [*] --> QUEUED", "caption": "Order state lifecycle" }]
3. tbdList collecting all unresolved TBD items from earlier sections.
</task>

<constraints>
1. Diagrams must accurately reflect the previous SRS sections — do not invent new entities or scope.
2. Keep node labels concise (2-6 words) and captions short (4-6 words).
3. Output RAW Mermaid syntax only inside JSON "code" fields (no markdown fences).
4. The TBD list must reference all "TBD" or "To Be Determined" items found in earlier sections.
5. Return one JSON object in the exact schema. Every included diagram must contain non-empty syntaxExplanation, code (or structured levels for dataFlowDiagram), and caption.
</constraints>

${MERMAID_RULES}

<context>
<previous_srs_sections>${stringifyForPrompt(compactSectionsForAppendices(previousSections))}</previous_srs_sections>
<architecture>${stringifyForPrompt({
      logicalComponents: architecture?.logicalComponents || [],
      entityModel: architecture?.entityModel || []
    })}</architecture>
</context>

<input>
Original Raw Description:
${rawInput}
</input>
`;

    const call = (instruction) => this.callLLM(instruction, TEMPERATURES.developer, true, SRSAppendicesSchema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: this.tokenLimits.srsAppendices,
      onStream: settings.onStream
    });

    const firstAttempt = await call(prompt);
    if (hasCompleteAppendices(firstAttempt)) return compileAppendicesDfd(firstAttempt);

    // Non-Gemini providers receive the schema as prompt guidance rather than a provider-level
    // response constraint. Recover once when an appendix has zero usable diagrams.
    logger.warn('[Lead Developer] Appendices response contained no valid diagrams; requesting a complete retry.');
    settings.onStream?.({ type: 'reset' });
    const recovery = await call(`${prompt}

<recovery>
The previous response was incomplete and contained no renderable diagrams inside appendices.analysisModels.
Return a complete JSON object containing the fitting diagrams for this system (selected across
flowchartDiagram, sequenceDiagram, entityRelationshipDiagram, dataFlowDiagram, and additionalDiagrams),
plus tbdList. Every code-based diagram must contain non-empty syntaxExplanation, code, and caption fields.
Do not return Mermaid outside the JSON object's fields.
</recovery>`);

    if (!hasCompleteAppendices(recovery)) {
      throw new Error('Appendices generation returned no valid diagrams.');
    }
    return compileAppendicesDfd(recovery);
  }

  async generateSRS(requirements, architecture, settings = {}) {
    // Legacy support or fallback. For SRA 4.0, direct orchestration in service is preferred.
    return this.generateShell(requirements, architecture, settings);
  }

  /**
   * Descriptor-driven generation. Produces one CHUNK of an arbitrary SRS format (ISO 29148,
   * Volere, Agile PRD, …) directly into the format's shape. The system instruction carries the
   * format's section guidelines (buildFormatGuidelines) and the response is constrained to the
   * format's schema for just this chunk's section ids (buildFormatSchema). Prior chunks are
   * passed as context so later sections stay consistent with earlier ones.
   *
   * @param {string} rawInput
   * @param {object} p
   * @param {object} p.spec - format descriptor
   * @param {string[]} p.sectionIds - section ids to generate in this pass
   * @param {object} p.poOutput
   * @param {object} p.architecture
   * @param {object} [p.priorSections] - already-generated sections (context)
   * @param {object} [p.settings] - { projectName, version, ragContext }
   */
  async generateFormatChunk(rawInput, { spec, sectionIds, poOutput, architecture, priorSections = {}, settings = {} }) {
    const { projectName = "Project", version = "latest", profile = "default", depth = 3, strictness = 3, ragContext = "" } = settings;

    const guidelines = buildFormatGuidelines(spec, sectionIds);
    const schema = buildFormatSchema(spec, sectionIds);
    const includeDiagrams = sectionIds.some((id) => /appendix|appendices|diagram|analysisModels/i.test(id));

    const systemInstruction = await constructMasterPrompt(null, {
      projectName,
      profile,
      depth,
      strictness,
      ragContext,
      formatGuidelines: guidelines,
      formatName: spec.name,
      includeDiagrams
    }, version);

    const sectionTitles = spec.sections
      .filter(s => sectionIds.includes(s.id))
      .map(s => `${s.number}. ${s.title}`)
      .join(', ');

    const prompt = `
<role>
You are the Lead Requirements Engineer authoring a ${spec.name} document. Write it the way a practitioner of THAT method writes it — the conventions below are the method's own, not a house style carried over from another standard. Produce ONLY the sections requested in this pass, in the exact JSON shape defined by the format guidelines in your system instruction.
</role>

<task>
Generate these sections: ${sectionTitles}.
Return a JSON object whose top-level keys are EXACTLY the corresponding section ids (plus "projectTitle" and "revisionHistory"). Do not add, rename, or omit keys.
</task>

<constraints>
1. Every requirement is singular, traceable to the input, and testable by the means this method provides for testability.
2. Do NOT invent features or constraints absent from the refined intent, architecture, or raw input.
3. Maintain consistency with any already-generated sections provided as context — terminology, identifiers and stated decisions carry forward unchanged.
4. Populate every field the section defines. A field the method treats as mandatory (a Volere fit criterion, a PRD acceptance criterion) is not optional because the input was thin — where the input is silent, record a TBD naming what must be decided.
</constraints>

${draftingConventionFor(spec.id)}
${qualityAttributeRulesFor(spec.id)}
${identifierRules(projectName)}

${includeDiagrams ? MERMAID_RULES : ''}

<context>
<refined_intent>${sanitizePromptBlock(stringifyForPrompt(poOutput))}</refined_intent>
<architecture>${sanitizePromptBlock(stringifyForPrompt(architecture))}</architecture>
<already_generated_sections>${sanitizePromptBlock(stringifyForPrompt(priorSections))}</already_generated_sections>
<historical_patterns>${sanitizePromptBlock(ragContext || "None")}</historical_patterns>
</context>

<input>
Original Raw Description:
${sanitizePromptBlock(rawInput)}
</input>
`;

    const result = await this.callLLM(prompt, TEMPERATURES.developer, true, schema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: this.tokenLimits.srsRequirements,
      onStream: settings.onStream
    });
    return compileAppendicesDfd(result);
  }

  /**
   * Pillar 1: Agentic Reflection
   * Refines a specific TARGET SECTION of an existing SRS draft based on feedback.
   */
  async refineSRS(rawInput, originalRequirements, originalArchitecture, targetSectionDraft, targetSectionName, feedback) {
    const prompt = `
<role>
You are the Lead Developer performing SURGICAL REFINEMENT on a specific section of an SRS document. You previously generated this section and are now correcting identified issues.
</role>

<task>
Apply all feedback items to the '${targetSectionName}' section. Produce a FULLY UPDATED version of this section that incorporates every feedback point while maintaining technical consistency with the rest of the SRS.
</task>

<constraints>
1. Modify ONLY the target section. Content outside its scope stays untouched.
2. Address every feedback item. If one cannot be applied without contradicting the input, say so in the affected text rather than silently ignoring it.
3. Keep the document's specification register — declarative, third-person, present tense.
4. If feedback references diagrams, adhere to the Mermaid 12.x syntax standards.
5. Identifiers are stable configuration items. Preserve the numbering of every requirement you keep; if a requirement is split, the original keeps its identifier and the new obligation takes the next unused one. Never renumber to close a gap.
</constraints>

${targetSectionName === 'Features' ? NORMATIVE_LANGUAGE_RULES : ''}
${targetSectionName === 'Appendices' ? MERMAID_RULES : ''}

<context>
<overall_architecture>${sanitizePromptBlock(stringifyForPrompt({
      logicalComponents: originalArchitecture?.logicalComponents || [],
      ...(targetSectionName === 'Appendices' || targetSectionName === 'Features'
        ? { entityModel: originalArchitecture?.entityModel || [] }
        : {})
    }))}</overall_architecture>
</context>

<input>
Issues to Fix:
${sanitizePromptBlock(stringifyForPrompt(feedback))}

Current '${targetSectionName}' Draft:
${sanitizePromptBlock(stringifyForPrompt(targetSectionDraft))}

Original Raw Description:
${sanitizePromptBlock(rawInput)}
</input>
`;
    // The schema is what keeps a surgical refinement surgical: whatever comes back is spread
    // straight over the draft, so a section refined under the whole-document schema returns a
    // whole document — assembled from the one section the model was shown — and overwrites
    // everything it did not rewrite.
    //
    // Appendices had no entry here and fell through to SRSSchema, which is exactly the case
    // that fires most often: the reflection loop picks this section whenever feedback mentions
    // a diagram, and the Critic's feedback usually does. The refinement dropped the Mermaid
    // models it was invoked to repair, so a finished document had no diagrams at all. It went
    // unnoticed while the run was being killed at the function time limit mid-loop, because
    // the failsafe then persisted the pre-reflection draft, which still had them.
    const REFINEMENT_SCHEMAS = {
      Shell: SRSShellSchema,
      Features: SRSFeaturesSchema,
      Requirements: SRSRequirementsSchema,
      Appendices: SRSAppendicesSchema
    };

    const schemaToUse = REFINEMENT_SCHEMAS[targetSectionName];
    if (!schemaToUse) {
      // Refusing beats falling back to SRSSchema. A section this method cannot constrain is a
      // section it cannot safely merge, and skipping the refinement costs a quality pass —
      // where guessing costs the document.
      throw new Error(`refineSRS: no schema for section "${targetSectionName}"`);
    }

    return this.callLLM(prompt, TEMPERATURES.developer, true, schemaToUse, 3, 5000, {
      maxOutputTokens: this.tokenLimits.srsRefinement
    });
  }

  /**
   * Schema-constrained surgical refinement for any registered SRS format section
   * (ISO 29148, Volere, Agile PRD, or IEEE 830 dynamic sections).
   */
  async refineFormatSection(rawInput, { spec, sectionId, sectionDraft, poOutput, architecture, priorSections = {}, feedback = [], settings = {} }) {
    const schema = spec && sectionId ? buildFormatSchema(spec, [sectionId]) : null;
    if (!schema || !sectionId) {
      throw new Error(`refineFormatSection: no schema for section "${sectionId}" in format "${spec?.id || 'unknown'}"`);
    }

    const { projectName = "Project", version = "latest", profile = "default", depth = 3, strictness = 3 } = settings;
    const guidelines = buildFormatGuidelines(spec, [sectionId]);
    const includeDiagrams = /appendix|appendices|diagram|analysisModels/i.test(sectionId);
    const systemInstruction = await this.getSystemInstruction(
      { projectName, version, profile, depth, strictness },
      { profile, includeDiagrams, sectionScope: sectionId }
    );

    const sectionMeta = spec.sections?.find((s) => s.id === sectionId);
    const sectionLabel = sectionMeta ? `${sectionMeta.number}. ${sectionMeta.title} (${sectionId})` : sectionId;

    const prompt = `
<role>
You are the Lead Requirements Engineer performing SURGICAL REFINEMENT on section "${sectionLabel}" of a ${spec.name} specification.
</role>

<task>
Rewrite ONLY the top-level key "${sectionId}" to resolve every listed feedback defect while adhering strictly to ${spec.name} conventions.
Return a JSON object whose top-level key is "${sectionId}" (no unrelated sections).
</task>

<constraints>
1. Modify ONLY section "${sectionId}" and resolve all targeted issues.
2. Follow all ${spec.name} method guidelines strictly: ${guidelines || sectionMeta?.guideline || ''}
3. Preserve existing valid requirement identifiers where kept; assign fresh unique identifiers if splitting requirements.
4. Every requirement entry MUST contain complete, testable specification prose. NEVER emit bare requirement IDs (such as "P-REQ-001") or placeholders without specification text.
4. Keep specifications verifiable and traceable to the stakeholder intent and architecture.
</constraints>

${draftingConventionFor(spec.id)}
${qualityAttributeRulesFor(spec.id)}
${identifierRules(projectName)}
${includeDiagrams ? MERMAID_RULES : ''}

<context>
<refined_intent>${sanitizePromptBlock(stringifyForPrompt(poOutput))}</refined_intent>
<architecture>${sanitizePromptBlock(stringifyForPrompt(architecture))}</architecture>
<surrounding_sections>${sanitizePromptBlock(stringifyForPrompt(priorSections))}</surrounding_sections>
</context>

<input>
Issues to Fix:
${sanitizePromptBlock(stringifyForPrompt(feedback))}

Current "${sectionId}" Draft:
${sanitizePromptBlock(stringifyForPrompt(sectionDraft))}

Original Raw Description:
${sanitizePromptBlock(rawInput)}
</input>
`;

    return this.callLLM(prompt, TEMPERATURES.developer, true, schema, 3, 5000, {
      systemInstruction,
      maxOutputTokens: spec?.tier === 'light'
        ? Math.min(this.tokenLimits.srsShell, this.tokenLimits.srsRefinement)
        : this.tokenLimits.srsRefinement
    });
  }
}
