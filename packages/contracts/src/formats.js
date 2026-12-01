/**
 * Canonical SRS Format Specifications — Single Source of Truth (@sra/contracts).
 *
 * Run `pnpm run contracts:sync` after modifying any format descriptor here,
 * or `pnpm run contracts:check` in CI to assert zero cross-workspace drift.
 */

export const ieee830 = {
    id: 'ieee830',
    name: 'IEEE 830-1998',
    description: 'Classic Software Requirements Specification (6 chapters + appendices).',
    tier: 'detailed',
    legacyPipeline: true,
    coverSubtitle: 'Software Requirements Specification',
    requirementModel: 'ieee',
    sections: [
        {
            id: 'introduction', number: '1', title: 'Introduction', kind: 'group',
            guideline: 'Identify the product and revision; describe scope, audience, conventions and references.',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose', guideline: 'Identify the product and the purpose of this SRS.' },
                { id: 'documentConventions', label: 'Document Conventions', kind: 'prose', guideline: 'Standards, typographic conventions, priority inheritance rules.' },
                { id: 'intendedAudience', label: 'Intended Audience and Reading Suggestions', kind: 'prose', guideline: 'Reader types and a suggested reading sequence.' },
                { id: 'productScope', label: 'Product Scope', kind: 'prose', guideline: 'Benefits, objectives, goals; relate to business strategy.' },
                { id: 'references', label: 'References', kind: 'list', guideline: 'Referenced documents with title, author, version, date, source.' },
            ],
        },
        {
            id: 'overallDescription', number: '2', title: 'Overall Description', kind: 'group',
            guideline: 'Context and high-level view of the product.',
            fields: [
                { id: 'productPerspective', label: 'Product Perspective', kind: 'prose' },
                { id: 'productFunctions', label: 'Product Functions', kind: 'list' },
                { id: 'userClassesAndCharacteristics', label: 'User Classes and Characteristics', kind: 'user-classes' },
                { id: 'operatingEnvironment', label: 'Operating Environment', kind: 'prose' },
                { id: 'designAndImplementationConstraints', label: 'Design and Implementation Constraints', kind: 'list' },
                { id: 'userDocumentation', label: 'User Documentation', kind: 'list' },
                { id: 'assumptionsAndDependencies', label: 'Assumptions and Dependencies', kind: 'list' },
            ],
        },
        {
            id: 'externalInterfaceRequirements', number: '3', title: 'External Interface Requirements', kind: 'group',
            guideline: 'Logical characteristics of every interface.',
            fields: [
                { id: 'userInterfaces', label: 'User Interfaces', kind: 'prose' },
                { id: 'hardwareInterfaces', label: 'Hardware Interfaces', kind: 'prose' },
                { id: 'softwareInterfaces', label: 'Software Interfaces', kind: 'prose' },
                { id: 'communicationsInterfaces', label: 'Communications Interfaces', kind: 'prose' },
            ],
        },
        {
            id: 'systemFeatures', number: '4', title: 'System Features', kind: 'feature-list',
            requirementModel: 'ieee',
            guideline: 'One subsection per feature: Description & Priority, Stimulus/Response, atomic functional requirements.',
        },
        {
            id: 'nonFunctionalRequirements', number: '5', title: 'Other Nonfunctional Requirements', kind: 'group',
            guideline: 'Quality attributes and constraints.',
            fields: [
                { id: 'performanceRequirements', label: 'Performance Requirements', kind: 'list' },
                { id: 'safetyRequirements', label: 'Safety Requirements', kind: 'list' },
                { id: 'securityRequirements', label: 'Security Requirements', kind: 'list' },
                { id: 'softwareQualityAttributes', label: 'Software Quality Attributes', kind: 'list' },
                { id: 'businessRules', label: 'Business Rules', kind: 'list' },
            ],
        },
        {
            id: 'otherRequirements', number: '6', title: 'Other Requirements', kind: 'list',
            guideline: 'Database, internationalization, legal, reuse objectives.',
        },
        {
            id: 'glossary', number: 'A', title: 'Glossary', kind: 'glossary', appendix: true,
            guideline: 'All domain terms, acronyms, abbreviations.',
        },
        {
            id: 'appendices', number: 'B', title: 'Analysis Models', kind: 'diagrams', appendix: true,
            guideline: 'Structural diagrams; select the most fitting Mermaid type per feature/URS.',
        },
    ],
};

