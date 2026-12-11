# System Architecture: SRA Platform

## 📑 Executive Overview

The **SRA (Smart Requirements Analyzer)** is engineered as a high-fidelity, decoupled multi-layer analysis pipeline. Unlike traditional one-shot AI applications, SRA treats requirements engineering as a structured manufacturing process, where raw intent is iteratively refined, validated, and formalized into a requirements specification in one of four standards (IEEE 830-1998, ISO/IEC/IEEE 29148:2018, Volere, Agile PRD), then traced back to the code that implements it.

---

## 🏗️ Architectural Blueprint

The system follows a modern **Manager-Worker** pattern, utilizing serverless orchestration for high scalability and resilience.

```mermaid
graph TD
    subgraph "Application Layer (Frontend)"
        UI["Next.js 16 UI"] -->|REST / JWT| Gateway["API Gateway"]
        UI -->|Lazy Load| DynamicTabs["Dynamic Tab Engine"]
        DynamicTabs -->|Render| ReactFlow["@xyflow/react Engine"]
    end

    subgraph "Orchestration Layer (Backend)"
        Gateway -->|Verify Session| Auth["Auth Service (JWT/OAuth)"]
        Gateway -->|Transaction| Prisma["Prisma ORM Layer"]
        Prisma --> DB[(Supabase <br/> PostgreSQL + pgvector)]
        Gateway -->|Dispatch Job| QStash["Upstash QStash Queue"]
    end

    subgraph "Analysis Engine (Async Pipelines)"
        QStash -->|Event Trigger| Worker["Serverless Worker"]
        Worker --> P1["L1: Intake Mapping"]
        P1 -->|BaseAgent Reliability| P2["L2: Multi-Agent Analysis"]
        P2 --> P3["L3: Objective Review"]
        P3 --> P4["L4: Refinement Hub"]
        P4 --> P5["L5: Knowledge Indexer"]
    end

    subgraph "AI Core: MAS Orchestration"
        P2 --> PO["Product Owner Agent"]
        P2 --> Arch["Architect Agent"]
        P2 --> Dev["Developer Agent (IEEE)"]
        P3 --> Critic["Critic Agent (6Cs Audit)"]
        P3 --> Eval["RAG Eval (Faithfulness)"]

        subgraph "Reliability Layer"
            PO & Arch & Dev & Critic & Eval -.->|Timeout / Retry| Adapter{{Provider Adapter Registry}}
            Adapter --> BYOK[Gemini / OpenAI / Claude / Grok<br/>always the user's own key]
            Adapter -.-> Embed[Platform embeddings<br/>Cloudflare, indexing only]
        end
    end

    subgraph "Local Execution Layer (CLI Toolkit)"
        CLI["SRA CLI (sra-srs-cli)"] -->|Sync / Analyze / Reverse| Gateway
        CLI -->|Verify| Code[(Local Source Code)]
        Code -->|Codebase digest + verification| CLI
        CLI -->|Push traceability| Gateway
    end
```

---

## 🚀 The 5-Layer Analysis Pipeline

The core innovation of SRA is its rigid, automated pipeline that ensures requirement integrity.

### Layer 1: Strategic Intake Mapping
*   **Purpose**: Translates unstructured stakeholder vision into a standardized JSON intake model.
*   **Logic**: Uses semantic mapping to categorize input into the draft sections of the chosen format (Scope, Perspective, etc.).

### Layer 2: Multi-Agent Analysis (MAS)
*   **Purpose**: Parallelize technical and business reasoning.
*   **Implementation**: A Multi-Agent System using the **v2.1.0 Gold Standard** prompt registry.
    *   **PO Agent**: Business value and scope refinement.
    *   **Architect Agent**: Technical stack and schema design with RAG context.
    *   **Developer Agent**: Document synthesis against the chosen format descriptor. IEEE 830 keeps a dedicated sectional path; the other formats are generated from their descriptor.

