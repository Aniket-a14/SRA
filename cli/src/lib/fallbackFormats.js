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
        "description": "Modern requirements-engineering standard with rationale, source, and verification methods.",
        "tier": "detailed"
    },
    {
        "id": "volere",
        "name": "Volere",
        "description": "Robertson Volere template — use-case driven, requirement shells with measurable fit criteria.",
        "tier": "detailed"
    },
    {
        "id": "agile-prd",
        "name": "Agile PRD",
        "description": "Product Requirements Document with outcome metrics, personas, user stories, and release slices.",
        "tier": "light"
    }
]);

export const FALLBACK_FORMAT_SPECS = Object.freeze({
    "ieee830": {
        "id": "ieee830",
        "name": "IEEE 830-1998",
        "description": "Classic Software Requirements Specification (6 chapters + appendices).",
        "tier": "detailed",
        "category": "SRS",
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
        "description": "Modern requirements-engineering standard with rationale, source, and verification methods.",
        "tier": "detailed",
        "category": "SRS",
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
                        "id": "executiveSummary",
                        "label": "Executive Summary",
                        "kind": "prose"
                    },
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
        "description": "Robertson Volere template — use-case driven, requirement shells with measurable fit criteria.",
        "tier": "detailed",
        "category": "SRS",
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
                        "id": "executiveSummary",
                        "label": "Executive Summary",
                        "kind": "prose"
                    },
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
        "description": "Product Requirements Document with outcome metrics, personas, user stories, and release slices.",
        "tier": "light",
        "category": "PRD",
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
                        "id": "executiveSummary",
                        "label": "Executive Summary",
                        "kind": "prose"
                    },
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
                "id": "successMetrics",
                "number": "3",
                "title": "Success Metrics and KPIs",
                "kind": "table",
                "columns": [
                    {
                        "id": "metric",
                        "label": "Metric",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "baseline",
                        "label": "Baseline",
                        "type": "text",
                        "widthWeight": 1
                    },
                    {
                        "id": "target",
                        "label": "Target SLA",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "instrument",
                        "label": "Measurement Source",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "personas",
                "number": "4",
                "title": "Personas",
                "kind": "personas"
            },
            {
                "id": "userStories",
                "number": "5",
                "title": "User Stories",
                "kind": "user-stories"
            },
            {
                "id": "releaseSlices",
                "number": "6",
                "title": "Release Slicing and Scope",
                "kind": "table",
                "columns": [
                    {
                        "id": "slice",
                        "label": "Milestone / Slice",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "storyRef",
                        "label": "Story IDs",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "deliverable",
                        "label": "User-Visible Deliverable",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "targetWindow",
                        "label": "Target Window (only if the brief gives one, else TBD)",
                        "type": "text",
                        "widthWeight": 1
                    },
                    {
                        "id": "dependsOn",
                        "label": "Depends On (slice names)",
                        "type": "text",
                        "widthWeight": 1
                    },
                    {
                        "id": "status",
                        "label": "Priority",
                        "type": "enum",
                        "enumValues": [
                            "P0",
                            "P1",
                            "P2"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "nonFunctionalRequirements",
                "number": "7",
                "title": "Non-Functional Requirements",
                "kind": "list"
            },
            {
                "id": "openQuestions",
                "number": "8",
                "title": "Open Questions",
                "kind": "list"
            },
            {
                "id": "glossary",
                "number": "9",
                "title": "Glossary",
                "kind": "glossary"
            }
        ]
    }
});
