# System Architecture Overview

**Type:** Architecture Diagram
**Last Updated:** 2026-12-01
**Related Files:**
- `backend/src/controllers/analysisController.js`
- `backend/src/services/analysisService.js`
- `backend/src/services/pipeline/reflectionStage.js`
- `backend/src/services/knowledge/ragService.js`
- `services/pdf-renderer/src/app.js`

## Purpose

Maps the end-to-end production flow from stakeholder intake and validation gating through asynchronous QStash multi-agent orchestration, universal reflection, hybrid pgvector RAG, and client/PDF export.

## Diagram

```mermaid
flowchart TD
    User(["User / CLI Client"]) -->|BYOK Key + Intake| API["Express API (Vercel)"]
    API -->|Layer 2 Gate| VAL["Validation Service"]
    VAL -->|CLARIFICATION_REQUIRED| User
    VAL -->|PASS + Outbox| Q["Upstash QStash + Outbox"]

    subgraph Pipeline["SRA Multi-Agent Pipeline (Worker)"]
        Q -->|"POST /api/worker/process"| PO["Product Owner Agent"]
        PO --> RAG["Hybrid RAG (pgvector + FTS + RRF + Graph)"]
        RAG --> ARCH["Architect Agent"]
        PO --> DEV["Lead Developer Agent (4 Standards)"]
        ARCH --> DEV
        DEV --> REPAIR["Deterministic + AI Diagram Repair"]
        REPAIR --> REFLECT

        subgraph REFLECT["Universal Reflection + CoT Adjudicator"]
            QA["Reviewer Agent"]
            CR["Critic Agent (6Cs)"]
            LINT["Format Deterministic Linter"]
            QA --> ADJ["CoT Adjudicator"]
            CR --> ADJ
            LINT --> ADJ
        end

        ADJ -->|REWORK| DEV
        ADJ -->|PASSED / COMPLETED| EVAL["RAG Triad Eval & Metrics"]
    end

    EVAL -->|Persist Analysis| DB[("Supabase PostgreSQL + pgvector")]
    API -->|Finalize + Chunk Embeddings| DB
    API -->|LaTeX PDF Compile| PDF["Tectonic PDF Renderer"]
    DB -->|SSE / REST / Yjs CRDT| FE["Next.js Workspace & Exporters"]
```

## Key Insights

- **Multi-Standard Synthesis**: Generates specifications using `@sra/contracts` schemas across IEEE 830, ISO/IEC/IEEE 29148, Volere, and Agile PRD, with dedicated diagram generation chunks for detailed standards.
- **Universal Quality Loop**: Combines `ReviewerAgent`, `CriticAgent`, and format-aware deterministic linting through the CoT Adjudicator (`AGREED_PASS`, `AGREED_REWORK`, `EXCEPTIONAL_OVERRIDE`, `CONFLICT`).
- **Mermaid 12.4 + React Flow Diagrams**: Pre-sanitizes diagrams deterministically before LLM repair, validates all 11 supported Mermaid types, renders strictly in the UI, and exports unified DOCX/LaTeX/PDF/Markdown/ZIP bundles.

## Change History

- **2026-01-30:** Initial architectural map created during codebase elevation.
- **2026-02-16:** Upgraded to Multi-Agent System (MAS) architecture with objective quality and RAG evaluation layers.
- **2026-12-01:** Updated to Mermaid 12.4 `flowchart TD`, QStash/Outbox worker pipeline, 4-format Universal Reflection, CoT Adjudicator, Hybrid pgvector/FTS RAG, and Tectonic PDF Renderer.
