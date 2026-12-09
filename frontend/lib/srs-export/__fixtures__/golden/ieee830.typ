// System Requirements Specification: Golden Title
// Standard: IEEE 830-1998 (IEEE830)

#set page(
  paper: "a4",
  margin: (x: 2cm, y: 2.3cm),
  header: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Golden Title]
      #h(1fr)
      #text(size: 8pt, fill: rgb("#6a655d"), weight: "bold")[IEEE830]
    ]
  },
  footer: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Software Requirements Specification]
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
#text(font: ("JetBrains Mono", "monospace"), size: 8.5pt, fill: rgb("#6a655d"))[SRS SPECIFICATION  /  IEEE 830-1998]
#v(12pt)
#text(font: ("Instrument Serif", "Georgia"), size: 28pt, fill: rgb("#141311"))[Golden Title]
#v(6pt)
#text(size: 13pt, fill: rgb("#6a655d"))[Software Requirements Specification]
#v(16pt)
#line(length: 100%, stroke: 0.75pt + rgb("#dcd7cc"))
#v(16pt)
#text(size: 9.5pt, fill: rgb("#6a655d"))[*Standard:* IEEE 830-1998 (IEEE830)  /  *Date:* September 14, 2026]
#pagebreak()

#outline(title: "Table of Contents", indent: auto)
#pagebreak()

= Introduction
== Purpose
Provide a secure payment processing infrastructure.

== Document Conventions
IEEE 830-1998 standard conventions.

== Intended Audience and Reading Suggestions
Engineering, QA, and compliance stakeholders.

== Product Scope
_None specified._

== References
- IEEE Std 830-1998
- PCI DSS v4.0

= Overall Description
== Product Perspective
A standalone payment microservice.

== Product Functions
- Authorize card
- Capture funds
- Issue refund

== User Classes and Characteristics
#table(
  columns: (1fr, 2fr),
  stroke: 0.5pt + rgb("#cbd5e1"),
  fill: (col, row) => if row == 0 { rgb("#f1f5f9") } else { none },
  [*Class / Role*], [*Characteristics & Responsibilities*],
  [Merchant Admin], [Configures payment methods.],
  [Support Agent], [Investigates failed transactions.],
)

== Operating Environment
_None specified._

== Design and Implementation Constraints
_None specified._

== User Documentation
- API reference

== Assumptions and Dependencies
- Assumes a reachable card network gateway.

= External Interface Requirements
== User Interfaces
None — this is a backend service.

== Hardware Interfaces
_None specified._

== Software Interfaces
REST API over HTTPS.

== Communications Interfaces
TLS 1.3.

= System Features
== Credit Card Processing
Processes Visa and Mastercard transactions.

=== Stimulus-Response Sequences
- User submits card details
- System returns authorization result

#requirement("GT-FR-1.1", "Functional Requirement", [The system shall validate the 16-digit card number using the Luhn algorithm.])
#requirement("FR-CUSTOM-1", "Credit Card Processing", [The system shall verify CVV with the card issuing network.], rationale: "Reduces card-not-present fraud.", fit: "99.9% of invalid CVVs rejected in under 500ms.", verification: "Test")

== Empty Feature
= Other Nonfunctional Requirements
== Performance Requirements
- 95th percentile latency under 200ms.

== Safety Requirements
_None specified._

== Security Requirements
- All card data encrypted at rest with AES-256.

== Software Quality Attributes
- Availability: 99.95% monthly uptime.

== Business Rules
_None specified._

= Other Requirements
- Must support PCI DSS re-certification annually.

= Appendix A: Glossary
#table(
  columns: (1fr, 2fr),
  stroke: (x: none, y: 0.5pt + rgb("#dcd7cc")),
  fill: (col, row) => if row == 0 { rgb("#f5f3ee") } else { none },
  [*Term / Acronym*], [*Definition*],
  [*PAN*], [Primary Account Number],
  [*CVV*], [Card Verification Value],
)

= Appendix B: Analysis Models
== System Architecture Flowchart
#raw("flowchart TD\n  A[Start] --> B[Process] --> C[End]", lang: "mermaid", block: true)

== Sequence Model
#raw("sequenceDiagram\n  User->>System: Request\n  System-->>User: Response", lang: "mermaid", block: true)

== Entity Relationship Model
#raw("erDiagram\n  USER ||--o{ ORDER : places", lang: "mermaid", block: true)