export const iso29148 = {
    id: 'iso29148',
    name: 'ISO/IEC/IEEE 29148:2018',
    description: 'Modern requirements-engineering standard (successor to IEEE 830).',
    tier: 'detailed',
    coverSubtitle: 'System/Software Requirements Specification',
    requirementModel: 'iso-29148',
    chunks: [
        ['introduction', 'references'],
        ['specificRequirements', 'systemFunctions'],
        ['systemAttributes', 'verification', 'glossary'],
        ['appendices'],
    ],
    sections: [
        {
            id: 'introduction', number: '1', title: 'Introduction', kind: 'group',
            guideline: 'Purpose, scope and a product overview.',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'scope', label: 'Scope', kind: 'prose', guideline: 'Identify the product; benefits, objectives and goals.' },
                { id: 'productPerspective', label: 'Product Perspective', kind: 'prose' },
                { id: 'productFunctions', label: 'Product Functions', kind: 'list' },
                { id: 'userCharacteristics', label: 'User Characteristics', kind: 'user-classes' },
                { id: 'constraints', label: 'Limitations and Constraints', kind: 'list' },
                { id: 'assumptionsAndDependencies', label: 'Assumptions and Dependencies', kind: 'list' },
            ],
        },
        {
            id: 'references', number: '2', title: 'References', kind: 'list',
            guideline: 'All referenced standards and documents.',
        },
        {
            id: 'specificRequirements', number: '3', title: 'External Interfaces', kind: 'group',
            guideline: 'External interface requirements.',
            fields: [
                { id: 'userInterfaces', label: 'User Interfaces', kind: 'prose' },
                { id: 'hardwareInterfaces', label: 'Hardware Interfaces', kind: 'prose' },
                { id: 'softwareInterfaces', label: 'Software Interfaces', kind: 'prose' },
                { id: 'communicationsInterfaces', label: 'Communications Interfaces', kind: 'prose' },
            ],
        },
        {
            id: 'systemFunctions', number: '4', title: 'System Functions', kind: 'feature-list',
            requirementModel: 'iso-29148',
            guideline: 'Functional capabilities, one subsection per function with atomic requirements.',
        },
        {
            id: 'systemAttributes', number: '5', title: 'Software System Attributes', kind: 'group',
            guideline: 'Non-functional attributes and business rules.',
            fields: [
                { id: 'performance', label: 'Performance Requirements', kind: 'list' },
                { id: 'security', label: 'Security', kind: 'list' },
                { id: 'safety', label: 'Safety', kind: 'list' },
                { id: 'qualityAttributes', label: 'Software Quality Attributes', kind: 'list' },
                { id: 'businessRules', label: 'Business Rules', kind: 'list' },
            ],
        },
        {
            id: 'verification', number: '6', title: 'Verification', kind: 'prose',
            guideline: 'The verification approach for Sections 3-5. Each requirement in Section 4 already carries its own verificationMethod; this clause explains the strategy behind those assignments — what Inspection, Analysis, Demonstration and Test mean for this product, the environment and evidence each needs, and how the results are recorded. It must stay consistent with the per-requirement methods rather than restating them.',
        },
        {
            id: 'glossary', number: 'A', title: 'Definitions', kind: 'glossary', appendix: true,
            guideline: 'Terms, acronyms and abbreviations.',
        },
        {
            id: 'appendices', number: 'B', title: 'Analysis Models', kind: 'diagrams', appendix: true,
            guideline: 'Structural diagrams; select the most fitting Mermaid type per function.',
        },
    ],
};