### Layer 3: Objective Review & Benchmarking
*   **Purpose**: Automated quality assurance.
*   **Action**:
    *   **6Cs Audit**: Scores SRS against Clarity, Completeness, Conciseness, Consistency, Correctness, and Context.
    *   **RAG Evaluation**: LLM-as-a-judge scoring of **Faithfulness** (context grounding) and **Relevancy**.

### Layer 4: Interactive Refinement Hub
*   **Purpose**: Enables "Human-in-the-loop" iterations.
*   **Features**: Intelligent patching, version branching, and "Self-Healing" diagram repair for syntax errors.

### Layer 5: Semantic Knowledge Persistence
*   **Purpose**: Enterprise-scale requirement reuse.
*   **persistence**: Shreds finalized requirements into semantic fragments and indexes them via `pgvector`.
*   **Result**: Sub-second context retrieval for project-level consistency.

---

## 🛠️ The Traceability Loop (Local Execution)

The **Local Execution Layer** bridges cloud-based requirements and local engineering effort, in both directions.

### SRA CLI Toolkit
The CLI acts as the "Compliance Officer" in the developer's workspace:
1. **Format-Aware Sync**: Reads the platform's format registry (`GET /api/formats/:id`) and extracts requirement groups using *that* format's section definitions, recording where each came from. Assuming IEEE's layout would corrupt every other format on the way back.
2. **Implementation Verification**: `sra check` confirms linked files resolve; `--deep` re-checks that they still carry the requirement's own identifiers, catching links that rotted as the code moved. Neither is a correctness proof, and the CLI says so.
3. **Traceability Synchronization**: `sra push` patches verification onto feature-shaped sections where the format has them, and always writes `metadata.cliTraceability` — a format-independent record the web workspace renders for every format.
4. **Reverse Engineering**: `sra reverse` inverts the pipeline. It reduces the repository to a bounded structural digest (interfaces, entities, module layout, dependencies) and submits it as analysis input, then proposes source links for the requirements that come back. Generation stays server-side because BYOK puts the user's provider key there.
5. **Live Progress**: `sra analyze` and `sra status --watch` consume the same SSE channel as the web workspace, degrading to polling when Redis-backed progress is unavailable.

```mermaid
graph LR
    Code[(Local Source)] -->|reverse: digest| Platform[SRA Platform]
    Platform -->|sync: format-aware extract| Spec[sra.spec.json]
    Spec -->|check: trace to files| Code
    Spec -->|push: cliTraceability| Platform
    Platform -->|render for every format| UI[Web Workspace]
```

---

## 💾 Data Modeling & Persistence

SRA implements a **Recursive Versioning Tree**, ensuring that every change is non-destructive and auditable.

### Entity Relationships (Prisma)
- **Project**: The top-level administrative unit (Owner, Settings, Metadata).
- **Analysis**: A single point in time for a project's requirements.
- **Hierarchical Logic**: Analyses are linked via `rootId` (original version) and `parentId` (direct predecessor), forming a visual project timeline.

---

## 🛡️ Security & Operational Integrity

### Authentication Architecture
- **Two Credential Types**: signed JWTs for browser sessions, and long-lived `sra_live_` API keys for the CLI and CI. Both arrive as `Authorization: Bearer` and are told apart by prefix; API keys are stored only as a SHA-256 hash and returned in plaintext exactly once.
- **Provider Abstraction**: Unified support for Google Workspace and GitHub Enterprise OAuth.
- **RLS (Row Level Security)**: Supabase-level security ensuring that even at the database layer, users can only access their authorized project fragments.

