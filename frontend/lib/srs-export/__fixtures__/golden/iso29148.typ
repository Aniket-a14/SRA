// System Requirements Specification: Golden Title
// Standard: ISO/IEC/IEEE 29148:2018 (ISO29148)

#set page(
  paper: "a4",
  margin: (x: 2cm, y: 2.3cm),
  header: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Golden Title]
      #h(1fr)
      #text(size: 8pt, fill: rgb("#6a655d"), weight: "bold")[ISO29148]
    ]
  },
  footer: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[System/Software Requirements Specification]
      #h(1fr)
      #text(size: 8pt, fill: rgb("#6a655d"))[Page #counter(page).display()]
    ]
  }
)
#set text(font: ("Instrument Sans", "Liberation Sans"), size: 10pt, fill: rgb("#141311"))
#show heading.where(level: 1): set text(font: ("Instrument Serif", "Georgia"), size: 17pt, weight: "regular")
#set par(justify: false, leading: 0.65em)

#let requirement(id, title, body, rationale: none, fit: none, verification: none, attrs: none) = {
  block(
    width: 100%,
    fill: rgb("#faf8f4"),
    stroke: (left: 2pt + rgb("#2a2723"), rest: 0.5pt + rgb("#dcd7cc")),
    inset: (x: 10pt, y: 8pt),
    spacing: 9pt,
    [
      #text(font: ("JetBrains Mono", "monospace"), size: 8.5pt, weight: "bold", fill: rgb("#141311"))[#id]
      #h(6pt)
      #text(size: 9pt, fill: rgb("#6a655d"))[#title]
      #v(4pt)
      #body
      #if rationale != none or fit != none or verification != none or attrs != none [
        #v(4pt)
        #line(length: 100%, stroke: 0.5pt + rgb("#dcd7cc"))
        #text(size: 8.5pt, fill: rgb("#6a655d"))[
          #if rationale != none [*Rationale:* #rationale \ ]
          #if fit != none [*Fit Criterion:* #fit \ ]
          #if verification != none [*Verification:* #verification \ ]
          #if attrs != none [#attrs]
        ]
      ]
    ]
  )
}

// --- EDITORIAL COVER PAGE ---
#v(36pt)
#text(font: ("JetBrains Mono", "monospace"), size: 8.5pt, fill: rgb("#6a655d"))[SRS SPECIFICATION  /  ISO/IEC/IEEE 29148:2018]
#v(12pt)
#text(font: ("Instrument Serif", "Georgia"), size: 28pt, fill: rgb("#141311"))[Golden Title]
#v(6pt)
#text(size: 13pt, fill: rgb("#6a655d"))[System/Software Requirements Specification]
#v(16pt)
#line(length: 100%, stroke: 0.75pt + rgb("#dcd7cc"))
#v(16pt)
#text(size: 9.5pt, fill: rgb("#6a655d"))[*Standard:* ISO/IEC/IEEE 29148:2018 (ISO29148)  /  *Date:* September 14, 2026]
#pagebreak()

#outline(title: "Table of Contents", indent: auto)
#pagebreak()

= Introduction
== Purpose
Collect and analyze vehicle telemetry in real time.

== Scope
Covers ingestion, storage, and dashboarding.

== Product Perspective
A cloud-native streaming pipeline.

== Product Functions
- Ingest telemetry
- Detect anomalies

== User Characteristics
#table(
  columns: (1fr, 2fr),
  stroke: 0.5pt + rgb("#cbd5e1"),
  fill: (col, row) => if row == 0 { rgb("#f1f5f9") } else { none },
  [*Class / Role*], [*Characteristics & Responsibilities*],
  [Fleet Operator], [Monitors live vehicle status.],
)

== Limitations and Constraints
- Must run within existing AWS account.

== Assumptions and Dependencies
_None specified._

= References
- ISO/IEC/IEEE 29148:2018

= External Interfaces
== User Interfaces
Web dashboard.

== Hardware Interfaces
OBD-II telemetry units.

== Software Interfaces
Kafka ingestion topic.

== Communications Interfaces
MQTT over TLS.

= System Functions
== Anomaly Detection
Flags telemetry outside expected ranges.

#requirement("SF-1", "Anomaly Detection", [The system shall flag readings 3 standard deviations from the rolling mean.], verification: "Analysis")

= Software System Attributes
== Performance Requirements
- Process 10k events/sec sustained.

== Security
- mTLS between all internal services.

== Safety
_None specified._

== Software Quality Attributes
_None specified._

== Business Rules
_None specified._

= Verification
Verified via load testing and anomaly-injection drills.

= Appendix A: Definitions
#table(
  columns: (1fr, 2fr),
  stroke: (x: none, y: 0.5pt + rgb("#dcd7cc")),
  fill: (col, row) => if row == 0 { rgb("#f5f3ee") } else { none },
  [*Term / Acronym*], [*Definition*],
  [*OBD-II*], [On-board diagnostics standard.],
)

= Appendix B: Analysis Models
== System Architecture Flowchart
#raw("flowchart TD\n  A[Start] --> B[Process] --> C[End]", lang: "mermaid", block: true)

== Sequence Model
#raw("sequenceDiagram\n  User->>System: Request\n  System-->>User: Response", lang: "mermaid", block: true)

== Entity Relationship Model
#raw("erDiagram\n  USER ||--o{ ORDER : places", lang: "mermaid", block: true)
