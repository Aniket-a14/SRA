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
        "id": "dsw",
        "name": "Design Specification Workbook (DSW)",
        "description": "Comprehensive component, interface, state, schema, and resilience engineering workbook deriving from FRS/URS.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "DSW"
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
    },
    {
        "id": "brd",
        "name": "Business Requirements Document (BRD)",
        "description": "Executive business case, stakeholder matrix, operational scope, and quantified ROI metrics.",
        "tier": "detailed",
        "category": "URS",
        "idPrefix": "BRD"
    },
    {
        "id": "hld",
        "name": "High-Level Architecture Design (HLD)",
        "description": "Distributed system topology, service decomposition, integration protocols, and non-functional budgets.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "HLD"
    },
    {
        "id": "lld",
        "name": "Low-Level Component Design (LLD)",
        "description": "Detailed module classes, state machines, storage indexes, concurrency locks, and error catalogs.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "LLD"
    },
    {
        "id": "adr",
        "name": "Architecture Decision Records (ADR)",
        "description": "Structured architecture trade-off ledger capturing context, options, consequences, and reversibility.",
        "tier": "light",
        "category": "DS",
        "idPrefix": "ADR"
    },
    {
        "id": "api-contract",
        "name": "API & Integration Contract",
        "description": "Endpoint contracts, auth scopes, idempotency keys, webhook events, and rate-limit SLAs.",
        "tier": "detailed",
        "category": "FRS",
        "idPrefix": "API"
    },
    {
        "id": "master-test-plan",
        "name": "Master QA & System Test Plan",
        "description": "Verification strategy, automated test suites, fault injection scenarios, and release gate criteria.",
        "tier": "light",
        "category": "OQ",
        "idPrefix": "TP"
    },
    {
        "id": "iec62304-srs",
        "name": "IEC 62304 Medical Device SRS",
        "description": "Medical software lifecycle specification with safety classification (Class A/B/C), SOUP ledger, and PHI controls.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "MSRS"
    },
    {
        "id": "fmea-risk",
        "name": "Hazard & FMEA Risk Analysis",
        "description": "ISO 14971 / clinical FMEA failure modes, RPN scoring, control mitigations, and residual risk acceptance.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "RISK"
    },
    {
        "id": "part11-assessment",
        "name": "21 CFR Part 11 & HIPAA Controls",
        "description": "Electronic records, audit trails, e-signatures, BAA encryption, and access governance specification.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "P11"
    },
    {
        "id": "soc2-security",
        "name": "SOC 2 Trust Services Security Spec",
        "description": "AICPA SOC 2 CC6/CC7/A1/C1 security requirements, control owners, evidence trails, and continuous checks.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "SOC"
    },
    {
        "id": "threat-model",
        "name": "STRIDE Threat Model & Defense Spec",
        "description": "Trust boundary asset analysis, STRIDE attack vectors, mitigations linked to security specs, and abuse tests.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "THR"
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
        "id": "urs-frs-dsw",
        "name": "Core Engineering Trio (URS -> FRS -> DSW)",
        "description": "End-to-end connected specification chain linking URS -> FRS -> Design Specification Workbook -> RTM from a single input.",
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
                "slotKey": "dsw",
                "label": "Design Spec Workbook (DSW)",
                "category": "DS",
                "defaultFormatId": "dsw",
                "required": true,
                "upstreamSlots": [
                    "frs"
                ],
                "traceRelation": "DESIGNED_BY"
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
                    "dsw"
                ],
                "traceRelation": "CONSOLIDATES"
            }
        ]
    },
    {
        "id": "gamp5-validation",
        "name": "GAMP 5 / GxP Validation Suite",
        "description": "Regulated multi-document lifecycle linking URS -> FRS -> DSW -> IQ / OQ / PQ and consolidated RTM.",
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
    },
    {
        "id": "agile-product-suite",
        "name": "Agile Product & API Delivery Suite",
        "description": "Connects Business Case (BRD) -> Agile PRD -> API Contract -> Master QA Test Plan.",
        "nodes": [
            {
                "slotKey": "brd",
                "label": "Business Requirements (BRD)",
                "category": "URS",
                "defaultFormatId": "brd",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "prd",
                "label": "Agile PRD",
                "category": "PRD",
                "defaultFormatId": "agile-prd",
                "required": true,
                "upstreamSlots": [
                    "brd"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "api",
                "label": "API & Integration Contract",
                "category": "FRS",
                "defaultFormatId": "api-contract",
                "required": true,
                "upstreamSlots": [
                    "prd"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "tp",
                "label": "Master QA Test Plan",
                "category": "OQ",
                "defaultFormatId": "master-test-plan",
                "required": false,
                "upstreamSlots": [
                    "prd",
                    "api"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            }
        ]
    },
    {
        "id": "medtech-iec62304",
        "name": "MedTech IEC 62304 & Risk Suite",
        "description": "Medical device software chain linking Clinical URS -> IEC 62304 SRS -> DSW -> FMEA Risk -> IQ/OQ -> RTM.",
        "nodes": [
            {
                "slotKey": "urs",
                "label": "Clinical User Needs (URS)",
                "category": "URS",
                "defaultFormatId": "urs",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "msrs",
                "label": "IEC 62304 Software SRS",
                "category": "SRS",
                "defaultFormatId": "iec62304-srs",
                "required": true,
                "upstreamSlots": [
                    "urs"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "dsw",
                "label": "Design Workbook (DSW)",
                "category": "DS",
                "defaultFormatId": "dsw",
                "required": true,
                "upstreamSlots": [
                    "msrs"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "risk",
                "label": "Hazard & FMEA Analysis",
                "category": "CUSTOM",
                "defaultFormatId": "fmea-risk",
                "required": true,
                "upstreamSlots": [
                    "msrs",
                    "dsw"
                ],
                "traceRelation": "RELATED"
            },
            {
                "slotKey": "oq",
                "label": "Operational Verification (OQ)",
                "category": "OQ",
                "defaultFormatId": "oq",
                "required": true,
                "upstreamSlots": [
                    "msrs",
                    "risk"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            },
            {
                "slotKey": "rtm",
                "label": "Regulatory Traceability Matrix",
                "category": "RTM",
                "defaultFormatId": "rtm",
                "required": false,
                "upstreamSlots": [
                    "urs",
                    "msrs",
                    "dsw",
                    "risk",
                    "oq"
                ],
                "traceRelation": "CONSOLIDATES"
            }
        ]
    },
    {
        "id": "soc2-security-suite",
        "name": "SOC 2 & Security Assurance Suite",
        "description": "Connects Business Scope (BRD) -> SOC 2 Security Spec -> HLD -> STRIDE Threat Model -> Master Test Plan -> RTM.",
        "nodes": [
            {
                "slotKey": "brd",
                "label": "Business Scope (BRD)",
                "category": "URS",
                "defaultFormatId": "brd",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "soc2",
                "label": "SOC 2 Security Spec",
                "category": "SRS",
                "defaultFormatId": "soc2-security",
                "required": true,
                "upstreamSlots": [
                    "brd"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "hld",
                "label": "High-Level Architecture (HLD)",
                "category": "DS",
                "defaultFormatId": "hld",
                "required": true,
                "upstreamSlots": [
                    "soc2"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "threat",
                "label": "STRIDE Threat Model",
                "category": "DS",
                "defaultFormatId": "threat-model",
                "required": true,
                "upstreamSlots": [
                    "hld",
                    "soc2"
                ],
                "traceRelation": "RELATED"
            },
            {
                "slotKey": "tp",
                "label": "Security Test Plan",
                "category": "OQ",
                "defaultFormatId": "master-test-plan",
                "required": true,
                "upstreamSlots": [
                    "soc2",
                    "threat"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            },
            {
                "slotKey": "rtm",
                "label": "Control Evidence RTM",
                "category": "RTM",
                "defaultFormatId": "rtm",
                "required": false,
                "upstreamSlots": [
                    "brd",
                    "soc2",
                    "hld",
                    "threat",
                    "tp"
                ],
                "traceRelation": "CONSOLIDATES"
            }
        ]
    },
    {
        "id": "enterprise-arch-suite",
        "name": "Enterprise Architecture & Delivery Suite",
        "description": "Connects BRD -> High-Level Architecture (HLD) -> Low-Level Design (LLD) -> API Contract -> Master Test Plan -> RTM.",
        "nodes": [
            {
                "slotKey": "brd",
                "label": "Business Requirements (BRD)",
                "category": "URS",
                "defaultFormatId": "brd",
                "required": true,
                "upstreamSlots": []
            },
            {
                "slotKey": "hld",
                "label": "High-Level Architecture (HLD)",
                "category": "DS",
                "defaultFormatId": "hld",
                "required": true,
                "upstreamSlots": [
                    "brd"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "lld",
                "label": "Low-Level Design (LLD)",
                "category": "DS",
                "defaultFormatId": "lld",
                "required": true,
                "upstreamSlots": [
                    "hld"
                ],
                "traceRelation": "DESIGNED_BY"
            },
            {
                "slotKey": "api",
                "label": "API & Integration Contract",
                "category": "FRS",
                "defaultFormatId": "api-contract",
                "required": true,
                "upstreamSlots": [
                    "hld",
                    "lld"
                ],
                "traceRelation": "DERIVES"
            },
            {
                "slotKey": "tp",
                "label": "System Test Plan",
                "category": "OQ",
                "defaultFormatId": "master-test-plan",
                "required": true,
                "upstreamSlots": [
                    "api",
                    "brd"
                ],
                "traceRelation": "VERIFIED_BY_OQ"
            },
            {
                "slotKey": "rtm",
                "label": "Architecture RTM",
                "category": "RTM",
                "defaultFormatId": "rtm",
                "required": false,
                "upstreamSlots": [
                    "brd",
                    "hld",
                    "lld",
                    "api",
                    "tp"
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
    },
    "urs": {
        "id": "urs",
        "name": "User Requirements Specification (URS)",
        "description": "High-level business, regulatory, and user needs for GxP / V-model engineering.",
        "tier": "detailed",
        "category": "URS",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "scenario",
                        "label": "Operational Scenario",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Acceptance Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "criticality",
                        "label": "Criticality",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ],
                        "widthWeight": 1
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
        "category": "FRS",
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
        "category": "DS",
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "field",
                        "label": "Column / Attribute",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "dataType",
                        "label": "Data Type",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "constraints",
                        "label": "Constraints / Encryption",
                        "type": "text",
                        "widthWeight": 3
                    },
                    {
                        "id": "retentionPolicy",
                        "label": "Retention / Audit",
                        "type": "text",
                        "widthWeight": 2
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
                        "required": true,
                        "widthWeight": 1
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
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mechanism",
                        "label": "Implementation Mechanism",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked FRS ID",
                        "type": "req-ref",
                        "widthWeight": 1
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
    "dsw": {
        "id": "dsw",
        "name": "Design Specification Workbook (DSW)",
        "description": "Comprehensive component, interface, state, schema, and resilience engineering workbook deriving from FRS/URS.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "DSW",
        "coverSubtitle": "Design Specification Workbook",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "workbookControl",
                "number": "1",
                "title": "Workbook Scope and System Boundaries",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose and Baseline Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "architectureDrivers",
                        "label": "Architecture Drivers and Trade-Offs",
                        "kind": "prose"
                    },
                    {
                        "id": "designConstraints",
                        "label": "Platform and Runtime Constraints",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "componentDesign",
                "number": "2",
                "title": "Component and Module Engineering Specifications",
                "kind": "requirement-group",
                "idPrefix": "DSW",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream FRS / URS IDs",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "componentOwner",
                        "label": "Module / Service Owner",
                        "type": "text"
                    },
                    {
                        "id": "interfaceContract",
                        "label": "Interface / Boundary",
                        "type": "text"
                    },
                    {
                        "id": "failureMode",
                        "label": "Primary Failure Mode",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "interfaceAndApiMatrix",
                "number": "3",
                "title": "Interface and API Contract Matrix",
                "kind": "table",
                "columns": [
                    {
                        "id": "interfaceId",
                        "label": "Interface ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "producer",
                        "label": "Producer",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "consumer",
                        "label": "Consumer",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "protocol",
                        "label": "Protocol / Contract",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "errorHandling",
                        "label": "Timeout & Error Behavior",
                        "type": "text",
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "dataModelAndState",
                "number": "4",
                "title": "Data Model, State Transitions and Retention",
                "kind": "table",
                "columns": [
                    {
                        "id": "entity",
                        "label": "Entity / Aggregate",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "keyAttributes",
                        "label": "Key Fields & Types",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "stateTransitions",
                        "label": "State Lifecycle",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "retentionOrPiiClass",
                        "label": "Classification / Retention",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "securityAndResilience",
                "number": "5",
                "title": "Security, Auditability and Resilience Controls",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Upstream Req",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "layer",
                        "label": "Layer",
                        "type": "enum",
                        "enumValues": [
                            "AuthN",
                            "AuthZ",
                            "Transport",
                            "Storage",
                            "Audit",
                            "Availability"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mechanism",
                        "label": "Engineering Control",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "recoveryTarget",
                        "label": "RTO / Failover Target",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "6",
                "title": "FRS to DSW Design Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Design and Sequence Diagrams",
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
        "category": "IQ",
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "expectedVersion",
                        "label": "Expected Version / Spec",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "actualVersion",
                        "label": "Observed Value",
                        "type": "text",
                        "widthWeight": 2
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
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Design Spec Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "action",
                        "label": "Verification Step",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Expected Result",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "evidenceRef",
                        "label": "Evidence Reference",
                        "type": "text",
                        "widthWeight": 2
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "summary",
                        "label": "Summary",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "severity",
                        "label": "Severity",
                        "type": "enum",
                        "enumValues": [
                            "Minor",
                            "Major",
                            "Critical"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "disposition",
                        "label": "Resolution / Disposition",
                        "type": "text",
                        "widthWeight": 2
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
        "category": "OQ",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "preconditions",
                        "label": "Preconditions",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "testSteps",
                        "label": "Test Procedure",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS / Control Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "scenario",
                        "label": "Failure / Attack Vector",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedGuard",
                        "label": "Expected Containment",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
        "category": "PQ",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "workflow",
                        "label": "Production Workflow",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Business Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "targetSla",
                        "label": "Target SLA",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "measuredValue",
                        "label": "Observed Result",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS / NFR Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
        "category": "RTM",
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
    },
    "brd": {
        "id": "brd",
        "name": "Business Requirements Document (BRD)",
        "description": "Executive business case, stakeholder matrix, operational scope, and quantified ROI metrics.",
        "tier": "detailed",
        "category": "URS",
        "idPrefix": "BRD",
        "coverSubtitle": "Business Requirements Document",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "executiveSummary",
                "number": "1",
                "title": "Executive Case and Opportunity",
                "kind": "group",
                "fields": [
                    {
                        "id": "problemStatement",
                        "label": "Business Problem and Drivers",
                        "kind": "prose"
                    },
                    {
                        "id": "proposedScope",
                        "label": "In-Scope and Out-of-Scope Boundaries",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "stakeholders",
                "number": "2",
                "title": "Executive Sponsors and Stakeholders",
                "kind": "stakeholders"
            },
            {
                "id": "businessObjectives",
                "number": "3",
                "title": "Business Objectives and Financial / Operational KPIs",
                "kind": "table",
                "columns": [
                    {
                        "id": "objectiveId",
                        "label": "Objective ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "goal",
                        "label": "Business Objective",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "kpiMetric",
                        "label": "Target KPI",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "owner",
                        "label": "Executive Owner",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "businessRequirements",
                "number": "4",
                "title": "Business Capabilities and Rules",
                "kind": "requirement-group",
                "idPrefix": "BRD",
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
                        "id": "businessUnit",
                        "label": "Department / Stream",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "constraintsAndAssumptions",
                "number": "5",
                "title": "Budget, Legal and Timeline Constraints",
                "kind": "list"
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Business Glossary",
                "kind": "glossary",
                "appendix": true
            }
        ]
    },
    "hld": {
        "id": "hld",
        "name": "High-Level Architecture Design (HLD)",
        "description": "Distributed system topology, service decomposition, integration protocols, and non-functional budgets.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "HLD",
        "coverSubtitle": "High-Level Architecture Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "systemContext",
                "number": "1",
                "title": "Architecture Context and Guiding Principles",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Architecture Vision",
                        "kind": "prose"
                    },
                    {
                        "id": "deploymentModel",
                        "label": "Cloud Topology and Tenancy Model",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "serviceTopology",
                "number": "2",
                "title": "Service and Subsystem Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "serviceId",
                        "label": "Service",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "responsibility",
                        "label": "Bounded Responsibility",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "dataStore",
                        "label": "State / Storage Engine",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "scalingModel",
                        "label": "Scaling Pattern",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "architectureRequirements",
                "number": "3",
                "title": "Architectural Requirements and Invariants",
                "kind": "requirement-group",
                "idPrefix": "HLD",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream Req IDs",
                        "type": "text"
                    },
                    {
                        "id": "domain",
                        "label": "Architecture Domain",
                        "type": "enum",
                        "enumValues": [
                            "Compute",
                            "Data",
                            "Security",
                            "Observability",
                            "Network"
                        ]
                    }
                ]
            },
            {
                "id": "integrationMatrix",
                "number": "4",
                "title": "Cross-Service Communication and Event Contracts",
                "kind": "table",
                "columns": [
                    {
                        "id": "flowId",
                        "label": "Flow ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "source",
                        "label": "Source",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "target",
                        "label": "Target",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "transport",
                        "label": "Sync / Async Protocol",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "nfrBudgets",
                "number": "5",
                "title": "Latency, Availability and Cost Budgets",
                "kind": "list"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Architecture Topology Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "lld": {
        "id": "lld",
        "name": "Low-Level Component Design (LLD)",
        "description": "Detailed module classes, state machines, storage indexes, concurrency locks, and error catalogs.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "LLD",
        "coverSubtitle": "Low-Level Design Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "moduleOverview",
                "number": "1",
                "title": "Module Responsibilities and Dependencies",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Component Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "concurrencyModel",
                        "label": "Concurrency, Locking and Idempotency",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "componentContracts",
                "number": "2",
                "title": "Detailed Implementation Specifications",
                "kind": "requirement-group",
                "idPrefix": "LLD",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream HLD / FRS IDs",
                        "type": "text"
                    },
                    {
                        "id": "modulePath",
                        "label": "Package / Module",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "schemaIndexes",
                "number": "3",
                "title": "Database Tables, Keys and Indexes",
                "kind": "table",
                "columns": [
                    {
                        "id": "table",
                        "label": "Table / Collection",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "columns",
                        "label": "Columns & Nullability",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "indexes",
                        "label": "Indexes / Uniqueness",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "errorCatalog",
                "number": "4",
                "title": "Deterministic Error Code Catalog",
                "kind": "table",
                "columns": [
                    {
                        "id": "code",
                        "label": "Error Code",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "httpStatus",
                        "label": "HTTP Status",
                        "type": "text",
                        "widthWeight": 1
                    },
                    {
                        "id": "condition",
                        "label": "Trigger Condition",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "retryPolicy",
                        "label": "Client Recovery",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Sequence and State Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "adr": {
        "id": "adr",
        "name": "Architecture Decision Records (ADR)",
        "description": "Structured architecture trade-off ledger capturing context, options, consequences, and reversibility.",
        "tier": "light",
        "category": "DS",
        "idPrefix": "ADR",
        "coverSubtitle": "Architecture Decision Ledger",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "decisionContext",
                "number": "1",
                "title": "Architectural Governance Context",
                "kind": "prose"
            },
            {
                "id": "decisionLog",
                "number": "2",
                "title": "Decision Ledger and Trade-Offs",
                "kind": "table",
                "idPrefix": "ADR",
                "columns": [
                    {
                        "id": "adrId",
                        "label": "ADR ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "title",
                        "label": "Decision Title",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Proposed",
                            "Accepted",
                            "Superseded",
                            "Deprecated"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "alternativesConsidered",
                        "label": "Options Evaluated",
                        "type": "text",
                        "widthWeight": 3
                    },
                    {
                        "id": "consequences",
                        "label": "Trade-Offs & Impact",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "bindingStandards",
                "number": "3",
                "title": "Binding Engineering Mandates",
                "kind": "requirement-group",
                "idPrefix": "ADR",
                "requirementModel": "iso-29148"
            },
            {
                "id": "deferredRisks",
                "number": "4",
                "title": "Technical Debt and Revisit Triggers",
                "kind": "issues"
            }
        ]
    },
    "api-contract": {
        "id": "api-contract",
        "name": "API & Integration Contract",
        "description": "Endpoint contracts, auth scopes, idempotency keys, webhook events, and rate-limit SLAs.",
        "tier": "detailed",
        "category": "FRS",
        "idPrefix": "API",
        "coverSubtitle": "API & Integration Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "apiStandards",
                "number": "1",
                "title": "Authentication, Versioning and Transport Rules",
                "kind": "group",
                "fields": [
                    {
                        "id": "authModel",
                        "label": "AuthN / Scopes / Signatures",
                        "kind": "prose"
                    },
                    {
                        "id": "versioningPolicy",
                        "label": "Versioning and Deprecation Policy",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "endpointsMatrix",
                "number": "2",
                "title": "HTTP / RPC Endpoint Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "endpointId",
                        "label": "Op ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "methodPath",
                        "label": "Method & Route",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "requestSchema",
                        "label": "Request Contract",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "responseSchema",
                        "label": "Response & Statuses",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "apiRequirements",
                "number": "3",
                "title": "Behavioral Contract Guarantees",
                "kind": "requirement-group",
                "idPrefix": "API",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream Req IDs",
                        "type": "text"
                    },
                    {
                        "id": "idempotent",
                        "label": "Idempotent",
                        "type": "boolean"
                    }
                ]
            },
            {
                "id": "webhookEvents",
                "number": "4",
                "title": "Asynchronous Webhooks and Event Schemas",
                "kind": "table",
                "columns": [
                    {
                        "id": "event",
                        "label": "Event Name",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "payload",
                        "label": "Payload Summary",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "deliveryGuarantee",
                        "label": "Retry & DLQ Policy",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "rateLimitsAndSlas",
                "number": "5",
                "title": "Quotas, Rate Limits and Latency SLOs",
                "kind": "list"
            }
        ]
    },
    "master-test-plan": {
        "id": "master-test-plan",
        "name": "Master QA & System Test Plan",
        "description": "Verification strategy, automated test suites, fault injection scenarios, and release gate criteria.",
        "tier": "light",
        "category": "OQ",
        "idPrefix": "TP",
        "coverSubtitle": "Master Verification & Test Plan",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "testStrategy",
                "number": "1",
                "title": "Verification Strategy and Environments",
                "kind": "group",
                "fields": [
                    {
                        "id": "scope",
                        "label": "Scope and Test Pyramid",
                        "kind": "prose"
                    },
                    {
                        "id": "entryExitCriteria",
                        "label": "Entry and Release Exit Criteria",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "testCases",
                "number": "2",
                "title": "End-to-End Verification Scenarios",
                "kind": "table",
                "idPrefix": "TP",
                "columns": [
                    {
                        "id": "caseId",
                        "label": "Case ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Upstream Req Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "level",
                        "label": "Layer",
                        "type": "enum",
                        "enumValues": [
                            "Unit",
                            "Integration",
                            "E2E",
                            "Load",
                            "Security"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "procedure",
                        "label": "Steps & Inputs",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Pass Assertion",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "regressionAndReleaseGates",
                "number": "3",
                "title": "Non-Functional and Chaos Checks",
                "kind": "requirement-group",
                "idPrefix": "TP",
                "requirementModel": "iso-29148"
            },
            {
                "id": "traceability",
                "number": "4",
                "title": "Requirement to Test Case Traceability",
                "kind": "traceability-matrix"
            }
        ]
    },
    "iec62304-srs": {
        "id": "iec62304-srs",
        "name": "IEC 62304 Medical Device SRS",
        "description": "Medical software lifecycle specification with safety classification (Class A/B/C), SOUP ledger, and PHI controls.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "MSRS",
        "coverSubtitle": "Medical Device Software Requirements (IEC 62304)",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "intendedUseAndClass",
                "number": "1",
                "title": "Intended Clinical Use and Safety Classification",
                "kind": "group",
                "fields": [
                    {
                        "id": "intendedUse",
                        "label": "Clinical Purpose and Patient Population",
                        "kind": "prose"
                    },
                    {
                        "id": "safetyRationale",
                        "label": "IEC 62304 Software Safety Classification Rationale",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "deviceSoftwareRequirements",
                "number": "2",
                "title": "Medical Device Software Requirements",
                "kind": "requirement-group",
                "idPrefix": "MSRS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream URS / Clinical Need",
                        "type": "text"
                    },
                    {
                        "id": "safetyClass",
                        "label": "Safety Class",
                        "type": "enum",
                        "enumValues": [
                            "Class A",
                            "Class B",
                            "Class C"
                        ],
                        "required": true
                    },
                    {
                        "id": "hazardRef",
                        "label": "Linked Hazard ID",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "soupInventory",
                "number": "3",
                "title": "SOUP (Software of Unknown Provenance) Register",
                "kind": "table",
                "columns": [
                    {
                        "id": "soupId",
                        "label": "SOUP ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "component",
                        "label": "Third-Party Software & Version",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "safetyClass",
                        "label": "Class",
                        "type": "enum",
                        "enumValues": [
                            "A",
                            "B",
                            "C"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "anomalyCheck",
                        "label": "Known Anomaly Evaluation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "clinicalInterfaces",
                "number": "4",
                "title": "Alarms, Clinical Workflows and PHI Boundaries",
                "kind": "list"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "Clinical Need to IEC 62304 Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Clinical Architecture Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "fmea-risk": {
        "id": "fmea-risk",
        "name": "Hazard & FMEA Risk Analysis",
        "description": "ISO 14971 / clinical FMEA failure modes, RPN scoring, control mitigations, and residual risk acceptance.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "RISK",
        "coverSubtitle": "Risk Management & FMEA Dossier",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "riskPolicy",
                "number": "1",
                "title": "Risk Acceptability Matrix and Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "scope",
                        "label": "System and Clinical Harm Boundary",
                        "kind": "prose"
                    },
                    {
                        "id": "scoringCriteria",
                        "label": "Severity, Occurrence and Detection Scales",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "fmeaMatrix",
                "number": "2",
                "title": "Failure Mode and Hazard Register",
                "kind": "table",
                "idPrefix": "RISK",
                "columns": [
                    {
                        "id": "hazardId",
                        "label": "Risk ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Target Spec Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "failureMode",
                        "label": "Failure / Hazardous Situation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "severity",
                        "label": "Initial Risk",
                        "type": "enum",
                        "enumValues": [
                            "Critical",
                            "High",
                            "Medium",
                            "Low"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mitigation",
                        "label": "Engineering / Process Mitigation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "residualRisk",
                        "label": "Residual",
                        "type": "enum",
                        "enumValues": [
                            "Acceptable",
                            "ALARP",
                            "Unacceptable"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "residualControls",
                "number": "3",
                "title": "Binding Risk Control Requirements",
                "kind": "requirement-group",
                "idPrefix": "RISK",
                "requirementModel": "iso-29148"
            }
        ]
    },
    "part11-assessment": {
        "id": "part11-assessment",
        "name": "21 CFR Part 11 & HIPAA Controls",
        "description": "Electronic records, audit trails, e-signatures, BAA encryption, and access governance specification.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "P11",
        "coverSubtitle": "Part 11 & HIPAA Compliance Assessment",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "regulatoryScope",
                "number": "1",
                "title": "Electronic Record and PHI Applicability",
                "kind": "prose"
            },
            {
                "id": "controlsLedger",
                "number": "2",
                "title": "Regulatory Clause Control Mapping",
                "kind": "table",
                "idPrefix": "P11",
                "columns": [
                    {
                        "id": "clauseId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "regulation",
                        "label": "Clause / Rule",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "implementation",
                        "label": "Technical / Procedural Enforcement",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "complianceStatus",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Compliant",
                            "Partial",
                            "Gap",
                            "N/A"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "part11Requirements",
                "number": "3",
                "title": "Immutable Audit and Signature Requirements",
                "kind": "requirement-group",
                "idPrefix": "P11",
                "requirementModel": "iso-29148"
            }
        ]
    },
    "soc2-security": {
        "id": "soc2-security",
        "name": "SOC 2 Trust Services Security Spec",
        "description": "AICPA SOC 2 CC6/CC7/A1/C1 security requirements, control owners, evidence trails, and continuous checks.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "SOC",
        "coverSubtitle": "SOC 2 Security & Availability Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "trustScope",
                "number": "1",
                "title": "System Description and Trust Services Boundary",
                "kind": "group",
                "fields": [
                    {
                        "id": "systemDescription",
                        "label": "In-Scope SaaS Infrastructure & Data Flows",
                        "kind": "prose"
                    },
                    {
                        "id": "trustCriteria",
                        "label": "Selected Trust Services Criteria",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "securityControlsMatrix",
                "number": "2",
                "title": "SOC 2 Control Objective Mapping",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "criteria",
                        "label": "AICPA Ref",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "controlStatement",
                        "label": "Control Objective",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "automatedCheck",
                        "label": "Automated Evidence Source",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "cadence",
                        "label": "Cadence",
                        "type": "enum",
                        "enumValues": [
                            "Continuous",
                            "Daily",
                            "Monthly",
                            "Quarterly",
                            "Annual"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "soc2Requirements",
                "number": "3",
                "title": "Engineering Security Requirements",
                "kind": "requirement-group",
                "idPrefix": "SOC",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "trustCategory",
                        "label": "Trust Category",
                        "type": "enum",
                        "enumValues": [
                            "Security",
                            "Availability",
                            "Confidentiality",
                            "Processing Integrity",
                            "Privacy"
                        ],
                        "required": true
                    },
                    {
                        "id": "controlOwner",
                        "label": "Control Owner",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "evidenceSchedule",
                "number": "4",
                "title": "Audit Evidence Collection Schedule",
                "kind": "list"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "SOC 2 Control to Engineering Spec Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "threat-model": {
        "id": "threat-model",
        "name": "STRIDE Threat Model & Defense Spec",
        "description": "Trust boundary asset analysis, STRIDE attack vectors, mitigations linked to security specs, and abuse tests.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "THR",
        "coverSubtitle": "Threat Model & Security Architecture",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "assetAndBoundary",
                "number": "1",
                "title": "Critical Assets and Trust Boundaries",
                "kind": "group",
                "fields": [
                    {
                        "id": "assets",
                        "label": "Crown-Jewel Assets and Data Stores",
                        "kind": "list"
                    },
                    {
                        "id": "trustZones",
                        "label": "Trust Boundaries and Adversary Assumptions",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "strideLedger",
                "number": "2",
                "title": "STRIDE Threat & Mitigation Matrix",
                "kind": "table",
                "idPrefix": "THR",
                "columns": [
                    {
                        "id": "threatId",
                        "label": "Threat ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "stride",
                        "label": "STRIDE",
                        "type": "enum",
                        "enumValues": [
                            "Spoofing",
                            "Tampering",
                            "Repudiation",
                            "Info Disclosure",
                            "DoS",
                            "Elevation"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "attackVector",
                        "label": "Threat Scenario & Entry Point",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "mitigation",
                        "label": "Architectural Defense",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Security Control Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "defensiveRequirements",
                "number": "3",
                "title": "Security Hardening Requirements",
                "kind": "requirement-group",
                "idPrefix": "THR",
                "requirementModel": "iso-29148"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Trust Boundary and Data Flow Diagrams",
                "kind": "diagrams",
                "appendix": true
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
        "category": "URS",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "scenario",
                        "label": "Operational Scenario",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Acceptance Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "criticality",
                        "label": "Criticality",
                        "type": "enum",
                        "enumValues": [
                            "High",
                            "Medium",
                            "Low"
                        ],
                        "widthWeight": 1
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
        "category": "FRS",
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
        "category": "DS",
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "field",
                        "label": "Column / Attribute",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "dataType",
                        "label": "Data Type",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "constraints",
                        "label": "Constraints / Encryption",
                        "type": "text",
                        "widthWeight": 3
                    },
                    {
                        "id": "retentionPolicy",
                        "label": "Retention / Audit",
                        "type": "text",
                        "widthWeight": 2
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
                        "required": true,
                        "widthWeight": 1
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
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mechanism",
                        "label": "Implementation Mechanism",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked FRS ID",
                        "type": "req-ref",
                        "widthWeight": 1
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
    "dsw": {
        "id": "dsw",
        "name": "Design Specification Workbook (DSW)",
        "description": "Comprehensive component, interface, state, schema, and resilience engineering workbook deriving from FRS/URS.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "DSW",
        "coverSubtitle": "Design Specification Workbook",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "workbookControl",
                "number": "1",
                "title": "Workbook Scope and System Boundaries",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Purpose and Baseline Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "architectureDrivers",
                        "label": "Architecture Drivers and Trade-Offs",
                        "kind": "prose"
                    },
                    {
                        "id": "designConstraints",
                        "label": "Platform and Runtime Constraints",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "componentDesign",
                "number": "2",
                "title": "Component and Module Engineering Specifications",
                "kind": "requirement-group",
                "idPrefix": "DSW",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream FRS / URS IDs",
                        "type": "text",
                        "required": true
                    },
                    {
                        "id": "componentOwner",
                        "label": "Module / Service Owner",
                        "type": "text"
                    },
                    {
                        "id": "interfaceContract",
                        "label": "Interface / Boundary",
                        "type": "text"
                    },
                    {
                        "id": "failureMode",
                        "label": "Primary Failure Mode",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "interfaceAndApiMatrix",
                "number": "3",
                "title": "Interface and API Contract Matrix",
                "kind": "table",
                "columns": [
                    {
                        "id": "interfaceId",
                        "label": "Interface ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "producer",
                        "label": "Producer",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "consumer",
                        "label": "Consumer",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "protocol",
                        "label": "Protocol / Contract",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "errorHandling",
                        "label": "Timeout & Error Behavior",
                        "type": "text",
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "dataModelAndState",
                "number": "4",
                "title": "Data Model, State Transitions and Retention",
                "kind": "table",
                "columns": [
                    {
                        "id": "entity",
                        "label": "Entity / Aggregate",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "keyAttributes",
                        "label": "Key Fields & Types",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "stateTransitions",
                        "label": "State Lifecycle",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "retentionOrPiiClass",
                        "label": "Classification / Retention",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "securityAndResilience",
                "number": "5",
                "title": "Security, Auditability and Resilience Controls",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Upstream Req",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "layer",
                        "label": "Layer",
                        "type": "enum",
                        "enumValues": [
                            "AuthN",
                            "AuthZ",
                            "Transport",
                            "Storage",
                            "Audit",
                            "Availability"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mechanism",
                        "label": "Engineering Control",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "recoveryTarget",
                        "label": "RTO / Failover Target",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "traceability",
                "number": "6",
                "title": "FRS to DSW Design Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Design and Sequence Diagrams",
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
        "category": "IQ",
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "expectedVersion",
                        "label": "Expected Version / Spec",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "actualVersion",
                        "label": "Observed Value",
                        "type": "text",
                        "widthWeight": 2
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
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Design Spec Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "action",
                        "label": "Verification Step",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Expected Result",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "evidenceRef",
                        "label": "Evidence Reference",
                        "type": "text",
                        "widthWeight": 2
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "summary",
                        "label": "Summary",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "severity",
                        "label": "Severity",
                        "type": "enum",
                        "enumValues": [
                            "Minor",
                            "Major",
                            "Critical"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "disposition",
                        "label": "Resolution / Disposition",
                        "type": "text",
                        "widthWeight": 2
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
        "category": "OQ",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "preconditions",
                        "label": "Preconditions",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "testSteps",
                        "label": "Test Procedure",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "FRS / Control Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "scenario",
                        "label": "Failure / Attack Vector",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedGuard",
                        "label": "Expected Containment",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
        "category": "PQ",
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
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS Reference",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "workflow",
                        "label": "Production Workflow",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedOutcome",
                        "label": "Expected Business Outcome",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "targetSla",
                        "label": "Target SLA",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "measuredValue",
                        "label": "Observed Result",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "URS / NFR Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "passFail",
                        "label": "Pass / Fail",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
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
        "category": "RTM",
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
    },
    "brd": {
        "id": "brd",
        "name": "Business Requirements Document (BRD)",
        "description": "Executive business case, stakeholder matrix, operational scope, and quantified ROI metrics.",
        "tier": "detailed",
        "category": "URS",
        "idPrefix": "BRD",
        "coverSubtitle": "Business Requirements Document",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "executiveSummary",
                "number": "1",
                "title": "Executive Case and Opportunity",
                "kind": "group",
                "fields": [
                    {
                        "id": "problemStatement",
                        "label": "Business Problem and Drivers",
                        "kind": "prose"
                    },
                    {
                        "id": "proposedScope",
                        "label": "In-Scope and Out-of-Scope Boundaries",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "stakeholders",
                "number": "2",
                "title": "Executive Sponsors and Stakeholders",
                "kind": "stakeholders"
            },
            {
                "id": "businessObjectives",
                "number": "3",
                "title": "Business Objectives and Financial / Operational KPIs",
                "kind": "table",
                "columns": [
                    {
                        "id": "objectiveId",
                        "label": "Objective ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "goal",
                        "label": "Business Objective",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "kpiMetric",
                        "label": "Target KPI",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "owner",
                        "label": "Executive Owner",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "businessRequirements",
                "number": "4",
                "title": "Business Capabilities and Rules",
                "kind": "requirement-group",
                "idPrefix": "BRD",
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
                        "id": "businessUnit",
                        "label": "Department / Stream",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "constraintsAndAssumptions",
                "number": "5",
                "title": "Budget, Legal and Timeline Constraints",
                "kind": "list"
            },
            {
                "id": "glossary",
                "number": "A",
                "title": "Business Glossary",
                "kind": "glossary",
                "appendix": true
            }
        ]
    },
    "hld": {
        "id": "hld",
        "name": "High-Level Architecture Design (HLD)",
        "description": "Distributed system topology, service decomposition, integration protocols, and non-functional budgets.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "HLD",
        "coverSubtitle": "High-Level Architecture Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "systemContext",
                "number": "1",
                "title": "Architecture Context and Guiding Principles",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Architecture Vision",
                        "kind": "prose"
                    },
                    {
                        "id": "deploymentModel",
                        "label": "Cloud Topology and Tenancy Model",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "serviceTopology",
                "number": "2",
                "title": "Service and Subsystem Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "serviceId",
                        "label": "Service",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "responsibility",
                        "label": "Bounded Responsibility",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "dataStore",
                        "label": "State / Storage Engine",
                        "type": "text",
                        "widthWeight": 2
                    },
                    {
                        "id": "scalingModel",
                        "label": "Scaling Pattern",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "architectureRequirements",
                "number": "3",
                "title": "Architectural Requirements and Invariants",
                "kind": "requirement-group",
                "idPrefix": "HLD",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream Req IDs",
                        "type": "text"
                    },
                    {
                        "id": "domain",
                        "label": "Architecture Domain",
                        "type": "enum",
                        "enumValues": [
                            "Compute",
                            "Data",
                            "Security",
                            "Observability",
                            "Network"
                        ]
                    }
                ]
            },
            {
                "id": "integrationMatrix",
                "number": "4",
                "title": "Cross-Service Communication and Event Contracts",
                "kind": "table",
                "columns": [
                    {
                        "id": "flowId",
                        "label": "Flow ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "source",
                        "label": "Source",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "target",
                        "label": "Target",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "transport",
                        "label": "Sync / Async Protocol",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "nfrBudgets",
                "number": "5",
                "title": "Latency, Availability and Cost Budgets",
                "kind": "list"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Architecture Topology Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "lld": {
        "id": "lld",
        "name": "Low-Level Component Design (LLD)",
        "description": "Detailed module classes, state machines, storage indexes, concurrency locks, and error catalogs.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "LLD",
        "coverSubtitle": "Low-Level Design Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "moduleOverview",
                "number": "1",
                "title": "Module Responsibilities and Dependencies",
                "kind": "group",
                "fields": [
                    {
                        "id": "purpose",
                        "label": "Component Scope",
                        "kind": "prose"
                    },
                    {
                        "id": "concurrencyModel",
                        "label": "Concurrency, Locking and Idempotency",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "componentContracts",
                "number": "2",
                "title": "Detailed Implementation Specifications",
                "kind": "requirement-group",
                "idPrefix": "LLD",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream HLD / FRS IDs",
                        "type": "text"
                    },
                    {
                        "id": "modulePath",
                        "label": "Package / Module",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "schemaIndexes",
                "number": "3",
                "title": "Database Tables, Keys and Indexes",
                "kind": "table",
                "columns": [
                    {
                        "id": "table",
                        "label": "Table / Collection",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "columns",
                        "label": "Columns & Nullability",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "indexes",
                        "label": "Indexes / Uniqueness",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "errorCatalog",
                "number": "4",
                "title": "Deterministic Error Code Catalog",
                "kind": "table",
                "columns": [
                    {
                        "id": "code",
                        "label": "Error Code",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "httpStatus",
                        "label": "HTTP Status",
                        "type": "text",
                        "widthWeight": 1
                    },
                    {
                        "id": "condition",
                        "label": "Trigger Condition",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "retryPolicy",
                        "label": "Client Recovery",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Sequence and State Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "adr": {
        "id": "adr",
        "name": "Architecture Decision Records (ADR)",
        "description": "Structured architecture trade-off ledger capturing context, options, consequences, and reversibility.",
        "tier": "light",
        "category": "DS",
        "idPrefix": "ADR",
        "coverSubtitle": "Architecture Decision Ledger",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "decisionContext",
                "number": "1",
                "title": "Architectural Governance Context",
                "kind": "prose"
            },
            {
                "id": "decisionLog",
                "number": "2",
                "title": "Decision Ledger and Trade-Offs",
                "kind": "table",
                "idPrefix": "ADR",
                "columns": [
                    {
                        "id": "adrId",
                        "label": "ADR ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "title",
                        "label": "Decision Title",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Proposed",
                            "Accepted",
                            "Superseded",
                            "Deprecated"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "alternativesConsidered",
                        "label": "Options Evaluated",
                        "type": "text",
                        "widthWeight": 3
                    },
                    {
                        "id": "consequences",
                        "label": "Trade-Offs & Impact",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "bindingStandards",
                "number": "3",
                "title": "Binding Engineering Mandates",
                "kind": "requirement-group",
                "idPrefix": "ADR",
                "requirementModel": "iso-29148"
            },
            {
                "id": "deferredRisks",
                "number": "4",
                "title": "Technical Debt and Revisit Triggers",
                "kind": "issues"
            }
        ]
    },
    "api-contract": {
        "id": "api-contract",
        "name": "API & Integration Contract",
        "description": "Endpoint contracts, auth scopes, idempotency keys, webhook events, and rate-limit SLAs.",
        "tier": "detailed",
        "category": "FRS",
        "idPrefix": "API",
        "coverSubtitle": "API & Integration Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "apiStandards",
                "number": "1",
                "title": "Authentication, Versioning and Transport Rules",
                "kind": "group",
                "fields": [
                    {
                        "id": "authModel",
                        "label": "AuthN / Scopes / Signatures",
                        "kind": "prose"
                    },
                    {
                        "id": "versioningPolicy",
                        "label": "Versioning and Deprecation Policy",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "endpointsMatrix",
                "number": "2",
                "title": "HTTP / RPC Endpoint Inventory",
                "kind": "table",
                "columns": [
                    {
                        "id": "endpointId",
                        "label": "Op ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "methodPath",
                        "label": "Method & Route",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "requestSchema",
                        "label": "Request Contract",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "responseSchema",
                        "label": "Response & Statuses",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "apiRequirements",
                "number": "3",
                "title": "Behavioral Contract Guarantees",
                "kind": "requirement-group",
                "idPrefix": "API",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream Req IDs",
                        "type": "text"
                    },
                    {
                        "id": "idempotent",
                        "label": "Idempotent",
                        "type": "boolean"
                    }
                ]
            },
            {
                "id": "webhookEvents",
                "number": "4",
                "title": "Asynchronous Webhooks and Event Schemas",
                "kind": "table",
                "columns": [
                    {
                        "id": "event",
                        "label": "Event Name",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "payload",
                        "label": "Payload Summary",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "deliveryGuarantee",
                        "label": "Retry & DLQ Policy",
                        "type": "text",
                        "widthWeight": 2
                    }
                ]
            },
            {
                "id": "rateLimitsAndSlas",
                "number": "5",
                "title": "Quotas, Rate Limits and Latency SLOs",
                "kind": "list"
            }
        ]
    },
    "master-test-plan": {
        "id": "master-test-plan",
        "name": "Master QA & System Test Plan",
        "description": "Verification strategy, automated test suites, fault injection scenarios, and release gate criteria.",
        "tier": "light",
        "category": "OQ",
        "idPrefix": "TP",
        "coverSubtitle": "Master Verification & Test Plan",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "testStrategy",
                "number": "1",
                "title": "Verification Strategy and Environments",
                "kind": "group",
                "fields": [
                    {
                        "id": "scope",
                        "label": "Scope and Test Pyramid",
                        "kind": "prose"
                    },
                    {
                        "id": "entryExitCriteria",
                        "label": "Entry and Release Exit Criteria",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "testCases",
                "number": "2",
                "title": "End-to-End Verification Scenarios",
                "kind": "table",
                "idPrefix": "TP",
                "columns": [
                    {
                        "id": "caseId",
                        "label": "Case ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Upstream Req Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "level",
                        "label": "Layer",
                        "type": "enum",
                        "enumValues": [
                            "Unit",
                            "Integration",
                            "E2E",
                            "Load",
                            "Security"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "procedure",
                        "label": "Steps & Inputs",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "expectedResult",
                        "label": "Pass Assertion",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "status",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Pending",
                            "Pass",
                            "Fail"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "regressionAndReleaseGates",
                "number": "3",
                "title": "Non-Functional and Chaos Checks",
                "kind": "requirement-group",
                "idPrefix": "TP",
                "requirementModel": "iso-29148"
            },
            {
                "id": "traceability",
                "number": "4",
                "title": "Requirement to Test Case Traceability",
                "kind": "traceability-matrix"
            }
        ]
    },
    "iec62304-srs": {
        "id": "iec62304-srs",
        "name": "IEC 62304 Medical Device SRS",
        "description": "Medical software lifecycle specification with safety classification (Class A/B/C), SOUP ledger, and PHI controls.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "MSRS",
        "coverSubtitle": "Medical Device Software Requirements (IEC 62304)",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "intendedUseAndClass",
                "number": "1",
                "title": "Intended Clinical Use and Safety Classification",
                "kind": "group",
                "fields": [
                    {
                        "id": "intendedUse",
                        "label": "Clinical Purpose and Patient Population",
                        "kind": "prose"
                    },
                    {
                        "id": "safetyRationale",
                        "label": "IEC 62304 Software Safety Classification Rationale",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "deviceSoftwareRequirements",
                "number": "2",
                "title": "Medical Device Software Requirements",
                "kind": "requirement-group",
                "idPrefix": "MSRS",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "upstreamReqIds",
                        "label": "Upstream URS / Clinical Need",
                        "type": "text"
                    },
                    {
                        "id": "safetyClass",
                        "label": "Safety Class",
                        "type": "enum",
                        "enumValues": [
                            "Class A",
                            "Class B",
                            "Class C"
                        ],
                        "required": true
                    },
                    {
                        "id": "hazardRef",
                        "label": "Linked Hazard ID",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "soupInventory",
                "number": "3",
                "title": "SOUP (Software of Unknown Provenance) Register",
                "kind": "table",
                "columns": [
                    {
                        "id": "soupId",
                        "label": "SOUP ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "component",
                        "label": "Third-Party Software & Version",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "safetyClass",
                        "label": "Class",
                        "type": "enum",
                        "enumValues": [
                            "A",
                            "B",
                            "C"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "anomalyCheck",
                        "label": "Known Anomaly Evaluation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    }
                ]
            },
            {
                "id": "clinicalInterfaces",
                "number": "4",
                "title": "Alarms, Clinical Workflows and PHI Boundaries",
                "kind": "list"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "Clinical Need to IEC 62304 Traceability",
                "kind": "traceability-matrix"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Clinical Architecture Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    },
    "fmea-risk": {
        "id": "fmea-risk",
        "name": "Hazard & FMEA Risk Analysis",
        "description": "ISO 14971 / clinical FMEA failure modes, RPN scoring, control mitigations, and residual risk acceptance.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "RISK",
        "coverSubtitle": "Risk Management & FMEA Dossier",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "riskPolicy",
                "number": "1",
                "title": "Risk Acceptability Matrix and Scope",
                "kind": "group",
                "fields": [
                    {
                        "id": "scope",
                        "label": "System and Clinical Harm Boundary",
                        "kind": "prose"
                    },
                    {
                        "id": "scoringCriteria",
                        "label": "Severity, Occurrence and Detection Scales",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "fmeaMatrix",
                "number": "2",
                "title": "Failure Mode and Hazard Register",
                "kind": "table",
                "idPrefix": "RISK",
                "columns": [
                    {
                        "id": "hazardId",
                        "label": "Risk ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Target Spec Ref",
                        "type": "req-ref",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "failureMode",
                        "label": "Failure / Hazardous Situation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "severity",
                        "label": "Initial Risk",
                        "type": "enum",
                        "enumValues": [
                            "Critical",
                            "High",
                            "Medium",
                            "Low"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "mitigation",
                        "label": "Engineering / Process Mitigation",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "residualRisk",
                        "label": "Residual",
                        "type": "enum",
                        "enumValues": [
                            "Acceptable",
                            "ALARP",
                            "Unacceptable"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "residualControls",
                "number": "3",
                "title": "Binding Risk Control Requirements",
                "kind": "requirement-group",
                "idPrefix": "RISK",
                "requirementModel": "iso-29148"
            }
        ]
    },
    "part11-assessment": {
        "id": "part11-assessment",
        "name": "21 CFR Part 11 & HIPAA Controls",
        "description": "Electronic records, audit trails, e-signatures, BAA encryption, and access governance specification.",
        "tier": "light",
        "category": "CUSTOM",
        "idPrefix": "P11",
        "coverSubtitle": "Part 11 & HIPAA Compliance Assessment",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "regulatoryScope",
                "number": "1",
                "title": "Electronic Record and PHI Applicability",
                "kind": "prose"
            },
            {
                "id": "controlsLedger",
                "number": "2",
                "title": "Regulatory Clause Control Mapping",
                "kind": "table",
                "idPrefix": "P11",
                "columns": [
                    {
                        "id": "clauseId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "regulation",
                        "label": "Clause / Rule",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Linked Req Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    },
                    {
                        "id": "implementation",
                        "label": "Technical / Procedural Enforcement",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "complianceStatus",
                        "label": "Status",
                        "type": "enum",
                        "enumValues": [
                            "Compliant",
                            "Partial",
                            "Gap",
                            "N/A"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "part11Requirements",
                "number": "3",
                "title": "Immutable Audit and Signature Requirements",
                "kind": "requirement-group",
                "idPrefix": "P11",
                "requirementModel": "iso-29148"
            }
        ]
    },
    "soc2-security": {
        "id": "soc2-security",
        "name": "SOC 2 Trust Services Security Spec",
        "description": "AICPA SOC 2 CC6/CC7/A1/C1 security requirements, control owners, evidence trails, and continuous checks.",
        "tier": "detailed",
        "category": "SRS",
        "idPrefix": "SOC",
        "coverSubtitle": "SOC 2 Security & Availability Specification",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "trustScope",
                "number": "1",
                "title": "System Description and Trust Services Boundary",
                "kind": "group",
                "fields": [
                    {
                        "id": "systemDescription",
                        "label": "In-Scope SaaS Infrastructure & Data Flows",
                        "kind": "prose"
                    },
                    {
                        "id": "trustCriteria",
                        "label": "Selected Trust Services Criteria",
                        "kind": "list"
                    }
                ]
            },
            {
                "id": "securityControlsMatrix",
                "number": "2",
                "title": "SOC 2 Control Objective Mapping",
                "kind": "table",
                "columns": [
                    {
                        "id": "controlId",
                        "label": "Control ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "criteria",
                        "label": "AICPA Ref",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "controlStatement",
                        "label": "Control Objective",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "automatedCheck",
                        "label": "Automated Evidence Source",
                        "type": "text",
                        "required": true,
                        "widthWeight": 2
                    },
                    {
                        "id": "cadence",
                        "label": "Cadence",
                        "type": "enum",
                        "enumValues": [
                            "Continuous",
                            "Daily",
                            "Monthly",
                            "Quarterly",
                            "Annual"
                        ],
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "soc2Requirements",
                "number": "3",
                "title": "Engineering Security Requirements",
                "kind": "requirement-group",
                "idPrefix": "SOC",
                "requirementModel": "iso-29148",
                "customAttributes": [
                    {
                        "id": "trustCategory",
                        "label": "Trust Category",
                        "type": "enum",
                        "enumValues": [
                            "Security",
                            "Availability",
                            "Confidentiality",
                            "Processing Integrity",
                            "Privacy"
                        ],
                        "required": true
                    },
                    {
                        "id": "controlOwner",
                        "label": "Control Owner",
                        "type": "text"
                    }
                ]
            },
            {
                "id": "evidenceSchedule",
                "number": "4",
                "title": "Audit Evidence Collection Schedule",
                "kind": "list"
            },
            {
                "id": "traceability",
                "number": "5",
                "title": "SOC 2 Control to Engineering Spec Matrix",
                "kind": "traceability-matrix"
            }
        ]
    },
    "threat-model": {
        "id": "threat-model",
        "name": "STRIDE Threat Model & Defense Spec",
        "description": "Trust boundary asset analysis, STRIDE attack vectors, mitigations linked to security specs, and abuse tests.",
        "tier": "detailed",
        "category": "DS",
        "idPrefix": "THR",
        "coverSubtitle": "Threat Model & Security Architecture",
        "requirementModel": "iso-29148",
        "sections": [
            {
                "id": "assetAndBoundary",
                "number": "1",
                "title": "Critical Assets and Trust Boundaries",
                "kind": "group",
                "fields": [
                    {
                        "id": "assets",
                        "label": "Crown-Jewel Assets and Data Stores",
                        "kind": "list"
                    },
                    {
                        "id": "trustZones",
                        "label": "Trust Boundaries and Adversary Assumptions",
                        "kind": "prose"
                    }
                ]
            },
            {
                "id": "strideLedger",
                "number": "2",
                "title": "STRIDE Threat & Mitigation Matrix",
                "kind": "table",
                "idPrefix": "THR",
                "columns": [
                    {
                        "id": "threatId",
                        "label": "Threat ID",
                        "type": "text",
                        "required": true,
                        "widthWeight": 1
                    },
                    {
                        "id": "stride",
                        "label": "STRIDE",
                        "type": "enum",
                        "enumValues": [
                            "Spoofing",
                            "Tampering",
                            "Repudiation",
                            "Info Disclosure",
                            "DoS",
                            "Elevation"
                        ],
                        "widthWeight": 1
                    },
                    {
                        "id": "attackVector",
                        "label": "Threat Scenario & Entry Point",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "mitigation",
                        "label": "Architectural Defense",
                        "type": "text",
                        "required": true,
                        "widthWeight": 3
                    },
                    {
                        "id": "upstreamReqId",
                        "label": "Security Control Ref",
                        "type": "req-ref",
                        "widthWeight": 1
                    }
                ]
            },
            {
                "id": "defensiveRequirements",
                "number": "3",
                "title": "Security Hardening Requirements",
                "kind": "requirement-group",
                "idPrefix": "THR",
                "requirementModel": "iso-29148"
            },
            {
                "id": "appendices",
                "number": "A",
                "title": "Trust Boundary and Data Flow Diagrams",
                "kind": "diagrams",
                "appendix": true
            }
        ]
    }
});
