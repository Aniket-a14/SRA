// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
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

export const VALID_SECTION_KINDS = Object.freeze([
    'prose',
    'list',
    'group',
    'feature-list',
    'requirement-group',
    'user-classes',
    'stakeholders',
    'personas',
    'user-stories',
    'issues',
    'glossary',
    'diagrams',
    'table',
    'traceability-matrix',
]);

export const VALID_FIELD_KINDS = Object.freeze([
    'prose',
    'list',
    'shell-list',
    'user-classes',
]);

export const VALID_TABLE_COLUMN_TYPES = Object.freeze([
    'text',
    'enum',
    'number',
    'boolean',
    'date',
    'req-ref',
]);

export const DOCUMENT_CATEGORIES = Object.freeze([
    'SRS',
    'URS',
    'FRS',
    'DS',
    'IQ',
    'OQ',
    'PQ',
    'PRD',
    'RTM',
    'CUSTOM',
]);

export const urs = {
    id: 'urs',
    name: 'User Requirements Specification (URS)',
    description: 'High-level business, regulatory, and user needs for GxP / V-model engineering.',
    tier: 'detailed',
    category: 'URS',
    coverSubtitle: 'User Requirements Specification',
    requirementModel: 'iso-29148',
    chunks: [
        ['overview', 'userNeeds'],
        ['constraints', 'acceptanceCriteria', 'glossary'],
    ],
    sections: [
        {
            id: 'overview',
            number: '1',
            title: 'Purpose, Scope and Regulatory Context',
            kind: 'group',
            guideline: 'State business intent, system boundary, intended users, and applicable compliance standards.',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'scope', label: 'Scope', kind: 'prose' },
                { id: 'regulatoryContext', label: 'Regulatory and Compliance Context', kind: 'list' },
            ],
        },
        {
            id: 'userNeeds',
            number: '2',
            title: 'User Requirements',
            kind: 'requirement-group',
            idPrefix: 'URS',
            requirementModel: 'iso-29148',
            customAttributes: [
                { id: 'priority', label: 'Priority', type: 'enum', enumValues: ['Must', 'Should', 'Could'], required: true },
                { id: 'gxpCritical', label: 'GxP Critical', type: 'boolean' },
                { id: 'ownerRole', label: 'Process Owner', type: 'text' },
            ],
            guideline: 'Numbered URS-### obligations testable via PQ/UAT without prescribing implementation.',
        },
        {
            id: 'constraints',
            number: '3',
            title: 'Operational Constraints and Assumptions',
            kind: 'list',
            guideline: 'Environmental, security, data retention, and operational boundaries.',
        },
        {
            id: 'acceptanceCriteria',
            number: '4',
            title: 'User Acceptance Scenarios',
            kind: 'table',
            columns: [
                { id: 'scenarioId', label: 'Scenario ID', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'URS Reference', type: 'req-ref', required: true },
                { id: 'scenario', label: 'Operational Scenario', type: 'text', required: true },
                { id: 'expectedResult', label: 'Acceptance Outcome', type: 'text', required: true },
                { id: 'criticality', label: 'Criticality', type: 'enum', enumValues: ['High', 'Medium', 'Low'] },
            ],
            guideline: 'Tabular acceptance benchmarks mapped cleanly to URS identifiers.',
        },
        {
            id: 'glossary',
            number: 'A',
            title: 'Glossary and Acronyms',
            kind: 'glossary',
            appendix: true,
        },
    ],
};

