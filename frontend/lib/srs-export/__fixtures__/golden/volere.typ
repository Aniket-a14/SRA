// System Requirements Specification: Golden Title
// Standard: Volere (VOLERE)

#set page(
  paper: "a4",
  margin: (x: 2cm, y: 2.3cm),
  header: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Golden Title]
      #h(1fr)
      #text(size: 8pt, fill: rgb("#6a655d"), weight: "bold")[VOLERE]
    ]
  },
  footer: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Requirements Specification]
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
#text(font: ("JetBrains Mono", "monospace"), size: 8.5pt, fill: rgb("#6a655d"))[SRS SPECIFICATION  /  VOLERE]
#v(12pt)
#text(font: ("Instrument Serif", "Georgia"), size: 28pt, fill: rgb("#141311"))[Golden Title]
#v(6pt)
#text(size: 13pt, fill: rgb("#6a655d"))[Requirements Specification]
#v(16pt)
#line(length: 100%, stroke: 0.75pt + rgb("#dcd7cc"))
#v(16pt)
#text(size: 9.5pt, fill: rgb("#6a655d"))[*Standard:* Volere (VOLERE)  /  *Date:* September 14, 2026]
#pagebreak()

#outline(title: "Table of Contents", indent: auto)
#pagebreak()

= The Purpose of the Project
== The Background of the Project Effort
Volunteer shifts are currently coordinated by spreadsheet.

== Goals of the Project
- Reduce no-show rate
- Cut coordinator admin time by half

= Stakeholders
#table(
  columns: (1fr, 2fr),
  stroke: 0.5pt + rgb("#cbd5e1"),
  fill: (col, row) => if row == 0 { rgb("#f1f5f9") } else { none },
  [*Stakeholder Role*], [*Interest & Success Measure*],
  [Coordinator], [Fast shift assignment.],
  [Volunteer], [Clear, timely shift reminders.],
)

= Constraints
== Solution Constraints
- Must integrate with existing SMS provider.

== Implementation Environment
Deployed on the org's existing hosting.

== Assumptions
- Volunteers have a mobile phone capable of SMS.

= Naming Conventions and Terminology
#table(
  columns: (1fr, 2fr),
  stroke: (x: none, y: 0.5pt + rgb("#dcd7cc")),
  fill: (col, row) => if row == 0 { rgb("#f5f3ee") } else { none },
  [*Term / Acronym*], [*Definition*],
  [*Shift*], [A scheduled volunteer time block.],
)

= Functional Requirements
== Shift Assignment
Assign volunteers to open shifts.

#requirement("GT-FR-1.1", "Shift Assignment", [The system shall notify a volunteer within 5 minutes of assignment.], rationale: "Timely confirmation reduces no-shows.", fit: "95% of notifications sent within 5 minutes.")

= Non-functional Requirements
== Look and Feel Requirements
#requirement("GT-LOO-1", "Look and Feel Requirements", [The UI shall use the org's existing brand palette.])

== Usability and Humanity Requirements
#requirement("GT-USA-1", "Usability and Humanity Requirements", [A first-time coordinator shall complete shift setup within 10 minutes unaided.], fit: "90% success rate in usability testing.")

== Performance Requirements

== Operational and Environmental Requirements
#requirement("GT-OPE-1", "Operational and Environmental Requirements", [The system shall run on commodity hosting with no dedicated ops staff.])

== Maintainability and Support Requirements

== Security Requirements
#requirement("GT-SEC-1", "Security Requirements", [Volunteer phone numbers shall be encrypted at rest.])

== Cultural and Political Requirements

== Legal Requirements
#requirement("GT-LEG-1", "Legal Requirements", [Must comply with TCPA consent requirements for SMS.])

= Project Issues
- *SMS provider rate limits:* Could delay notifications during peak sign-up. _(Mitigation: Queue and backoff.)_

= Appendix A: Analysis Models
== System Architecture Flowchart
#raw("flowchart TD\n  A[Start] --> B[Process] --> C[End]", lang: "mermaid", block: true)

== Sequence Model
#raw("sequenceDiagram\n  User->>System: Request\n  System-->>User: Response", lang: "mermaid", block: true)

== Entity Relationship Model
#raw("erDiagram\n  USER ||--o{ ORDER : places", lang: "mermaid", block: true)
