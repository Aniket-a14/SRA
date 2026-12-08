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

export const FALLBACK_SUITE_FORMATS = Object.freeze([
    {
        "id": "urs",
        "name": "User Requirements Specification (URS)",
        "description": "High-level business, regulatory, and user needs for GxP / V-model engineering.",
        "tier": "detailed",
        "category": "URS"
    },
    {
        "id": "frs",
        "name": "Functional Requirements Specification (FRS)",
        "description": "Detailed system behaviors, interfaces, and controls fulfilling upstream URS obligations.",
        "tier": "detailed",
        "category": "FRS"
    },
    {
        "id": "ds",
        "name": "Design Specification (DS)",
        "description": "Technical design, data dictionaries, security controls, and component architecture.",
        "tier": "detailed",
        "category": "DS"
    },
    {
        "id": "iq",
        "name": "Installation Qualification (IQ)",
        "description": "Verification protocol confirming hardware, software, configuration, and environment installation.",
        "tier": "light",
        "category": "IQ"
    },
    {
        "id": "oq",
        "name": "Operational Qualification (OQ)",
        "description": "Functional, boundary, security, and exception verification protocol against FRS specifications.",
        "tier": "light",
        "category": "OQ"
    },
    {
        "id": "pq",
        "name": "Performance Qualification (PQ)",
        "description": "End-to-end production-scale workflow, throughput, and URS operational acceptance protocol.",
        "tier": "light",
        "category": "PQ"
    },
    {
        "id": "rtm",
        "name": "Requirements Traceability Matrix (RTM)",
        "description": "Cross-document verification coverage matrix linking business needs to design and test protocols.",
        "tier": "light",
        "category": "RTM"
    }
]);