export const frs = {
    id: 'frs',
    name: 'Functional Requirements Specification (FRS)',
    description: 'Detailed system behaviors, interfaces, and controls fulfilling upstream URS obligations.',
    tier: 'detailed',
    category: 'FRS',
    coverSubtitle: 'Functional Requirements Specification',
    requirementModel: 'iso-29148',
    chunks: [
        ['overview', 'interfaceSpecs'],
        ['functionalModules'],
        ['nonFunctionalRequirements', 'traceability'],
        ['appendices'],
    ],
    sections: [
        {
            id: 'overview',
            number: '1',
            title: 'Overview and Architecture Context',
            kind: 'group',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'systemContext', label: 'System Context', kind: 'prose' },
            ],
        },
        {
            id: 'interfaceSpecs',
            number: '2',
            title: 'External and System Interfaces',
            kind: 'group',
            fields: [
                { id: 'userInterfaces', label: 'User Interfaces', kind: 'prose' },
                { id: 'apiAndDataInterfaces', label: 'APIs and Data Feeds', kind: 'prose' },
            ],
        },
        {
            id: 'functionalModules',
            number: '3',
            title: 'Functional Specifications',
            kind: 'feature-list',
            idPrefix: 'FRS',
            requirementModel: 'iso-29148',
            customAttributes: [
                { id: 'upstreamReqIds', label: 'Upstream URS IDs', type: 'text' },
                { id: 'riskLevel', label: 'Risk Level', type: 'enum', enumValues: ['High', 'Medium', 'Low'] },
            ],
            guideline: 'Group related functional behaviors into modules and cite upstream URS IDs when applicable.',
        },
        {
            id: 'nonFunctionalRequirements',
            number: '4',
            title: 'Non-Functional and Compliance Controls',
            kind: 'group',
            fields: [
                { id: 'securityAndAccess', label: 'Security, Audit Trail and Access Control', kind: 'list' },
                { id: 'performance', label: 'Performance and Availability', kind: 'list' },
            ],
        },
        {
            id: 'traceability',
            number: '5',
            title: 'URS to FRS Traceability',
            kind: 'traceability-matrix',
            guideline: 'Map every FRS requirement back to its originating URS identifier.',
        },
        {
            id: 'appendices',
            number: 'A',
            title: 'Analysis Models',
            kind: 'diagrams',
            appendix: true,
        },
    ],
};

export const ds = {
    id: 'ds',
    name: 'Design Specification (DS)',
    description: 'Technical design, data dictionaries, security controls, and component architecture.',
    tier: 'detailed',
    category: 'DS',
    coverSubtitle: 'Technical Design Specification',
    requirementModel: 'iso-29148',
    chunks: [
        ['architectureOverview', 'designComponents'],
        ['dataDictionary', 'securityControls', 'traceability'],
        ['appendices'],
    ],
    sections: [
        {
            id: 'architectureOverview',
            number: '1',
            title: 'System Design Overview',
            kind: 'group',
            fields: [
                { id: 'purpose', label: 'Design Purpose', kind: 'prose' },
                { id: 'runtimeTopology', label: 'Deployment and Runtime Topology', kind: 'prose' },
            ],
        },
        {
            id: 'designComponents',
            number: '2',
            title: 'Component Design Specifications',
            kind: 'requirement-group',
            idPrefix: 'DS',
            requirementModel: 'iso-29148',
            customAttributes: [
                { id: 'upstreamReqIds', label: 'Upstream FRS IDs', type: 'text' },
                { id: 'moduleOwner', label: 'Service or Component', type: 'text' },
            ],
        },
        {
            id: 'dataDictionary',
            number: '3',
            title: 'Data Model and Schema Dictionary',
            kind: 'table',
            columns: [
                { id: 'entity', label: 'Entity / Table', type: 'text', required: true },
                { id: 'field', label: 'Column / Attribute', type: 'text', required: true },
                { id: 'dataType', label: 'Data Type', type: 'text', required: true },
                { id: 'constraints', label: 'Constraints / Encryption', type: 'text' },
                { id: 'retentionPolicy', label: 'Retention / Audit', type: 'text' },
            ],
        },
        {
            id: 'securityControls',
            number: '4',
            title: 'Technical Security Controls',
            kind: 'table',
            columns: [
                { id: 'controlId', label: 'Control ID', type: 'text', required: true },
                { id: 'area', label: 'Domain', type: 'enum', enumValues: ['AuthN', 'AuthZ', 'Crypto', 'Audit', 'Network'] },
                { id: 'mechanism', label: 'Implementation Mechanism', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'Linked FRS ID', type: 'req-ref' },
            ],
        },
        {
            id: 'traceability',
            number: '5',
            title: 'FRS to DS Traceability',
            kind: 'traceability-matrix',
        },
        {
            id: 'appendices',
            number: 'A',
            title: 'Architecture and Design Diagrams',
            kind: 'diagrams',
            appendix: true,
        },
    ],
};