### Resilience & Observability Patterns
- **API Response Envelopes**: Most endpoints use `{ success, data, message }` via `utils/response.js`, but this is **not universal** — several endpoints (auth token issuance, API key creation) return bare objects, and clients handle both (`response?.data || response`). The heterogeneity is a frozen contract: normalizing it would silently break every existing client and the published CLI. Treat it as fixed, not as debt.
- **Deep Health Probes**: Real-time monitoring via `/api/health` checking Prisma connectivity and embedding-key configuration. It deliberately does *not* claim generation readiness — that depends on a per-user BYOK key the endpoint cannot check.
- **Graceful Shutdown**: The server implements clean process exit logic, allowing in-flight requests to complete before releasing resources.
- **Exponential Backoff**: Used in QStash for AI service failures.
- **JWT Auth**: Secure, stateless authentication using JSON Web Tokens.
- **Unified API Bridge**: All client-side API interactions are consolidated through the `useAuthFetch` hook, which automatically manages bearer tokens for all requests.
- **Error Boundaries**: Granular React boundaries to isolate Mermaid rendering or Flowchart failures from the main UI.
- **Hydration-Safe Client Resiliency**: To eliminate Next.js SSR hydration mismatches, client-side state hooks (such as the authentication token and cached user profiles) are deferred from inspecting `localStorage` during initial hydration. State is lazily initialized inside a client-side `useEffect` block. Theme state is securely bound via a customized local `ThemeProvider` managing smooth view-transitions.
- **Direct Database Backups**: Bypasses transaction poolers (such as PgBouncer on port `6543`) to connect directly to the database via `DIRECT_URL` (port `5432` or custom unpooled port), preventing timeout, connection drops, and lock contention during large exports/restores.

### 🛡️ Quality Gating & Codebase Maintenance
To maintain code consistency and enforce quality standards automatically across the monorepo, SRA implements a dual-layer validation framework:
1. **Local Git Quality Gate**: Enforced locally via `pre-commit` hooks. It runs trailing-whitespace trimming, end-of-file newline fixes, YAML verification, large file prevention, and local monorepo ESLint runs (`pnpm lint:all`) prior to committing.
2. **Remote CI Quality Gate**: GitHub Actions workflow (`pre-commit.yml`) automatically clones, installs dependencies, and runs the same pre-commit validation suite on every Push and Pull Request targeting `main` or `master`.
3. **Automated PR Path-Based Labeler**: A high-efficiency classification workflow (`pr-labeler.yml` + `.github/labeler.yml`) parses changed file scopes on incoming Pull Requests and dynamically tags them (e.g., `backend`, `frontend`, `cli`, `ci`, `docs`) to ensure smooth visual organization and review delegation.

---

## 🔧 AI Orchestration Strategy

The system utilizes a **Prompt Factory** pattern to maintain consistent AI outputs across multiple versions.

1.  **Unified Prompt Factory**: Uses a versioned registry (`utils/versions`) to ensure consistent persona behavior and IEEE output.
2.  **Strict JSON Schemas**: AI outputs are validated against **Zod** schemas before being committed.
3.  **Benchmark Loops**: Each analysis calculates an `industryScore` based on the 6Cs audit, enabling data-driven refinement.
4.  **AI Reliability Layer**: Implemented central timeout (360s) and retry policies in `BaseAgent` to handle network jitter and AI service rate-limits gracefully.
5.  **Sectional Prompt & Persona Parallelization**: Multi-agent document generation steps dynamically load role personas concurrently. The system utilizes `Promise.all` to fetch standard developer instructions and layout rules in parallel, bypassing linear database queries and cutting I/O latency.
6.  **Unified AI Persona Governance (`llmGenerationConfig.js`)**: Personnel generation models are governanced via a central configuration matrix. Scoring and evaluation parameters are highly deterministic (`0.2` temperature, `smallJson` tokens), technical blueprinting is repeatable (`0.4` temperature), and product discovery operates at safe flexibility (`0.7` temperature).
7.  **Conversational Chat Agent & Prompt Compaction Engine (`ChatAgent.js` / `promptCompaction.js`)**:
    - **Dedicated Conversational Persona**: Conversational refinement queries and targeted patches are handled via `ChatAgent`, inheriting robust retry and dynamic JSON repair from `BaseAgent`.
    - **Prompt Compaction**: Bypasses the overhead of passing full 50KB+ requirement files to the LLM during chat turns. It generates highly specialized, sub-10K token snapshots (`createChatSnapshot()` for conversational Q&A, `createReviewSnapshot()` for evaluator metrics) utilizing fast character-based token counters to ensure light, cost-effective context payloads.
