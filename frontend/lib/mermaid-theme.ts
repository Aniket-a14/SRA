export interface MermaidCatalogEntry {
    type: string
    label: string
    category: "Flow" | "Architecture" | "Behavioral" | "Data" | "Planning"
    description: string
    template: string
}

export const MERMAID_DIAGRAM_CATALOG: readonly MermaidCatalogEntry[] = [
    {
        type: "flowchart",
        label: "Flowchart",
        category: "Flow",
        description: "Decision logic, workflows, and branched processing",
        template: `flowchart LR\n    Start(["Start"]) --> Check{"Valid Input?"}\n    Check -->|"Yes"| Process["Execute Workflow"]\n    Check -->|"No"| Reject["Return Error"]\n    Process --> Done(["Complete"])`,
    },
    {
        type: "sequenceDiagram",
        label: "Sequence Diagram",
        category: "Behavioral",
        description: "Time-ordered messages across actors and services",
        template: `sequenceDiagram\n    actor U as User\n    participant API as API Gateway\n    participant DB as Database\n    U->>API: Submit Request\n    API->>DB: Persist Record\n    DB-->>API: Ack\n    API-->>U: 200 OK`,
    },
    {
        type: "erDiagram",
        label: "ER Diagram",
        category: "Data",
        description: "Entities, keys, and database cardinality",
        template: `erDiagram\n    USER ||--o{ PROJECT : "owns"\n    PROJECT ||--o{ REQUIREMENT : "contains"\n    USER {\n        string id PK\n        string email UK\n    }\n    PROJECT {\n        string id PK\n        string owner_id FK\n        string title\n    }`,
    },
    {
        type: "stateDiagram-v2",
        label: "State Machine",
        category: "Behavioral",
        description: "Entity lifecycles and guarded status transitions",
        template: `stateDiagram-v2\n    [*] --> Draft\n    Draft --> InReview: Submit\n    InReview --> Approved: Pass QA\n    InReview --> Draft: Request Changes\n    Approved --> [*]`,
    },
    {
        type: "classDiagram",
        label: "Class Diagram",
        category: "Data",
        description: "Domain objects, interfaces, attributes, and inheritance",
        template: `classDiagram\n    class Document {\n        +String id\n        +String title\n        +validate() Boolean\n    }\n    class Requirement {\n        +String code\n        +String statement\n    }\n    Document "1" *-- "*" Requirement : defines`,
    },
    {
        type: "C4Context",
        label: "C4 Context",
        category: "Architecture",
        description: "Top-level system scope, personas, and external systems",
        template: `C4Context\n    title System Context Diagram\n    Person(user, "End User", "Primary operator")\n    System(app, "Core Platform", "Processes domain workflows")\n    System_Ext(ext, "External API", "Third-party integration")\n    Rel(user, app, "Uses")\n    Rel(app, ext, "Syncs via HTTPS")`,
    },
    {
        type: "C4Container",
        label: "C4 Container",
        category: "Architecture",
        description: "Applications, APIs, queues, and data stores inside a system",
        template: `C4Container\n    title Container Architecture\n    Person(user, "User", "Browser client")\n    System_Boundary(sys, "Platform") {\n        Container(web, "Web App", "Next.js", "Interactive UI")\n        Container(api, "Backend API", "Node.js", "Business logic")\n        ContainerDb(db, "Database", "PostgreSQL", "Persistent state")\n    }\n    Rel(user, web, "Visits")\n    Rel(web, api, "Calls REST/JSON")\n    Rel(api, db, "Reads/Writes")`,
    },
    {
        type: "C4Component",
        label: "C4 Component",
        category: "Architecture",
        description: "Internal modules inside a single service or runtime",
        template: `C4Component\n    title Service Components\n    Container_Boundary(api, "Backend Service") {\n        Component(ctrl, "Controller", "REST", "Validates requests")\n        Component(svc, "Domain Service", "Core", "Orchestrates workflow")\n        Component(repo, "Repository", "Data", "Persists records")\n    }\n    Rel(ctrl, svc, "Delegates")\n    Rel(svc, repo, "Queries")`,
    },
    {
        type: "C4Dynamic",
        label: "C4 Dynamic",
        category: "Architecture",
        description: "Numbered runtime interactions across C4 elements",
        template: `C4Dynamic\n    title Request Execution Flow\n    Person(u, "User")\n    Container(web, "Web UI", "React")\n    Container(api, "API", "Node.js")\n    Rel(u, web, "Clicks Submit")\n    Rel(web, api, "POST /analyze")`,
    },
    {
        type: "C4Deployment",
        label: "C4 Deployment",
        category: "Architecture",
        description: "Infrastructure nodes, cloud regions, and deployed runtime units",
        template: `C4Deployment\n    title Cloud Deployment\n    Deployment_Node(edge, "Edge Network", "CDN") {\n        Container(web, "Frontend", "Next.js")\n    }\n    Deployment_Node(core, "App Cloud", "Managed") {\n        Container(api, "Backend API", "Express")\n    }\n    Rel(web, api, "TLS 1.3")`,
    },
    {
        type: "architecture-beta",
        label: "Architecture Diagram",
        category: "Architecture",
        description: "Cloud service groups, storage, and edge connectivity",
        template: `architecture-beta\n    group cloud(cloud)[Platform]\n    service api(server)[API Gateway] in cloud\n    service db(database)[Primary DB] in cloud\n    api:R -- L:db`,
    },
    {
        type: "block-beta",
        label: "Block Diagram",
        category: "Architecture",
        description: "Grid-aligned subsystem blocks and signal flow",
        template: `block-beta\n    columns 3\n    Input["Input Parser"] Engine["Validation Engine"] Output["Exporter"]\n    Input --> Engine\n    Engine --> Output`,
    },
    {
        type: "journey",
        label: "User Journey",
        category: "Behavioral",
        description: "End-to-end actor touchpoints and satisfaction scores",
        template: `journey\n    title Core User Journey\n    section Onboarding\n        Create Account: 5: User\n        Configure Provider: 4: User\n    section Verification\n        Inspect Output: 5: User`,
    },
    {
        type: "gantt",
        label: "Gantt Schedule",
        category: "Planning",
        description: "Delivery milestones, sprints, and task dependencies",
        template: `gantt\n    title Delivery Roadmap\n    dateFormat YYYY-MM-DD\n    section Phase 1\n        Core Schema :a1, 2026-01-05, 10d\n        API Endpoints :a2, after a1, 10d`,
    },
    {
        type: "timeline",
        label: "Timeline",
        category: "Planning",
        description: "Chronological release waves and historical milestones",
        template: `timeline\n    title Release Milestones\n    Q1 : Foundation & Auth\n    Q2 : Collaborative Studio\n    Q3 : Enterprise Compliance`,
    },
    {
        type: "mindmap",
        label: "Mindmap",
        category: "Planning",
        description: "Hierarchical capability breakdown and feature map",
        template: `mindmap\n  root((System Capabilities))\n    Security\n      SSO\n      Audit Logs\n    Core Engine\n      Validation\n      Export`,
    },
    {
        type: "quadrantChart",
        label: "Quadrant Chart",
        category: "Planning",
        description: "Two-axis prioritization across value, effort, or risk",
        template: `quadrantChart\n    title Feature Prioritization\n    x-axis Low Effort --> High Effort\n    y-axis Low Impact --> High Impact\n    quadrant-1 Strategic Bets\n    quadrant-2 Quick Wins\n    SSO Login: [0.3, 0.85]\n    Custom Export: [0.7, 0.8]`,
    },
    {
        type: "requirementDiagram",
        label: "Requirement Diagram",
        category: "Flow",
        description: "Formal requirements, risks, verification methods, and links",
        template: `requirementDiagram\n    requirement auth_req {\n        id: "REQ-01"\n        text: Enforce SSO login\n        risk: high\n        verifymethod: test\n    }\n    element auth_service {\n        type: Service\n    }\n    auth_service - satisfies -> auth_req`,
    },
    {
        type: "gitGraph",
        label: "Git Branching",
        category: "Planning",
        description: "Branching workflow, release cuts, and merge strategy",
        template: `gitGraph\n    commit id: "init"\n    branch develop\n    checkout develop\n    commit id: "feat-core"\n    checkout main\n    merge develop tag: "v1.0"`,
    },
    {
        type: "pie",
        label: "Pie Chart",
        category: "Data",
        description: "Proportional distribution of requirements, workloads, or risk",
        template: `pie showData\n    title Requirement Breakdown\n    "Functional" : 55\n    "Security & Compliance" : 25\n    "Performance & Reliability" : 20`,
    },
]