export const iq = {
    id: 'iq',
    name: 'Installation Qualification (IQ)',
    description: 'Verification protocol confirming hardware, software, configuration, and environment installation.',
    tier: 'light',
    category: 'IQ',
    coverSubtitle: 'Installation Qualification Protocol',
    requirementModel: 'iso-29148',
    chunks: [['purposeAndScope', 'prerequisites', 'hardwareSoftwareInventory', 'testScripts', 'discrepancyLog']],
    sections: [
        {
            id: 'purposeAndScope',
            number: '1',
            title: 'Protocol Purpose and Scope',
            kind: 'group',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'environmentScope', label: 'Target Environments', kind: 'prose' },
            ],
        },
        {
            id: 'prerequisites',
            number: '2',
            title: 'Pre-Execution Prerequisites',
            kind: 'list',
        },
        {
            id: 'hardwareSoftwareInventory',
            number: '3',
            title: 'Environment and Dependency Inventory',
            kind: 'table',
            columns: [
                { id: 'component', label: 'Component / Package', type: 'text', required: true },
                { id: 'expectedVersion', label: 'Expected Version / Spec', type: 'text', required: true },
                { id: 'actualVersion', label: 'Observed Value', type: 'text' },
                { id: 'status', label: 'Status', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail', 'N/A'] },
            ],
        },
        {
            id: 'testScripts',
            number: '4',
            title: 'Installation Verification Test Scripts',
            kind: 'table',
            idPrefix: 'IQ',
            columns: [
                { id: 'testId', label: 'Test ID', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'Design Spec Ref', type: 'req-ref', required: true },
                { id: 'action', label: 'Verification Step', type: 'text', required: true },
                { id: 'expectedResult', label: 'Expected Result', type: 'text', required: true },
                { id: 'passFail', label: 'Pass / Fail', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail'] },
                { id: 'evidenceRef', label: 'Evidence Reference', type: 'text' },
            ],
        },
        {
            id: 'discrepancyLog',
            number: '5',
            title: 'Deviation and Discrepancy Log',
            kind: 'table',
            columns: [
                { id: 'deviationId', label: 'Deviation ID', type: 'text', required: true },
                { id: 'summary', label: 'Summary', type: 'text', required: true },
                { id: 'severity', label: 'Severity', type: 'enum', enumValues: ['Minor', 'Major', 'Critical'] },
                { id: 'disposition', label: 'Resolution / Disposition', type: 'text' },
            ],
        },
    ],
};

export const oq = {
    id: 'oq',
    name: 'Operational Qualification (OQ)',
    description: 'Functional, boundary, security, and exception verification protocol against FRS specifications.',
    tier: 'light',
    category: 'OQ',
    coverSubtitle: 'Operational Qualification Protocol',
    requirementModel: 'iso-29148',
    chunks: [['purposeAndScope', 'testEnvironment', 'functionalTestScripts', 'negativeAndSecurityTests', 'traceability']],
    sections: [
        {
            id: 'purposeAndScope',
            number: '1',
            title: 'Operational Qualification Scope',
            kind: 'group',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'acceptanceStandard', label: 'Overall Pass Criteria', kind: 'prose' },
            ],
        },
        {
            id: 'testEnvironment',
            number: '2',
            title: 'Test Data and Environment Controls',
            kind: 'prose',
        },
        {
            id: 'functionalTestScripts',
            number: '3',
            title: 'Operational Test Scripts',
            kind: 'table',
            idPrefix: 'OQ',
            columns: [
                { id: 'testId', label: 'Test ID', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'FRS Reference', type: 'req-ref', required: true },
                { id: 'preconditions', label: 'Preconditions', type: 'text', required: true },
                { id: 'testSteps', label: 'Test Procedure', type: 'text', required: true },
                { id: 'expectedOutcome', label: 'Expected Outcome', type: 'text', required: true },
                { id: 'passFail', label: 'Pass / Fail', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail'] },
            ],
        },
        {
            id: 'negativeAndSecurityTests',
            number: '4',
            title: 'Boundary, Error-Handling and Security Tests',
            kind: 'table',
            columns: [
                { id: 'testId', label: 'Test ID', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'FRS / Control Ref', type: 'req-ref' },
                { id: 'scenario', label: 'Failure / Attack Vector', type: 'text', required: true },
                { id: 'expectedGuard', label: 'Expected Containment', type: 'text', required: true },
                { id: 'passFail', label: 'Pass / Fail', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail'] },
            ],
        },
        {
            id: 'traceability',
            number: '5',
            title: 'FRS to OQ Verification Matrix',
            kind: 'traceability-matrix',
        },
    ],
};