8.  **Multi-Provider Adapter Registry (`services/providers/`)**: `BaseAgent` and `ChatAgent` no longer talk to Gemini directly — every call is routed through a shared adapter interface (`generateContent`, `generateContentStream`, `countTokens`, `classifyError`) implemented per provider:
    - `GeminiAdapter`, `OpenAIAdapter`, `ClaudeAdapter`, `GrokAdapter` — all **bring-your-own-key (BYOK)**. Each requires a user-supplied key for generation, and there is no silent fallback to the platform key for any of them, Gemini included.
    - The platform funds exactly one thing: **embeddings** (indexing for search and reuse), run on Cloudflare Workers AI (`bge-base-en-v1.5`, 768 dimensions) through the tiered router in `services/knowledge/embeddings/router.js`. The platform holds no Gemini or OpenAI key. Generation never uses a platform key. An account on Pro or Team can index with its own Gemini or OpenAI key instead, and an organization can choose its own server or key; vectors are only ever compared with vectors from the same model (`KnowledgeChunk.embeddingModel`), because mixing models inside one comparison corrupts similarity scores silently.
    - `providerKeyService.js` resolves `(userId, provider)` to a decrypted key at the top of `performAnalysis`, using the existing AES-256-GCM field-level encryption (`dataEncryption.js`) — keys are stored in the `UserProviderKey` model and never returned in plaintext by the API, only as a masked preview.
    - Users add/remove keys per provider under **Settings → AI Providers**, and pick provider + model on a per-analysis basis from the New Analysis screen; a key is required for every provider including Gemini, since generation has no platform-funded fallback.

### 🧪 Unit Testing Architecture & Dynamic ESM Mocking
SRA establishes a rigorous, ESM-compliant testing suite powered by **Jest** (`cross-env NODE_OPTIONS=--experimental-vm-modules jest`). Testing in a native ES Module environment introduces read-only binding constraints, which SRA resolves using advanced asynchronous dynamic mock orchestration:
- **Dynamic ESM Mock Module Isolation**: Since ESM imports are loaded statically at the module start, SRA leverages Jest's `unstable_mockModule` at the absolute top of the test file to mock third-party and native Node APIs (e.g. `child_process`, `fs/promises`).
- **Default Export Structure Compliance**: To satisfy static default import requirements (e.g., `import fs from 'fs/promises'`), the mocked module explicitly returns a `default` property containing the mock functions, preventing ES Module `SyntaxError` failures.
- **Mocked Module Resolution**: The mocked modules are subsequently resolved inside the testing context via dynamic `await import` commands before the target test suite executes.

#### Test Coverage Strategy
1. **JSON Repair Validation (`json_repair.test.js`)**: Tests AI intake and patch recovery by running raw LLM JSON outputs containing trailing commas (arrays and objects), markdown tags (````json ... ````), and inline/block comments (`//` and `/* ... */`) to verify they are perfectly sanitized and parsed into standard objects without data loss. It also validates invalid backslash character escaping.
2. **Backup Service Reliability (`backup_service.test.js`)**: Validates database backup engine mechanics under varying connection configurations:
   - Extracts custom unpooled ports (e.g., `6543`) from connections.
   - Verifies the strict prioritization of `DIRECT_URL` over transaction-pooled connections (`DATABASE_URL`).
   - Ensures correct command-string assembly containing custom port flags (`-p 6543` / `-p 5432`), host credentials, and database arguments.

---

## ⚡ Scalability & Distributed Systems

SRA implements advanced engineering patterns to ensure resilience and performance at scale.

### Distributed Rate Limiting
- **Technology**: Redis (Upstash) + `rate-limit-redis`.
- **Strategy**: Distributed Sliding Window.
- **Benefit**: Rate limits are synchronized across all server instances (serverless or containerized), preventing abuse even in scaled environments.