const LABEL_MAP = new Map(MERMAID_DIAGRAM_CATALOG.map((entry) => [entry.type.toLowerCase(), entry.label]))

export function detectMermaidType(code: string): string {
    const first = String(code || "")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("%%")) || ""

    if (/^(?:flowchart|graph)\b/i.test(first)) return "flowchart"
    if (/^sequenceDiagram\b/i.test(first)) return "sequenceDiagram"
    if (/^erDiagram\b/i.test(first)) return "erDiagram"
    if (/^stateDiagram(?:-v2)?\b/i.test(first)) return "stateDiagram-v2"
    if (/^classDiagram(?:-v2)?\b/i.test(first)) return "classDiagram"
    if (/^C4Context\b/i.test(first)) return "C4Context"
    if (/^C4Container\b/i.test(first)) return "C4Container"
    if (/^C4Component\b/i.test(first)) return "C4Component"
    if (/^C4Dynamic\b/i.test(first)) return "C4Dynamic"
    if (/^C4Deployment\b/i.test(first)) return "C4Deployment"
    if (/^architecture-beta\b/i.test(first)) return "architecture-beta"
    if (/^block-beta\b/i.test(first)) return "block-beta"
    if (/^requirementDiagram\b/i.test(first)) return "requirementDiagram"
    if (/^quadrantChart\b/i.test(first)) return "quadrantChart"
    if (/^gitGraph\b/i.test(first)) return "gitGraph"
    if (/^journey\b/i.test(first)) return "journey"
    if (/^gantt\b/i.test(first)) return "gantt"
    if (/^mindmap\b/i.test(first)) return "mindmap"
    if (/^timeline\b/i.test(first)) return "timeline"
    if (/^pie\b/i.test(first)) return "pie"
    return "flowchart"
}

