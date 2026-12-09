// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
export const agilePrd = {
    "id": "agile-prd",
    "name": "Agile PRD",
    "description": "Product Requirements Document with outcome metrics, personas, user stories, and release slices.",
    "tier": "light",
    "category": "PRD",
    "coverSubtitle": "Product Requirements Document",
    "requirementModel": "story",
    "chunks": [
        [
            "overview",
            "objectives",
            "successMetrics",
            "personas",
            "userStories",
            "releaseSlices",
            "nonFunctionalRequirements",
            "openQuestions",
            "glossary"
        ]
    ],
    "sections": [
        {
            "id": "overview",
            "number": "1",
            "title": "Overview",
            "kind": "group",
            "guideline": "Product vision and the problem it solves.",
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
            "kind": "list",
            "guideline": "Measurable product goals and success outcomes."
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
            ],
            "guideline": "Quantified outcome targets for release sign-off."
        },
        {
            "id": "personas",
            "number": "4",
            "title": "Personas",
            "kind": "personas",
            "guideline": "Target user personas with their goals."
        },
        {
            "id": "userStories",
            "number": "5",
            "title": "User Stories",
            "kind": "user-stories",
            "guideline": "As a <role>, I want <action>, so that <benefit> — each with acceptance criteria (Given/When/Then)."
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
            "kind": "list",
            "guideline": "Performance, security, scalability, and quality expectations, stated plainly."
        },
        {
            "id": "openQuestions",
            "number": "8",
            "title": "Open Questions",
            "kind": "list",
            "guideline": "Unresolved product questions and assumptions to validate."
        },
        {
            "id": "glossary",
            "number": "9",
            "title": "Glossary",
            "kind": "glossary",
            "guideline": "Key terms and definitions."
        }
    ]
};