### Caching Strategy
- **Layer**: Service-Level Caching.
- **Implementation**: Heavy read operations (e.g., User Dashboard `getUserAnalyses`) are cached in Redis with a 60-second TTL.
- **Outcome**: significantly reduces database read pressure during high-traffic periods.

### Load Balancing & Reverse Proxy
- **Local Dev**: Docker Compose runs **Nginx** on port 8080, distributing traffic across 2 Backend replicas using Round-Robin.
- **Production**: Vercel handles global load balancing and SSL termination.

### CAP Theorem Optimization
- **Classification**: **CA** (Consistency + Availability).
- **Rationale**: Requirements engineering demands strict data consistency (ACID transactions via Prisma). Partition tolerance is managed via managed cloud infrastructure (Supabase/Upstash) which handles replication.

---

## 🗺️ Roadmap & Operational Governance

Detailed governance and contribution models are maintained in the [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) documents. For technical maintenance, refer to the [Agent Workflows](.agent/workflows/).

## 🚦 End-to-End User Journey

To understand how these components interact, let's walk through a typical requirement analysis session.

### 1. Project Initialization
- **Scenario**: A user submits a raw project description.
- **Flow**: The Frontend sends a request to the Backend, which validates the session and initializes the 5-Layer Pipeline.

### 2. Strategic Mapping (Layer 1) & Verification (Layer 2)
- **Scenario**: AI identifies ambiguities.
- **Flow**: If the Gatekeeper detects missing logic, the user receives real-time feedback. If validated, the job is queued.
- **Async Processing**: Once validated, a job is published to **Upstash QStash**, releasing the HTTP connection immediately.

### 3. Exploring Results (Layer 3)
- **Scenario**: Analyzing the generated IEEE-830 specification.
- **Architectural Flow**:
    -   **Modular Workspace Tabs**: The frontend renders the complex JSON structure into 6 specialized, memoized tab components (Introduction, System Features, Ext. Interfaces, Non-Functional Requirements, Appendices, Knowledge Graph). These are **dynamically imported** (`next/dynamic`) to ensure sub-second initial load times by only fetching the active tab's code.
    -   **Diagram Syntax Authority**:
        -   The **MermaidRenderer** component enforces strict syntax.
        -   Users can click "View Syntax Explanation" to see the AI's justification, ensuring the diagram matches the formal specification.

### 4. Iterative Refinement (Layer 4)
- **Scenario**: Adding a missing feature via chat.
- **Architectural Flow**:
    -   **Refinement Service**: Accepts natural language modification requests.
    -   **Time Travel**: The backend creates a *new* `Analysis` version record linked to the parent.
    -   **Version Tree**: The frontend uses the `rootId` to display the entire version timeline, allowing instant switching between states.

### 5. Finalizing & Exporting (Layer 5)
- **Scenario**: Exporting the final SRS.
- **Architectural Flow**:
    -   **Knowledge Base**: "Shredder" workers break down the final JSON into vector embeddings for future retrieval (RAG).
    -   **Client-Side DOCX**: The **Layer 5 Document Compiler** (`frontend/lib/srs-export/`) builds a structured Word document entirely in the browser, ensuring scalability by offloading compute from the server. It renders from the same format descriptor that drove generation, so the export matches the chosen standard rather than always emitting an IEEE layout. (Client-side PDF generation was retired in favour of this.)
    -   **Code Bundle**: Zips raw JSON and Markdown contracts for developer handoff.
    -   **Traceability**: If the CLI has pushed verification, `metadata.cliTraceability` carries the requirement→file links alongside the document.

## Deployment & Infrastructure

The entire platform is containerized for consistency across development and production environments.

### Docker Containers
- **Reverse Proxy**: Nginx container acting as Load Balancer and Gateway (Port 8080).
- **Backend Service**: Node.js container handling API requests, Auth, and AI orchestration (Scaled to 2 replicas).
- **Frontend Service**: Next.js Standalone container serving the UI.
- **Orchestration**: `docker-compose` manages the lifecycle and networking.