export const FALLBACK_SUITE_BLUEPRINTS = Object.freeze([
    {
        "id": "unified-srs",
        "name": "Unified Single SRS",
        "description": "Single cohesive specification document (IEEE 830, ISO 29148, Volere, Agile PRD, or Custom Template).",
        "nodes": [
            {
                "slotKey": "srs",
                "label": "Software Requirements Specification",
                "category": "SRS",
                "defaultFormatId": "ieee830",
                "required": true,
                "upstreamSlots": []
            }
        ]
    },
    {
        "id": "gamp5-validation",
        "name": "GAMP 5 / GxP Validation Suite",
        "description": "Regulated multi-document lifecycle linking URS -> FRS -> DS -> IQ / OQ / PQ and consolidated RTM.",
        "nodes": [
            {
                "slotKey": "urs",
                "label": "User Requirements (URS)",
                "category": "URS",
                "defaultFormatId": "urs",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "frs",
                "label": "Functional Spec (FRS)",
                "category": "FRS",
                "defaultFormatId": "frs",
                "required": true,
                "upstreamSlots": [
                    "urs"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "ds",
                "label": "Design Spec (DS)",
                "category": "DS",
                "defaultFormatId": "ds",
                "required": true,
                "upstreamSlots": [
                    "frs"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "iq",
                "label": "Installation Qualification (IQ)",
                "category": "IQ",
                "defaultFormatId": "iq",
                "required": true,
                "upstreamSlots": [
                    "ds"
                ],
                "traceRelation": "VERIFIED_BY_IQ"
            },
            {
                "slotKey": "oq",
                "label": "Operational Qualification (OQ)",
                "category": "OQ",
                "defaultFormatId": "oq",
                "required": true,
                "upstreamSlots": [
                    "frs"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            },
            {
                "slotKey": "pq",
                "label": "Performance Qualification (PQ)",
                "category": "PQ",
                "defaultFormatId": "pq",
                "required": true,
                "upstreamSlots": [
                    "urs"
                ],
                "traceRelation": "VERIFIED_BY_PQ"
            },
            {
                "slotKey": "rtm",
                "label": "Traceability Matrix (RTM)",
                "category": "RTM",
                "defaultFormatId": "rtm",
                "required": false,
                "upstreamSlots": [
                    "urs",
                    "frs",
                    "ds",
                    "iq",
                    "oq",
                    "pq"
                ],
                "traceRelation": "CONSOLIDATES"
            }
        ]
    },
    {
        "id": "v-model",
        "name": "Systems Engineering V-Model Suite",
        "description": "End-to-end engineering flow linking Stakeholder URS -> System SRS -> Design Spec -> Operational Verification -> RTM.",
        "nodes": [
            {
                "slotKey": "urs",
                "label": "Stakeholder Needs (URS)",
                "category": "URS",
                "defaultFormatId": "urs",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "srs",
                "label": "System SRS (ISO 29148)",
                "category": "SRS",
                "defaultFormatId": "iso29148",
                "required": true,
                "upstreamSlots": [
                    "urs"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "ds",
                "label": "Architecture and Design (DS)",
                "category": "DS",
                "defaultFormatId": "ds",
                "required": true,
                "upstreamSlots": [
                    "srs"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "oq",
                "label": "System Test Plan (OQ)",
                "category": "OQ",
                "defaultFormatId": "oq",
                "required": true,
                "upstreamSlots": [
                    "srs"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            },
            {
                "slotKey": "rtm",
                "label": "Verification RTM",
                "category": "RTM",
                "defaultFormatId": "rtm",
                "required": false,
                "upstreamSlots": [
                    "urs",
                    "srs",
                    "ds",
                    "oq"
                ],
                "traceRelation": "CONSOLIDATES"
            }
        ]
    }
]);

export const FALLBACK_FORMAT_SPECS = Object.freeze({
    "ieee830": {
        "id": "ieee830",
        "name": "IEEE 830-1998",
        "description": "Classic Software Requirements Specification (6 chapters + appendices).",
        "tier": "detailed",
        "legacyPipeline": true,
        "coverSubtitle": "Software Requirements Specification",
        "requirementModel": "ieee",
        "sections": [
            {
                "id": "introduction",
                "number": "1",
                "title": "Introduction",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "documentConventions",
                        "label": "Document Conventions",
                        "kind": "prose"
                    },
                    {
                        "id": "intendedAudience",
                        "label": "Intended Audience and Reading Suggestions",
                        "kind": "prose"
                    },
                    {
                        "id": "productScope",
                        "label": "Product Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "references",
                        "label": "References",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "overallDescription",
                "number": "2",
                "title": "Overall Description",
                "kind": "group",
                "fields": [
                    {
                        "id": "productPerspective",
                        "label": "Product Perspective",
                        "kind": "prose"
                    },
                    {
                        "id": "productFunctions",
                        "label": "Product Functions",
                        "kind": "list"
                    },
                    {
                        "id": "userClassesAndCharacteristics",
                        "label": "User Classes and Characteristics",
                        "kind": "user-classes"
                    },
                    {
                        "id": "operatingEnvironment",
                        "label": "Operating Environment",
                        "kind": "prose"
                    },
                    {
                        "id": "designAndImplementationConstraints",
                        "label": "Design and Implementation Constraints",
                        "kind": "list"
                    },
                    {
                        "id": "userDocumentation",
                        "label": "User Documentation",
                        "kind": "list"
                    },
                    {
                        "id": "assumptionsAndDependencies",
                        "label": "Assumptions and Dependencies",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "externalInterfaceRequirements",
                "number": "3",
                "title": "External Interface Requirements",
                "kind": "group",
                "fields": [
                    {
                        "id": "userInterfaces",
                        "label": "User Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "hardwareInterfaces",
                        "label": "Hardware Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "softwareInterfaces",
                        "label": "Software Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "communicationsInterfaces",
                        "label": "Communications Interfaces",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "systemFeatures",
                "number": "4",
                "title": "System Features",
                "kind": "feature-list",
                "requirementModel": "ieee"
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "5",
                "title": "Other Nonfunctional Requirements",
                "kind": "group",
                "fields": [
                    {
                        "id": "performanceRequirements",
                        "label": "Performance Requirements",
                        "kind": "list"
                    },
                    {
                        "id": "safetyRequirements",
                        "label": "Safety Requirements",
                        "kind": "list"
                    },
                    {
                        "id": "securityRequirements",
                        "label": "Security Requirements",
                        "kind": "list"
                    },
                    {
                        "id": "softwareQualityAttributes",
                        "label": "Software Quality Attributes",
                        "kind": "list"
                    },
                    {
                        "id": "businessRules",
                        "label": "Business Rules",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "otherRequirements",
                "number": "6",
                "title": "Other Requirements",
                "kind": "list"
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Glossary",
                "kind": "glossary",
                "appendix": true
            },
            {
                "id": "appendices",
                "number": "B",
                "title": "Analysis Models",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "iso29148": {
        "id": "iso29148",
        "name": "ISO/IEC/IEEE 29148:2018",
        "description": "Modern requirements-engineering standard (successor to IEEE 830).",
        "tier": "detailed",
        "coverSubtitle": "System/Software Requirements Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "introduction",
                "number": "1",
                "title": "Introduction",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "scope",
                        "label": "Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "productPerspective",
                        "label": "Product Perspective",
                        "kind": "prose"
                    },
                    {
                        "id": "productFunctions",
                        "label": "Product Functions",
                        "kind": "list"
                    },
                    {
                        "id": "userCharacteristics",
                        "label": "User Characteristics",
                        "kind": "user-classes"
                    },
                    {
                        "id": "constraints",
                        "label": "Limitations and Constraints",
                        "kind": "list"
                    },
                    {
                        "id": "assumptionsAndDependencies",
                        "label": "Assumptions and Dependencies",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "references",
                "number": "2",
                "title": "References",
                "kind": "list"
            },
            {
                "id": "specificRequirements",
                "number": "3",
                "title": "External Interfaces",
                "kind": "group",
                "fields": [
                    {
                        "id": "userInterfaces",
                        "label": "User Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "hardwareInterfaces",
                        "label": "Hardware Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "softwareInterfaces",
                        "label": "Software Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "communicationsInterfaces",
                        "label": "Communications Interfaces",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "systemFunctions",
                "number": "4",
                "title": "System Functions",
                "kind": "feature-list",
                "requirementModel": "iso-29148"
            },
            {
                "id": "systemAttributes",
                "number": "5",
                "title": "Software System Attributes",
                "kind": "group",
                "fields": [
                    {
                        "id": "performance",
                        "label": "Performance Requirements",
                        "kind": "list"
                    },
                    {
                        "id": "security",
                        "label": "Security",
                        "kind": "list"
                    },
                    {
                        "id": "safety",
                        "label": "Safety",
                        "kind": "list"
                    },
                    {
                        "id": "qualityAttributes",
                        "label": "Software Quality Attributes",
                        "kind": "list"
                    },
                    {
                        "id": "businessRules",
                        "label": "Business Rules",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "verification",
                "number": "6",
                "title": "Verification",
                "kind": "prose"
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Definitions",
                "kind": "glossary",
                "appendix": true
            },
            {
                "id": "appendices",
                "number": "B",
                "title": "Analysis Models",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "volere": {
        "id": "volere",
        "name": "Volere",
        "description": "Robertson Volere template — use-case driven, requirement shells with fit criteria.",
        "tier": "detailed",
        "coverSubtitle": "Requirements Specification",
        "requirementModel": "volere-shell",
        "sections": [
            {
                "id": "purpose",
                "number": "1",
                "title": "The Purpose of the Project",
                "kind": "group",
                "fields": [
                    {
                        "id": "businessProblem",
                        "label": "The Background of the Project Effort",
                        "kind": "prose"
                    },
                    {
                        "id": "goals",
                        "label": "Goals of the Project",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "stakeholders",
                "number": "2",
                "title": "Stakeholders",
                "kind": "stakeholders"
            },
            {
                "id": "constraints",
                "number": "3",
                "title": "Constraints",
                "kind": "group",
                "fields": [
                    {
                        "id": "solutionConstraints",
                        "label": "Solution Constraints",
                        "kind": "list"
                    },
                    {
                        "id": "implementationEnvironment",
                        "label": "Implementation Environment",
                        "kind": "prose"
                    },
                    {
                        "id": "assumptions",
                        "label": "Assumptions",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "namingConventions",
                "number": "4",
                "title": "Naming Conventions and Terminology",
                "kind": "glossary"
            },
            {
                "id": "functionalRequirements",
                "number": "5",
                "title": "Functional Requirements",
                "kind": "feature-list",
                "requirementModel": "volere-shell"
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "6",
                "title": "Non-functional Requirements",
                "kind": "group",
                "fields": [
                    {
                        "id": "lookAndFeel",
                        "label": "Look and Feel Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "usability",
                        "label": "Usability and Humanity Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "performance",
                        "label": "Performance Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "operational",
                        "label": "Operational and Environmental Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "maintainability",
                        "label": "Maintainability and Support Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "security",
                        "label": "Security Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "cultural",
                        "label": "Cultural and Political Requirements",
                        "kind": "shell-list"
                    },
                    {
                        "id": "legal",
                        "label": "Legal Requirements",
                        "kind": "shell-list"
                    }
                ]
            },
            {
                "id": "projectIssues",
                "number": "7",
                "title": "Project Issues",
                "kind": "issues"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Analysis Models",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "agile-prd": {
        "id": "agile-prd",
        "name": "Agile PRD",
        "description": "Lightweight Product Requirements Document with personas and user stories.",
        "tier": "light",
        "coverSubtitle": "Product Requirements Document",
        "requirementModel": "story",
        "sections": [
            {
                "id": "overview",
                "number": "1",
                "title": "Overview",
                "kind": "group",
                "fields": [
                    {
                        "id": "vision",
                        "label": "Vision",
                        "kind": "prose"
                    },
                    {
                        "id": "problem",
                        "label": "Problem Statement",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "objectives",
                "number": "2",
                "title": "Goals and Objectives",
                "kind": "list"
            },
            {
                "id": "personas",
                "number": "3",
                "title": "Personas",
                "kind": "personas"
            },
            {
                "id": "userStories",
                "number": "4",
                "title": "User Stories",
                "kind": "user-stories"
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "5",
                "title": "Non-Functional Requirements",
                "kind": "list"
            },
            {
                "id": "openQuestions",
                "number": "6",
                "title": "Open Questions",
                "kind": "list"
            },
            {
                "id": "glossary",
                "number": "7",
                "title": "Glossary",
                "kind": "glossary"
            }
        ]
    },
    "urs": {
        "id": "urs",
        "name": "User Requirements Specification (URS)",
        "description": "High-level business, regulatory, and user needs for GxP / V-model engineering.",
        "tier": "detailed",
        "coverSubtitle": "User Requirements Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "overview",
                "number": "1",
                "title": "Purpose, Scope and Regulatory Context",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "scope",
                        "label": "Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "regulatoryContext",
                        "label": "Regulatory and Compliance Context",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "userNeeds",
                "number": "2",
                "title": "User Requirements",
                "kind": "requirement-group",
                "idPrefix": "URS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "priority",
                        "label": "Priority",
                        "type": "enum",
                        "enumValues": [
                            "Must",
                            "Should",
                            "Could"
                        ],
                        "required": true
                    },
                    {
                        "id": "gxpCritical",
                        "label": "GxP Critical",
                        "type": "boolean"
                    },
                    {
                        "id": "ownerRole",
                        "label": "Process Owner",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "constraints",
                "number": "3",
                "title": "Operational Constraints and Assumptions",
                "kind": "list"
            },
            {
                "id": "acceptanceCriteria",
                "number": "4",
                "title": "User Acceptance Scenarios",
                "kind": "table",
                "columns": [
                    {
                        "id": "scenarioId",
                        "label": "Scenario ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "scenario",
                        "label": "Operational Scenario",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedResult",
                        "label": "Acceptance Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "criticality",
                        "label": "Criticality",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ]
                    }
                ]
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Glossary and Acronyms",
                "kind": "glossary",
                "appendix": true
            }
        ]
    },
    "frs": {
        "id": "frs",
        "name": "Functional Requirements Specification (FRS)",
        "description": "Detailed system behaviors, interfaces, and controls fulfilling upstream URS obligations.",
        "tier": "detailed",
        "coverSubtitle": "Functional Requirements Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "overview",
                "number": "1",
                "title": "Overview and Architecture Context",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "systemContext",
                        "label": "System Context",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "interfaceSpecs",
                "number": "2",
                "title": "External and System Interfaces",
                "kind": "group",
                "fields": [
                    {
                        "id": "userInterfaces",
                        "label": "User Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "apiAndDataInterfaces",
                        "label": "APIs and Data Feeds",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "functionalModules",
                "number": "3",
                "title": "Functional Specifications",
                "kind": "feature-list",
                "idPrefix": "FRS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream URS IDs",
                        "type": "text"
                    },
                    {
                        "id": "riskLevel",
                        "label": "Risk Level",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ]
                    }
                ]
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "4",
                "title": "Non-Functional and Compliance Controls",
                "kind": "group",
                "fields": [
                    {
                        "id": "securityAndAccess",
                        "label": "Security, Audit Trail and Access Control",
                        "kind": "list"
                    },
                    {
                        "id": "performance",
                        "label": "Performance and Availability",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "URS to FRS Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Analysis Models",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "ds": {
        "id": "ds",
        "name": "Design Specification (DS)",
        "description": "Technical design, data dictionaries, security controls, and component architecture.",
        "tier": "detailed",
        "coverSubtitle": "Technical Design Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "architectureOverview",
                "number": "1",
                "title": "System Design Overview",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Design Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "runtimeTopology",
                        "label": "Deployment and Runtime Topology",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "designComponents",
                "number": "2",
                "title": "Component Design Specifications",
                "kind": "requirement-group",
                "idPrefix": "DS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream FRS IDs",
                        "type": "text"
                    },
                    {
                        "id": "moduleOwner",
                        "label": "Service or Component",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "dataDictionary",
                "number": "3",
                "title": "Data Model and Schema Dictionary",
                "kind": "table",
                "columns": [
                    {
                        "id": "entity",
                        "label": "Entity / Table",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "field",
                        "label": "Column / Attribute",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "dataType",
                        "label": "Data Type",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "constraints",
                        "label": "Constraints / Encryption",
                        "type": "text"
                    },
                    {
                        "id": "retentionPolicy",
                        "label": "Retention / Audit",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "securityControls",
                "number": "4",
                "title": "Technical Security Controls",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "area",
                        "label": "Domain",
                        "type": "enum",
                        "enumValues": [
                            "AuthN",
                            "AuthZ",
                            "Crypto",
                            "Audit",
                            "Network"
                        ]
                    },
                    {
                        "id": "mechanism",
                        "label": "Implementation Mechanism",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked FRS ID",
                        "type": "req-ref"
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "FRS to DS Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Architecture and Design Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "iq": {
        "id": "iq",
        "name": "Installation Qualification (IQ)",
        "description": "Verification protocol confirming hardware, software, configuration, and environment installation.",
        "tier": "light",
        "coverSubtitle": "Installation Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Protocol Purpose and Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "environmentScope",
                        "label": "Target Environments",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "prerequisites",
                "number": "2",
                "title": "Pre-Execution Prerequisites",
                "kind": "list"
            },
            {
                "id": "hardwareSoftwareInventory",
                "number": "3",
                "title": "Environment and Dependency Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "component",
                        "label": "Component / Package",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedVersion",
                        "label": "Expected Version / Spec",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "actualVersion",
                        "label": "Observed Value",
                        "type": "text"
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail",
                            "N/A"
                        ]
                    }
                ]
            },
            {
                "id": "testScripts",
                "number": "4",
                "title": "Installation Verification Test Scripts",
                "kind": "table",
                "idPrefix": "IQ",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Design Spec Ref",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "action",
                        "label": "Verification Step",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedResult",
                        "label": "Expected Result",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    },
                    {
                        "id": "evidenceRef",
                        "label": "Evidence Reference",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "discrepancyLog",
                "number": "5",
                "title": "Deviation and Discrepancy Log",
                "kind": "table",
                "columns": [
                    {
                        "id": "deviationId",
                        "label": "Deviation ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "summary",
                        "label": "Summary",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "severity",
                        "label": "Severity",
                        "type": "enum",
                        "enumValues": [
                            "Minor",
                            "Major",
                            "Critical"
                        ]
                    },
                    {
                        "id": "disposition",
                        "label": "Resolution / Disposition",
                        "type": "text"
                    }
                ]
            }
        ]
    },
    "oq": {
        "id": "oq",
        "name": "Operational Qualification (OQ)",
        "description": "Functional, boundary, security, and exception verification protocol against FRS specifications.",
        "tier": "light",
        "coverSubtitle": "Operational Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Operational Qualification Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "acceptanceStandard",
                        "label": "Overall Pass Criteria",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "testEnvironment",
                "number": "2",
                "title": "Test Data and Environment Controls",
                "kind": "prose"
            },
            {
                "id": "functionalTestScripts",
                "number": "3",
                "title": "Operational Test Scripts",
                "kind": "table",
                "idPrefix": "OQ",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "preconditions",
                        "label": "Preconditions",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "testSteps",
                        "label": "Test Procedure",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "negativeAndSecurityTests",
                "number": "4",
                "title": "Boundary, Error-Handling and Security Tests",
                "kind": "table",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS / Control Ref",
                        "type": "req-ref"
                    },
                    {
                        "id": "scenario",
                        "label": "Failure / Attack Vector",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedGuard",
                        "label": "Expected Containment",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "FRS to OQ Verification Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "pq": {
        "id": "pq",
        "name": "Performance Qualification (PQ)",
        "description": "End-to-end production-scale workflow, throughput, and URS operational acceptance protocol.",
        "tier": "light",
        "coverSubtitle": "Performance Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Performance Qualification Overview",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "releaseReadinessCriteria",
                        "label": "Go-Live Readiness Thresholds",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "operationalScenarios",
                "number": "2",
                "title": "End-to-End Business Workflow Trials",
                "kind": "table",
                "idPrefix": "PQ",
                "columns": [
                    {
                        "id": "trialId",
                        "label": "Trial ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "workflow",
                        "label": "Production Workflow",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Business Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "performanceBenchmarks",
                "number": "3",
                "title": "Load, Latency and Reliability Benchmarks",
                "kind": "table",
                "columns": [
                    {
                        "id": "metric",
                        "label": "Metric / SLA",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "targetSla",
                        "label": "Target SLA",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "measuredValue",
                        "label": "Observed Result",
                        "type": "text"
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS / NFR Ref",
                        "type": "req-ref"
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "signOffSummary",
                "number": "4",
                "title": "Qualification Summary and Sign-Off Criteria",
                "kind": "prose"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "URS to PQ Traceability Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "rtm": {
        "id": "rtm",
        "name": "Requirements Traceability Matrix (RTM)",
        "description": "Cross-document verification coverage matrix linking business needs to design and test protocols.",
        "tier": "light",
        "coverSubtitle": "Requirements Traceability Matrix",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "summary",
                "number": "1",
                "title": "Traceability Coverage Summary",
                "kind": "prose"
            },
            {
                "id": "matrixRows",
                "number": "2",
                "title": "Cross-Lifecycle Traceability Rows",
                "kind": "traceability-matrix"
            },
            {
                "id": "unmappedRisks",
                "number": "3",
                "title": "Coverage Gaps and Suspect Links",
                "kind": "issues"
            }
        ]
    }
});

export const FALLBACK_SUITE_SPECS = Object.freeze({
    "urs": {
        "id": "urs",
        "name": "User Requirements Specification (URS)",
        "description": "High-level business, regulatory, and user needs for GxP / V-model engineering.",
        "tier": "detailed",
        "coverSubtitle": "User Requirements Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "overview",
                "number": "1",
                "title": "Purpose, Scope and Regulatory Context",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "scope",
                        "label": "Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "regulatoryContext",
                        "label": "Regulatory and Compliance Context",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "userNeeds",
                "number": "2",
                "title": "User Requirements",
                "kind": "requirement-group",
                "idPrefix": "URS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "priority",
                        "label": "Priority",
                        "type": "enum",
                        "enumValues": [
                            "Must",
                            "Should",
                            "Could"
                        ],
                        "required": true
                    },
                    {
                        "id": "gxpCritical",
                        "label": "GxP Critical",
                        "type": "boolean"
                    },
                    {
                        "id": "ownerRole",
                        "label": "Process Owner",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "constraints",
                "number": "3",
                "title": "Operational Constraints and Assumptions",
                "kind": "list"
            },
            {
                "id": "acceptanceCriteria",
                "number": "4",
                "title": "User Acceptance Scenarios",
                "kind": "table",
                "columns": [
                    {
                        "id": "scenarioId",
                        "label": "Scenario ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "scenario",
                        "label": "Operational Scenario",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedResult",
                        "label": "Acceptance Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "criticality",
                        "label": "Criticality",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ]
                    }
                ]
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Glossary and Acronyms",
                "kind": "glossary",
                "appendix": true
            }
        ]
    },
    "frs": {
        "id": "frs",
        "name": "Functional Requirements Specification (FRS)",
        "description": "Detailed system behaviors, interfaces, and controls fulfilling upstream URS obligations.",
        "tier": "detailed",
        "coverSubtitle": "Functional Requirements Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "overview",
                "number": "1",
                "title": "Overview and Architecture Context",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "systemContext",
                        "label": "System Context",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "interfaceSpecs",
                "number": "2",
                "title": "External and System Interfaces",
                "kind": "group",
                "fields": [
                    {
                        "id": "userInterfaces",
                        "label": "User Interfaces",
                        "kind": "prose"
                    },
                    {
                        "id": "apiAndDataInterfaces",
                        "label": "APIs and Data Feeds",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "functionalModules",
                "number": "3",
                "title": "Functional Specifications",
                "kind": "feature-list",
                "idPrefix": "FRS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream URS IDs",
                        "type": "text"
                    },
                    {
                        "id": "riskLevel",
                        "label": "Risk Level",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ]
                    }
                ]
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "4",
                "title": "Non-Functional and Compliance Controls",
                "kind": "group",
                "fields": [
                    {
                        "id": "securityAndAccess",
                        "label": "Security, Audit Trail and Access Control",
                        "kind": "list"
                    },
                    {
                        "id": "performance",
                        "label": "Performance and Availability",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "URS to FRS Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Analysis Models",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "ds": {
        "id": "ds",
        "name": "Design Specification (DS)",
        "description": "Technical design, data dictionaries, security controls, and component architecture.",
        "tier": "detailed",
        "coverSubtitle": "Technical Design Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "architectureOverview",
                "number": "1",
                "title": "System Design Overview",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Design Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "runtimeTopology",
                        "label": "Deployment and Runtime Topology",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "designComponents",
                "number": "2",
                "title": "Component Design Specifications",
                "kind": "requirement-group",
                "idPrefix": "DS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream FRS IDs",
                        "type": "text"
                    },
                    {
                        "id": "moduleOwner",
                        "label": "Service or Component",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "dataDictionary",
                "number": "3",
                "title": "Data Model and Schema Dictionary",
                "kind": "table",
                "columns": [
                    {
                        "id": "entity",
                        "label": "Entity / Table",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "field",
                        "label": "Column / Attribute",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "dataType",
                        "label": "Data Type",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "constraints",
                        "label": "Constraints / Encryption",
                        "type": "text"
                    },
                    {
                        "id": "retentionPolicy",
                        "label": "Retention / Audit",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "securityControls",
                "number": "4",
                "title": "Technical Security Controls",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "area",
                        "label": "Domain",
                        "type": "enum",
                        "enumValues": [
                            "AuthN",
                            "AuthZ",
                            "Crypto",
                            "Audit",
                            "Network"
                        ]
                    },
                    {
                        "id": "mechanism",
                        "label": "Implementation Mechanism",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked FRS ID",
                        "type": "req-ref"
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "FRS to DS Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Architecture and Design Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "iq": {
        "id": "iq",
        "name": "Installation Qualification (IQ)",
        "description": "Verification protocol confirming hardware, software, configuration, and environment installation.",
        "tier": "light",
        "coverSubtitle": "Installation Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Protocol Purpose and Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "environmentScope",
                        "label": "Target Environments",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "prerequisites",
                "number": "2",
                "title": "Pre-Execution Prerequisites",
                "kind": "list"
            },
            {
                "id": "hardwareSoftwareInventory",
                "number": "3",
                "title": "Environment and Dependency Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "component",
                        "label": "Component / Package",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedVersion",
                        "label": "Expected Version / Spec",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "actualVersion",
                        "label": "Observed Value",
                        "type": "text"
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail",
                            "N/A"
                        ]
                    }
                ]
            },
            {
                "id": "testScripts",
                "number": "4",
                "title": "Installation Verification Test Scripts",
                "kind": "table",
                "idPrefix": "IQ",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Design Spec Ref",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "action",
                        "label": "Verification Step",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedResult",
                        "label": "Expected Result",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    },
                    {
                        "id": "evidenceRef",
                        "label": "Evidence Reference",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "discrepancyLog",
                "number": "5",
                "title": "Deviation and Discrepancy Log",
                "kind": "table",
                "columns": [
                    {
                        "id": "deviationId",
                        "label": "Deviation ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "summary",
                        "label": "Summary",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "severity",
                        "label": "Severity",
                        "type": "enum",
                        "enumValues": [
                            "Minor",
                            "Major",
                            "Critical"
                        ]
                    },
                    {
                        "id": "disposition",
                        "label": "Resolution / Disposition",
                        "type": "text"
                    }
                ]
            }
        ]
    },
    "oq": {
        "id": "oq",
        "name": "Operational Qualification (OQ)",
        "description": "Functional, boundary, security, and exception verification protocol against FRS specifications.",
        "tier": "light",
        "coverSubtitle": "Operational Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Operational Qualification Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "acceptanceStandard",
                        "label": "Overall Pass Criteria",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "testEnvironment",
                "number": "2",
                "title": "Test Data and Environment Controls",
                "kind": "prose"
            },
            {
                "id": "functionalTestScripts",
                "number": "3",
                "title": "Operational Test Scripts",
                "kind": "table",
                "idPrefix": "OQ",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "preconditions",
                        "label": "Preconditions",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "testSteps",
                        "label": "Test Procedure",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "negativeAndSecurityTests",
                "number": "4",
                "title": "Boundary, Error-Handling and Security Tests",
                "kind": "table",
                "columns": [
                    {
                        "id": "testId",
                        "label": "Test ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS / Control Ref",
                        "type": "req-ref"
                    },
                    {
                        "id": "scenario",
                        "label": "Failure / Attack Vector",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedGuard",
                        "label": "Expected Containment",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "FRS to OQ Verification Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "pq": {
        "id": "pq",
        "name": "Performance Qualification (PQ)",
        "description": "End-to-end production-scale workflow, throughput, and URS operational acceptance protocol.",
        "tier": "light",
        "coverSubtitle": "Performance Qualification Protocol",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "purposeAndScope",
                "number": "1",
                "title": "Performance Qualification Overview",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose",
                        "kind": "prose"
                    },
                    {
                        "id": "releaseReadinessCriteria",
                        "label": "Go-Live Readiness Thresholds",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "operationalScenarios",
                "number": "2",
                "title": "End-to-End Business Workflow Trials",
                "kind": "table",
                "idPrefix": "PQ",
                "columns": [
                    {
                        "id": "trialId",
                        "label": "Trial ID",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true
                    },
                    {
                        "id": "workflow",
                        "label": "Production Workflow",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Business Outcome",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "performanceBenchmarks",
                "number": "3",
                "title": "Load, Latency and Reliability Benchmarks",
                "kind": "table",
                "columns": [
                    {
                        "id": "metric",
                        "label": "Metric / SLA",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "targetSla",
                        "label": "Target SLA",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "measuredValue",
                        "label": "Observed Result",
                        "type": "text"
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS / NFR Ref",
                        "type": "req-ref"
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ]
                    }
                ]
            },
            {
                "id": "signOffSummary",
                "number": "4",
                "title": "Qualification Summary and Sign-Off Criteria",
                "kind": "prose"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "URS to PQ Traceability Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "rtm": {
        "id": "rtm",
        "name": "Requirements Traceability Matrix (RTM)",
        "description": "Cross-document verification coverage matrix linking business needs to design and test protocols.",
        "tier": "light",
        "coverSubtitle": "Requirements Traceability Matrix",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "summary",
                "number": "1",
                "title": "Traceability Coverage Summary",
                "kind": "prose"
            },
            {
                "id": "matrixRows",
                "number": "2",
                "title": "Cross-Lifecycle Traceability Rows",
                "kind": "traceability-matrix"
            },
            {
                "id": "unmappedRisks",
                "number": "3",
                "title": "Coverage Gaps and Suspect Links",
                "kind": "issues"
            }
        ]
    }
});