export const pq = {
    id: 'pq',
    name: 'Performance Qualification (PQ)',
    description: 'End-to-end production-scale workflow, throughput, and URS operational acceptance protocol.',
    tier: 'light',
    category: 'PQ',
    coverSubtitle: 'Performance Qualification Protocol',
    requirementModel: 'iso-29148',
    chunks: [['purposeAndScope', 'operationalScenarios', 'performanceBenchmarks', 'signOffSummary', 'traceability']],
    sections: [
        {
            id: 'purposeAndScope',
            number: '1',
            title: 'Performance Qualification Overview',
            kind: 'group',
            fields: [
                { id: 'purpose', label: 'Purpose', kind: 'prose' },
                { id: 'releaseReadinessCriteria', label: 'Go-Live Readiness Thresholds', kind: 'prose' },
            ],
        },
        {
            id: 'operationalScenarios',
            number: '2',
            title: 'End-to-End Business Workflow Trials',
            kind: 'table',
            idPrefix: 'PQ',
            columns: [
                { id: 'trialId', label: 'Trial ID', type: 'text', required: true },
                { id: 'upstreamReqId', label: 'URS Reference', type: 'req-ref', required: true },
                { id: 'workflow', label: 'Production Workflow', type: 'text', required: true },
                { id: 'expectedOutcome', label: 'Expected Business Outcome', type: 'text', required: true },
                { id: 'passFail', label: 'Pass / Fail', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail'] },
            ],
        },
        {
            id: 'performanceBenchmarks',
            number: '3',
            title: 'Load, Latency and Reliability Benchmarks',
            kind: 'table',
            columns: [
                { id: 'metric', label: 'Metric / SLA', type: 'text', required: true },
                { id: 'targetSla', label: 'Target SLA', type: 'text', required: true },
                { id: 'measuredValue', label: 'Observed Result', type: 'text' },
                { id: 'upstreamReqId', label: 'URS / NFR Ref', type: 'req-ref' },
                { id: 'passFail', label: 'Pass / Fail', type: 'enum', enumValues: ['Pending', 'Pass', 'Fail'] },
            ],
        },
        {
            id: 'signOffSummary',
            number: '4',
            title: 'Qualification Summary and Sign-Off Criteria',
            kind: 'prose',
        },
        {
            id: 'traceability',
            number: '5',
            title: 'URS to PQ Traceability Matrix',
            kind: 'traceability-matrix',
        },
    ],
};

export const rtm = {
    id: 'rtm',
    name: 'Requirements Traceability Matrix (RTM)',
    description: 'Cross-document verification coverage matrix linking business needs to design and test protocols.',
    tier: 'light',
    category: 'RTM',
    coverSubtitle: 'Requirements Traceability Matrix',
    requirementModel: 'iso-29148',
    chunks: [['summary', 'matrixRows', 'unmappedRisks']],
    sections: [
        {
            id: 'summary',
            number: '1',
            title: 'Traceability Coverage Summary',
            kind: 'prose',
        },
        {
            id: 'matrixRows',
            number: '2',
            title: 'Cross-Lifecycle Traceability Rows',
            kind: 'traceability-matrix',
        },
        {
            id: 'unmappedRisks',
            number: '3',
            title: 'Coverage Gaps and Suspect Links',
            kind: 'issues',
        },
    ],
};

export const SUITE_FORMAT_SPECS = Object.freeze({
    urs,
    frs,
    ds,
    iq,
    oq,
    pq,
    rtm,
});

export const ALL_BUILTIN_FORMAT_SPECS = Object.freeze({
    ...FORMAT_SPECS,
    ...SUITE_FORMAT_SPECS,
});

export const SUITE_FORMAT_LIST = Object.freeze(
    Object.values(SUITE_FORMAT_SPECS).map(({ id, name, description, tier, category }) => ({
        id,
        name,
        description,
        tier,
        category,
    }))
);

export const BUILTIN_SUITE_BLUEPRINTS = Object.freeze([
    {
        id: 'unified-srs',
        name: 'Unified Single SRS',
        description: 'Single cohesive specification document (IEEE 830, ISO 29148, Volere, Agile PRD, or Custom Template).',
        nodes: [
            { slotKey: 'srs', label: 'Software Requirements Specification', category: 'SRS', defaultFormatId: 'ieee830', required: true, upstreamSlots: [] },
        ],
    },
    {
        id: 'gamp5-validation',
        name: 'GAMP 5 / GxP Validation Suite',
        description: 'Regulated multi-document lifecycle linking URS -> FRS -> DS -> IQ / OQ / PQ and consolidated RTM.',
        nodes: [
            { slotKey: 'urs', label: 'User Requirements (URS)', category: 'URS', defaultFormatId: 'urs', required: true, upstreamSlots: [] },
            { slotKey: 'frs', label: 'Functional Spec (FRS)', category: 'FRS', defaultFormatId: 'frs', required: true, upstreamSlots: ['urs'], traceRelation: 'DERIVES' },
            { slotKey: 'ds', label: 'Design Spec (DS)', category: 'DS', defaultFormatId: 'ds', required: true, upstreamSlots: ['frs'], traceRelation: 'DESIGNED_BY' },
            { slotKey: 'iq', label: 'Installation Qualification (IQ)', category: 'IQ', defaultFormatId: 'iq', required: true, upstreamSlots: ['ds'], traceRelation: 'VERIFIED_BY_IQ' },
            { slotKey: 'oq', label: 'Operational Qualification (OQ)', category: 'OQ', defaultFormatId: 'oq', required: true, upstreamSlots: ['frs'], traceRelation: 'VERIFIED_BY_OQ' },
            { slotKey: 'pq', label: 'Performance Qualification (PQ)', category: 'PQ', defaultFormatId: 'pq', required: true, upstreamSlots: ['urs'], traceRelation: 'VERIFIED_BY_PQ' },
            { slotKey: 'rtm', label: 'Traceability Matrix (RTM)', category: 'RTM', defaultFormatId: 'rtm', required: false, upstreamSlots: ['urs', 'frs', 'ds', 'iq', 'oq', 'pq'], traceRelation: 'CONSOLIDATES' },
        ],
    },
    {
        id: 'v-model',
        name: 'Systems Engineering V-Model Suite',
        description: 'End-to-end engineering flow linking Stakeholder URS -> System SRS -> Design Spec -> Operational Verification -> RTM.',
        nodes: [
            { slotKey: 'urs', label: 'Stakeholder Needs (URS)', category: 'URS', defaultFormatId: 'urs', required: true, upstreamSlots: [] },
            { slotKey: 'srs', label: 'System SRS (ISO 29148)', category: 'SRS', defaultFormatId: 'iso29148', required: true, upstreamSlots: ['urs'], traceRelation: 'DERIVES' },
            { slotKey: 'ds', label: 'Architecture and Design (DS)', category: 'DS', defaultFormatId: 'ds', required: true, upstreamSlots: ['srs'], traceRelation: 'DESIGNED_BY' },
            { slotKey: 'oq', label: 'System Test Plan (OQ)', category: 'OQ', defaultFormatId: 'oq', required: true, upstreamSlots: ['srs'], traceRelation: 'VERIFIED_BY_OQ' },
            { slotKey: 'rtm', label: 'Verification RTM', category: 'RTM', defaultFormatId: 'rtm', required: false, upstreamSlots: ['urs', 'srs', 'ds', 'oq'], traceRelation: 'CONSOLIDATES' },
        ],
    },
]);

export const DEFAULT_FORMAT_ID = 'ieee830';

export const FORMAT_LIST = Object.freeze(
    Object.values(FORMAT_SPECS).map(({ id, name, description, tier }) => ({
        id,
        name,
        description,
        tier
    }))
);

export const isValidFormatId = (id) => Object.prototype.hasOwnProperty.call(ALL_BUILTIN_FORMAT_SPECS, id);
export const getFormatSpec = (id, customSpec = null) => {
    if (customSpec && typeof customSpec === 'object' && Array.isArray(customSpec.sections) && customSpec.sections.length > 0) {
        return customSpec;
    }
    return ALL_BUILTIN_FORMAT_SPECS[id] || FORMAT_SPECS[DEFAULT_FORMAT_ID];
};
export const resolveFormatId = (data) => (data?.formatId && ALL_BUILTIN_FORMAT_SPECS[data.formatId])
    ? data.formatId
    : (typeof data?.formatId === 'string' && data?.formatSpecSnapshot ? data.formatId : DEFAULT_FORMAT_ID);
export const resolveFormatSpec = (data, customSpec = null) => {
    if (customSpec && typeof customSpec === 'object' && Array.isArray(customSpec.sections) && customSpec.sections.length > 0) {
        return customSpec;
    }
    if (data?.formatSpecSnapshot && typeof data.formatSpecSnapshot === 'object' && Array.isArray(data.formatSpecSnapshot.sections)) {
        return data.formatSpecSnapshot;
    }
    return getFormatSpec(data?.formatId);
};

export function validateFormatSpecV2(candidate) {
    const errors = [];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        return { valid: false, errors: ['Format specification must be a JSON object'], normalizedSpec: null };
    }
    const id = String(candidate.id || '').trim();
    const name = String(candidate.name || '').trim();
    if (!id || !/^[a-z0-9][a-z0-9_-]{1,63}$/i.test(id)) {
        errors.push('Spec id must be 2-64 alphanumeric/dash/underscore characters');
    }
    if (!name) {
        errors.push('Spec name is required');
    }
    if (!Array.isArray(candidate.sections) || candidate.sections.length === 0) {
        errors.push('At least one section is required');
    }

    const seenSectionIds = new Set();
    const normalizedSections = [];
    for (const [idx, sec] of (Array.isArray(candidate.sections) ? candidate.sections : []).entries()) {
        if (!sec || typeof sec !== 'object') {
            errors.push(`Section #${idx + 1} must be an object`);
            continue;
        }
        const secId = String(sec.id || '').trim();
        if (!secId || seenSectionIds.has(secId)) {
            errors.push(`Duplicate or empty section id "${secId}"`);
            continue;
        }
        seenSectionIds.add(secId);

        const kind = VALID_SECTION_KINDS.includes(sec.kind) ? sec.kind : 'prose';
        if (sec.kind && !VALID_SECTION_KINDS.includes(sec.kind)) {
            errors.push(`Section "${secId}" has unsupported kind "${sec.kind}"`);
        }

        const normalizedSection = {
            id: secId,
            number: String(sec.number || String(idx + 1)).trim(),
            title: String(sec.title || secId).trim(),
            kind,
            ...(sec.guideline ? { guideline: String(sec.guideline) } : {}),
            ...(sec.idPrefix ? { idPrefix: String(sec.idPrefix).trim().toUpperCase().slice(0, 16) } : {}),
            ...(sec.requirementModel ? { requirementModel: sec.requirementModel } : {}),
            ...(sec.appendix ? { appendix: true } : {}),
        };

        if (kind === 'group') {
            if (!Array.isArray(sec.fields) || sec.fields.length === 0) {
                errors.push(`Group section "${secId}" requires at least one field`);
            } else {
                const seenFields = new Set();
                normalizedSection.fields = sec.fields.map((f, fIdx) => {
                    const fId = String(f?.id || `field_${fIdx + 1}`).trim();
                    if (seenFields.has(fId)) errors.push(`Duplicate field "${fId}" in section "${secId}"`);
                    seenFields.add(fId);
                    const fKind = VALID_FIELD_KINDS.includes(f?.kind) ? f.kind : 'prose';
                    if (f?.kind && !VALID_FIELD_KINDS.includes(f.kind)) {
                        errors.push(`Unsupported field kind "${f.kind}" in section "${secId}"`);
                    }
                    return {
                        id: fId,
                        label: String(f?.label || fId).trim(),
                        kind: fKind,
                        ...(f?.guideline ? { guideline: String(f.guideline) } : {}),
                    };
                });
            }
        }

        if (kind === 'traceability-matrix') {
            if (sec.sourceSection) normalizedSection.sourceSection = String(sec.sourceSection).trim();
            if (sec.targetSection) normalizedSection.targetSection = String(sec.targetSection).trim();
        }

        if (kind === 'table') {
            if (!Array.isArray(sec.columns) || sec.columns.length === 0) {
                errors.push(`Table section "${secId}" requires at least one column`);
            } else {
                const seenCols = new Set();
                normalizedSection.columns = sec.columns.map((c, cIdx) => {
                    const cId = String(c?.id || c?.key || `col_${cIdx + 1}`).trim();
                    if (seenCols.has(cId)) errors.push(`Duplicate column "${cId}" in section "${secId}"`);
                    seenCols.add(cId);
                    const rawType = c?.type || c?.kind;
                    const cType = VALID_TABLE_COLUMN_TYPES.includes(rawType) ? rawType : 'text';
                    const opts = Array.isArray(c?.enumValues) ? c.enumValues : (Array.isArray(c?.options) ? c.options : []);
                    return {
                        id: cId,
                        label: String(c?.label || cId).trim(),
                        type: cType,
                        ...(opts.length > 0 ? { enumValues: opts.map(String) } : {}),
                        ...(c?.required ? { required: true } : {}),
                    };
                });
            }
        }

        if (Array.isArray(sec.customAttributes) && sec.customAttributes.length > 0) {
            normalizedSection.customAttributes = sec.customAttributes
                .filter((a) => a && typeof a === 'object' && (a.id || a.key))
                .map((a) => {
                    const attrId = String(a.id || a.key).trim();
                    const rawType = a.type || a.kind;
                    const opts = Array.isArray(a.enumValues) ? a.enumValues : (Array.isArray(a.options) ? a.options : null);
                    return {
                        id: attrId,
                        label: String(a.label || attrId).trim(),
                        type: VALID_TABLE_COLUMN_TYPES.includes(rawType) ? rawType : 'text',
                        ...(Array.isArray(opts) ? { enumValues: opts.map(String) } : {}),
                        ...(a.required ? { required: true } : {}),
                    };
                });
        }

        normalizedSections.push(normalizedSection);
    }

    const tier = candidate.tier === 'detailed' ? 'detailed' : 'light';
    const category = DOCUMENT_CATEGORIES.includes(candidate.category) ? candidate.category : 'CUSTOM';
    const requirementModel = ['ieee', 'iso-29148', 'volere-shell', 'story'].includes(candidate.requirementModel)
        ? candidate.requirementModel
        : 'iso-29148';

    const chunks = Array.isArray(candidate.chunks) && candidate.chunks.length > 0
        ? candidate.chunks.map((c) => (Array.isArray(c) ? c.filter((sId) => seenSectionIds.has(sId)) : [])).filter((c) => c.length > 0)
        : [normalizedSections.map((s) => s.id)];

    const topCustomAttrs = Array.isArray(candidate.customAttributes)
        ? candidate.customAttributes
            .filter((a) => a && typeof a === 'object' && (a.id || a.key))
            .map((a) => {
                const attrId = String(a.id || a.key).trim();
                const rawType = a.type || a.kind;
                const opts = Array.isArray(a.enumValues) ? a.enumValues : (Array.isArray(a.options) ? a.options : null);
                return {
                    id: attrId,
                    label: String(a.label || attrId).trim(),
                    type: VALID_TABLE_COLUMN_TYPES.includes(rawType) ? rawType : 'text',
                    ...(Array.isArray(opts) ? { enumValues: opts.map(String) } : {}),
                    ...(a.required ? { required: true } : {}),
                };
            })
        : [];

    const normalizedSpec = {
        id,
        name,
        description: String(candidate.description || `${name} template`).trim(),
        tier,
        category,
        ...(candidate.idPrefix ? { idPrefix: String(candidate.idPrefix).trim().toUpperCase().slice(0, 16) } : {}),
        ...(topCustomAttrs.length > 0 ? { customAttributes: topCustomAttrs } : {}),
        coverSubtitle: String(candidate.coverSubtitle || name).trim(),
        requirementModel,
        chunks,
        sections: normalizedSections,
    };

    const valid = errors.length === 0;
    return { valid, errors, normalizedSpec: valid ? normalizedSpec : null, spec: valid ? normalizedSpec : null };
}