### External Services (Serverless/Managed)
- **Database**: Managed Supabase PostgreSQL instance (persists data outside containers).
- **Redis**: Managed Upstash instance (Distributed Rate Limiting & Dashboard Caching).
- **Queue**: Managed Upstash QStash (Asynchronous job processing).

---

## Content Delivery Network (CDN) Strategy

### Overview
SRA leverages **Vercel's global Edge Network** for optimal content delivery, caching, and performance across 300+ global locations.

### Edge Network Configuration

#### Static Assets
- **Location:** `/_next/static/*`, `/public/*`
- **Cache-Control:** `public, max-age=31536000, immutable`
- **Edge Caching:** Enabled globally with automatic purge on deployment
- **Compression:** Automatic Brotli/Gzip compression

#### Dynamic Routes
- **Location:** `/api/*`, `/app/*`
- **Cache-Control:** `private, no-cache`
- **Edge Functions:** Deployed to nearest region for minimal latency
- **Streaming:** Enabled for Server Components

### Caching Policies

| Asset Type | Cache Duration | Strategy | Invalidation |
|------------|----------------|----------|--------------|
| JavaScript bundles | 1 year | Content-hashed filenames | Automatic on deploy |
| CSS files | 1 year | Content-hashed filenames | Automatic on deploy |
| Images (Next.js) | 1 year | Optimized + cached | On-demand revalidation |
| Fonts | 1 year | Preloaded, immutable | Manual purge only |
| API responses | No cache | Dynamic, user-specific | N/A |
| HTML pages | No cache | SSR/ISR | Per-route revalidation |

### Cache Headers Implementation

Headers are configured in `frontend/next.config.ts`:
```javascript
async headers() {
  return [
    {
      source: '/_next/static/:path*',
      headers: [
        {
          key: 'Cache-Control',
          value: 'public, max-age=31536000, immutable',
        },
      ],
    },
    {
      source: '/api/:path*',
      headers: [
        {
          key: 'Cache-Control',
          value: 'private, no-cache, no-store, must-revalidate',
        },
      ],
    },
  ];
}
```

### Asset Versioning

#### Content Hashing
- Next.js automatically generates content hashes for all static assets
- Format: `[name].[contenthash].js`
- Ensures cache busting on updates without manual intervention

#### Deployment Strategy
1. Build generates new hashed assets
2. Deploy to Vercel Edge Network
3. Old assets remain accessible (no 404s during rollout)
4. Gradual rollout via Edge Network (zero-downtime)

### Cache Purge Procedures

#### Automatic Purge (On Deploy)
- Vercel automatically purges cache on new deployments
- No manual intervention required
- Gradual rollout ensures smooth transitions

#### Manual Purge (Vercel Dashboard)
1. Navigate to Deployments
2. Select deployment
3. Click "Purge Cache"

#### Emergency Purge (API)
```bash
# Purge specific deployment
curl -X DELETE "https://api.vercel.com/v1/deployments/[deployment-id]/cache" \
  -H "Authorization: Bearer $VERCEL_TOKEN"
```

### Performance Monitoring

#### Metrics Tracked
- **TTFB (Time to First Byte):** < 200ms target
- **Cache Hit Ratio:** > 95% for static assets
- **Edge Response Time:** < 50ms target
- **Origin Request Rate:** Minimized via edge caching

#### Monitoring Tools
- **Vercel Analytics:** Built-in performance tracking
- **Lighthouse CI:** Automated performance testing (`.github/workflows/lighthouse.yml`)
- **Real User Monitoring (RUM):** Via Vercel Analytics
- **Bundle Size Monitoring:** Automated via GitHub Actions

### Global Distribution

#### Edge Locations
- **Americas:** 100+ locations
- **Europe:** 100+ locations
- **Asia-Pacific:** 100+ locations
- **Latency Target:** < 100ms for 95% of users globally

#### Regional Optimization
- Static assets served from nearest edge location
- API requests routed to optimal serverless region
- Database queries optimized via connection pooling (Supabase)