export function formatDiagramTypeLabel(type?: string | null): string {
    if (!type) return "Diagram"
    return LABEL_MAP.get(type.toLowerCase()) || type
}

export function getDiagramStarterTemplate(type: string): string {
    return (
        MERMAID_DIAGRAM_CATALOG.find((entry) => entry.type.toLowerCase() === type.toLowerCase())?.template ||
        MERMAID_DIAGRAM_CATALOG[0].template
    )
}

/**
 * Editorial Mermaid 12.x theme matched to SRA's warm stone/charcoal palette (`globals.css`),
 * keeping on-screen diagrams calm and readable while ensuring print-crisp SVG/PNG exports.
 */
export function getMermaidThemeConfig({
    dark = false,
    isExport = false,
}: {
    dark?: boolean
    isExport?: boolean
} = {}): Record<string, unknown> {
    const themeVariables = isExport
        ? {
              background: "#ffffff",
              fontFamily: "Instrument Sans, system-ui, sans-serif",
              fontSize: "14px",
              primaryColor: "#faf9f5",
              primaryTextColor: "#141311",
              primaryBorderColor: "#1f1e1b",
              secondaryColor: "#f3f1ec",
              secondaryTextColor: "#141311",
              secondaryBorderColor: "#4a4740",
              tertiaryColor: "#f7f5f0",
              tertiaryTextColor: "#141311",
              tertiaryBorderColor: "#6a655d",
              mainBkg: "#faf9f5",
              nodeBkg: "#faf9f5",
              nodeBorder: "#1f1e1b",
              lineColor: "#2a2723",
              textColor: "#141311",
              edgeLabelBackground: "#ffffff",
              clusterBkg: "#faf9f5",
              clusterBorder: "#c8c2b4",
              actorBkg: "#faf9f5",
              actorBorder: "#1f1e1b",
              actorTextColor: "#141311",
              signalColor: "#1f1e1b",
              signalTextColor: "#141311",
              attributeBackgroundColorOdd: "#ffffff",
              attributeBackgroundColorEven: "#faf9f5",
              gridColor: "#dcd7cc",
          }
        : dark
          ? {
                background: "transparent",
                fontFamily: "Instrument Sans, ui-sans-serif, system-ui, sans-serif",
                fontSize: "14px",
                primaryColor: "#262420",
                primaryTextColor: "#f2f0ec",
                primaryBorderColor: "#a8a298",
                secondaryColor: "#1e2936",
                secondaryTextColor: "#f2f0ec",
                secondaryBorderColor: "#6e8fb5",
                tertiaryColor: "#1d2c24",
                tertiaryTextColor: "#f2f0ec",
                tertiaryBorderColor: "#5e9176",
                mainBkg: "#262420",
                nodeBkg: "#262420",
                nodeBorder: "#a8a298",
                lineColor: "#b8b3a8",
                textColor: "#f2f0ec",
                edgeLabelBackground: "#1d1c19",
                clusterBkg: "#1a1916",
                clusterBorder: "#3a3832",
                actorBkg: "#262420",
                actorBorder: "#a8a298",
                actorTextColor: "#f2f0ec",
                signalColor: "#d8d4cb",
                signalTextColor: "#f2f0ec",
                attributeBackgroundColorOdd: "#22201d",
                attributeBackgroundColorEven: "#1c1b18",
                gridColor: "#33312b",
            }
          : {
                background: "transparent",
                fontFamily: "Instrument Sans, ui-sans-serif, system-ui, sans-serif",
                fontSize: "14px",
                primaryColor: "#f3f1ec",
                primaryTextColor: "#1f1e1b",
                primaryBorderColor: "#1f1e1b",
                secondaryColor: "#edf2f7",
                secondaryTextColor: "#1f1e1b",
                secondaryBorderColor: "#26466d",
                tertiaryColor: "#eff5f1",
                tertiaryTextColor: "#1f1e1b",
                tertiaryBorderColor: "#2f5e48",
                mainBkg: "#f3f1ec",
                nodeBkg: "#f3f1ec",
                nodeBorder: "#1f1e1b",
                lineColor: "#4a4740",
                textColor: "#1f1e1b",
                edgeLabelBackground: "#fbfaf7",
                clusterBkg: "#faf9f5",
                clusterBorder: "#d6d2c8",
                actorBkg: "#f3f1ec",
                actorBorder: "#1f1e1b",
                actorTextColor: "#1f1e1b",
                signalColor: "#1f1e1b",
                signalTextColor: "#1f1e1b",
                attributeBackgroundColorOdd: "#ffffff",
                attributeBackgroundColorEven: "#faf9f5",
                gridColor: "#e5e2da",
            }

    const htmlLabels = !isExport

    return {
        theme: "base",
        themeVariables,
        fontFamily: themeVariables.fontFamily,
        flowchart: { useMaxWidth: true, htmlLabels, curve: "basis", padding: 14, nodeSpacing: 36, rankSpacing: 44 },
        sequence: { useMaxWidth: true, mirrorActors: false, messageMargin: 32, actorMargin: 44 },
        er: { useMaxWidth: true },
        state: { useMaxWidth: true },
        class: { useMaxWidth: true, htmlLabels },
        journey: { useMaxWidth: true },
        gantt: { useMaxWidth: true, barHeight: 22, fontSize: 12 },
        mindmap: { useMaxWidth: true },
        timeline: { useMaxWidth: true },
        quadrantChart: { useMaxWidth: true },
        requirement: { useMaxWidth: true },
        c4: { useMaxWidth: true, diagramMarginX: 28, diagramMarginY: 16 },
        gitGraph: { useMaxWidth: true },
        pie: { useMaxWidth: true },
        architecture: { useMaxWidth: true },
        block: { useMaxWidth: true },
    }
}