export const volere = {
    id: 'volere',
    name: 'Volere',
    description: 'Robertson Volere template — use-case driven, requirement shells with fit criteria.',
    tier: 'detailed',
    coverSubtitle: 'Requirements Specification',
    requirementModel: 'volere-shell',
    chunks: [
        ['purpose', 'stakeholders', 'constraints', 'namingConventions'],
        ['functionalRequirements'],
        ['nonFunctionalRequirements', 'projectIssues'],
        ['appendices'],
    ],
    sections: [
        {
            id: 'purpose', number: '1', title: 'The Purpose of the Project', kind: 'group',
            guideline: 'The business problem and the goals of the product.',
            fields: [
                { id: 'businessProblem', label: 'The Background of the Project Effort', kind: 'prose' },
                { id: 'goals', label: 'Goals of the Project', kind: 'list' },
            ],
        },
        {
            id: 'stakeholders', number: '2', title: 'Stakeholders', kind: 'stakeholders',
            guideline: 'The people with an interest in the product and their stake.',
        },
        {
            id: 'constraints', number: '3', title: 'Constraints', kind: 'group',
            guideline: 'Mandated constraints on the solution.',
            fields: [
                { id: 'solutionConstraints', label: 'Solution Constraints', kind: 'list' },
                { id: 'implementationEnvironment', label: 'Implementation Environment', kind: 'prose' },
                { id: 'assumptions', label: 'Assumptions', kind: 'list' },
            ],
        },
        {
            id: 'namingConventions', number: '4', title: 'Naming Conventions and Terminology', kind: 'glossary',
            guideline: 'Glossary and data dictionary of all terms used in the specification.',
        },
        {
            id: 'functionalRequirements', number: '5', title: 'Functional Requirements', kind: 'feature-list',
            requirementModel: 'volere-shell',
            guideline: 'Use-case driven. Each business use case becomes a group; each requirement uses the Volere shell (description, rationale, fit criterion, source).',
        },
        {
            id: 'nonFunctionalRequirements', number: '6', title: 'Non-functional Requirements', kind: 'group',
            guideline: 'Volere NFR taxonomy. Each item is a requirement shell.',
            fields: [
                { id: 'lookAndFeel', label: 'Look and Feel Requirements', kind: 'shell-list' },
                { id: 'usability', label: 'Usability and Humanity Requirements', kind: 'shell-list' },
                { id: 'performance', label: 'Performance Requirements', kind: 'shell-list' },
                { id: 'operational', label: 'Operational and Environmental Requirements', kind: 'shell-list' },
                { id: 'maintainability', label: 'Maintainability and Support Requirements', kind: 'shell-list' },
                { id: 'security', label: 'Security Requirements', kind: 'shell-list' },
                { id: 'cultural', label: 'Cultural and Political Requirements', kind: 'shell-list' },
                { id: 'legal', label: 'Legal Requirements', kind: 'shell-list' },
            ],
        },
        {
            id: 'projectIssues', number: '7', title: 'Project Issues', kind: 'issues',
            guideline: 'Open issues, risks, and off-the-shelf/solution considerations that are not yet resolved.',
        },
        {
            id: 'appendices', number: 'A', title: 'Analysis Models', kind: 'diagrams', appendix: true,
            guideline: 'Structural diagrams; select the most fitting Mermaid type per use case.',
        },
    ],
};

export const agilePrd = {
    id: 'agile-prd',
    name: 'Agile PRD',
    description: 'Lightweight Product Requirements Document with personas and user stories.',
    tier: 'light',
    coverSubtitle: 'Product Requirements Document',
    requirementModel: 'story',
    chunks: [
        ['overview', 'objectives', 'personas', 'userStories', 'nonFunctionalRequirements', 'openQuestions', 'glossary'],
    ],
    sections: [
        {
            id: 'overview', number: '1', title: 'Overview', kind: 'group',
            guideline: 'Product vision and the problem it solves.',
            fields: [
                { id: 'vision', label: 'Vision', kind: 'prose' },
                { id: 'problem', label: 'Problem Statement', kind: 'prose' },
            ],
        },
        {
            id: 'objectives', number: '2', title: 'Goals and Objectives', kind: 'list',
            guideline: 'Measurable product goals and success metrics.',
        },
        {
            id: 'personas', number: '3', title: 'Personas', kind: 'personas',
            guideline: 'Target user personas with their goals.',
        },
        {
            id: 'userStories', number: '4', title: 'User Stories', kind: 'user-stories',
            guideline: 'As a <role>, I want <action>, so that <benefit> — each with acceptance criteria (Given/When/Then).',
        },
        {
            id: 'nonFunctionalRequirements', number: '5', title: 'Non-Functional Requirements', kind: 'list',
            guideline: 'Performance, security, scalability, and quality expectations, stated plainly.',
        },
        {
            id: 'openQuestions', number: '6', title: 'Open Questions', kind: 'list',
            guideline: 'Unresolved product questions and assumptions to validate.',
        },
        {
            id: 'glossary', number: '7', title: 'Glossary', kind: 'glossary',
            guideline: 'Key terms and definitions.',
        },
    ],
};

export const FORMAT_SPECS = Object.freeze({
    ieee830,
    iso29148,
    volere,
    'agile-prd': agilePrd
});

export const DEFAULT_FORMAT_ID = 'ieee830';

export const FORMAT_LIST = Object.freeze(
    Object.values(FORMAT_SPECS).map(({ id, name, description, tier }) => ({
        id,
        name,
        description,
        tier
    }))
);

export const isValidFormatId = (id) => Object.prototype.hasOwnProperty.call(FORMAT_SPECS, id);
export const getFormatSpec = (id) => FORMAT_SPECS[id] || FORMAT_SPECS[DEFAULT_FORMAT_ID];
export const resolveFormatId = (data) => (data?.formatId && FORMAT_SPECS[data.formatId]) ? data.formatId : DEFAULT_FORMAT_ID;
