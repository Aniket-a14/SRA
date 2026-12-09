import { BaseAgent } from './BaseAgent.js';
import { ReviewSchema } from '../utils/aiSchemas.js';
import { createReviewSnapshot, stringifyForPrompt } from '../utils/promptCompaction.js';
import { TEMPERATURES } from '../utils/llmGenerationConfig.js';
import { structuralExpectationsFor, defectChecklistFor } from '../utils/prompt_templates/srs_drafting_standard.js';

export class ReviewerAgent extends BaseAgent {
  constructor(providerConfig = {}) {
    super("QA Reviewer", providerConfig);
  }

  async reviewSRS(originalRequirements, srsJson, spec = null, evidence = null) {
    const reviewSnapshot = createReviewSnapshot(originalRequirements, srsJson, evidence);
    const allowedSectionIds = spec && !spec.legacyPipeline && Array.isArray(spec.sections)
      ? spec.sections.map((s) => `${s.id} (${s.title})`).join(', ')
      : 'Shell (introduction/overallDescription), Features (systemFeatures), Requirements (externalInterfaceRequirements/nonFunctionalRequirements/glossary), Appendices (appendices)';

    const prompt = `
<role>
You are the reviewer on a requirements inspection. Your job is to decide whether this document could be handed to a delivery team and a test team without them having to come back and ask what was meant.
</role>

<task>
Review the draft against the stakeholder input and any supplied raw excerpt / retrieved reference evidence. Assign a status (APPROVED or REJECTED) and a score (0-100).
</task>

${structuralExpectationsFor(spec)}
${defectChecklistFor(spec?.id)}

<brief_fidelity_checks>
Compare the draft with the stakeholder brief (evidence.rawInputExcerpt) clause by clause. These three defects are what a plausible-looking document most often hides, so look for them on purpose and report each as MAJOR, category "Faithfulness", with the status REJECTED:
1. Reversed or distorted rule. For every rule the brief states with a number, a time, a limit or a who-may/who-may-not, check that the requirement keeps the same direction: at most versus at least, before versus after, allowed versus blocked, which group gets the exception. A requirement that flips a stated rule, or invents a restriction the brief does not state, is a defect even when it reads well and the numbers match. Read the whole requirement to its last clause before judging it.
2. Action the brief depends on that has no requirement. If the brief relies on something happening (a room is "offered to the waiting list", so members must be able to join it; people "check in", so there must be a way to check in), a requirement must make it possible. Do not ask for scope the brief never raised.
3. Invented numbers. Any number with a unit that is not in the brief (an availability percentage, a response time, a retry count, a notification delay) must be marked as an assumption or listed as TBD. An unmarked invented target is a defect.
If none of the three applies, do not invent a finding to look thorough.
</brief_fidelity_checks>

<constraints>
1. Score on a scale of 0 to 100. 85 or above means the document is fit to issue.
2. For the status field, use ONLY "APPROVED" or "REJECTED" (all caps).
3. Cite BOTH \`targetSectionId\` (one of: ${allowedSectionIds}) AND \`location\` (requirement identifier, feature name, or subsection title) on every finding so surgical repair routes accurately without guesswork.
4. Judge the document against BOTH the stakeholder intent and the raw excerpt / retrieved reference provenance when provided. Missing scope the stakeholder never raised is not a defect; invented unsupported scope or vague requirements are defects.
5. Distinguish what is wrong from what you would have written differently. Report defects, not preferences.
6. Report at most the 5 most severe findings, in plain text, without code fences or quoted examples.
7. Avoid double quotes inside string fields unless technically necessary.
8. Mermaid 12 syntax & diagram fit: inspect canonical diagrams, DFD levels, and additionalDiagrams captions/types/counts. Flag missing or mischosen diagram types for complex workflows/lifecycles/architectures, forbidden activation bars (+/-) in sequence diagrams, colons in ERD fields, or NN constraints in ERDs.
</constraints>

<examples>
<example>
<scenario>A well-written SRS that faithfully maps a simple task management app description</scenario>
<output>
{
  "status": "APPROVED",
  "score": 92,
  "feedback": [
    { "severity": "MINOR", "category": "Completeness", "targetSectionId": "Requirements", "location": "glossary", "issue": "The glossary could include 2-3 additional domain terms for clarity." }
  ]
}
</output>
</example>
<example>
<scenario>An SRS that invents a crypto payment module for a basic note-taking app</scenario>
<output>
{
  "status": "REJECTED",
  "score": 45,
  "feedback": [
    { "severity": "MAJOR", "category": "Faithfulness", "targetSectionId": "Features", "location": "Section 4.5", "issue": "Section 4.5 introduces a Cryptocurrency Payment Gateway that has no basis in the original requirements. This is scope hallucination." },
    { "severity": "MAJOR", "category": "Consistency", "targetSectionId": "Requirements", "location": "NFR 5.1", "issue": "NFR states 'offline-first architecture' but Feature 4.3 requires real-time WebSocket connections." }
  ]
}
</output>
</example>
<example>
<scenario>The brief says patients may cancel a clinic appointment free of charge up to 24 hours before it, but the draft only lets patients cancel within the last 24 hours</scenario>
<output>
{
  "status": "REJECTED",
  "score": 62,
  "feedback": [
    { "severity": "MAJOR", "category": "Faithfulness", "targetSectionId": "Features", "location": "Appointment Cancellation", "issue": "The cancellation requirement allows cancelling only when the start is less than 24 hours away. The brief allows free cancellation up to 24 hours before the appointment, so the allowed period is the opposite one. The rule is reversed." }
  ]
}
</output>
</example>
</examples>

<input>
Compact Review Snapshot:
${stringifyForPrompt(reviewSnapshot)}
</input>

<output_format>
Return a valid JSON object matching the following schema. No markdown wrappers.
${stringifyForPrompt(ReviewSchema)}
</output_format>
`;

    return this.callLLM(prompt, TEMPERATURES.critic, true, ReviewSchema, 3, 5000, {
      // Reasoning models spend private thinking tokens out of maxOutputTokens; srsShell avoids
      // starving short critique JSON under the scaled mediumJson ceiling.
      maxOutputTokens: this.tokenLimits.srsShell
    });
  }
}
