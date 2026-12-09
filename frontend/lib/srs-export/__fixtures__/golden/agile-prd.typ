// System Requirements Specification: Golden Title
// Standard: Agile PRD (AGILE-PRD)

#set page(
  paper: "a4",
  margin: (x: 2cm, y: 2.3cm),
  header: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Golden Title]
      #h(1fr)
      #text(size: 8pt, fill: rgb("#6a655d"), weight: "bold")[AGILE-PRD]
    ]
  },
  footer: context {
    if counter(page).get().first() > 1 [
      #text(size: 8pt, fill: rgb("#6a655d"))[Product Requirements Document]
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
#text(font: ("JetBrains Mono", "monospace"), size: 8.5pt, fill: rgb("#6a655d"))[PRD SPECIFICATION  /  AGILE PRD]
#v(12pt)
#text(font: ("Instrument Serif", "Georgia"), size: 28pt, fill: rgb("#141311"))[Golden Title]
#v(6pt)
#text(size: 13pt, fill: rgb("#6a655d"))[Product Requirements Document]
#v(16pt)
#line(length: 100%, stroke: 0.75pt + rgb("#dcd7cc"))
#v(16pt)
#text(size: 9.5pt, fill: rgb("#6a655d"))[*Standard:* Agile PRD (AGILE-PRD)  /  *Date:* September 14, 2026]
#pagebreak()

#outline(title: "Table of Contents", indent: auto)
#pagebreak()

= Overview
== Vision
Make peer recognition a two-click habit.

== Problem Statement
Recognition currently happens ad hoc in Slack and gets lost.

= Goals and Objectives
- Ship an MVP in one quarter.
- Reach 40% weekly active usage.

= Success Metrics and KPIs
_None specified._

= Personas
== Persona: Priya the Manager
Wants visibility into team morale.
*Goals:*
- See recognition trends
- Nominate for awards

== Persona: Sam the IC

= User Stories
=== US-1: team member
*As a* team member, *I want* give a kudos to a teammate, *so that* I can recognize their help immediately.
*Acceptance Criteria:*
- Kudos post appears in the team feed within 1 second.
- Recipient gets a notification.

=== US-2: manager
*As a* manager, *I want* export a monthly recognition report.

= Release Slicing and Scope
_None specified._

= Non-Functional Requirements
- The feed shall load in under 1 second on 4G.

= Open Questions
- Should kudos be anonymous by default?

= Glossary
#table(
  columns: (1fr, 2fr),
  stroke: (x: none, y: 0.5pt + rgb("#dcd7cc")),
  fill: (col, row) => if row == 0 { rgb("#f5f3ee") } else { none },
  [*Term / Acronym*], [*Definition*],
  [*Kudos*], [A short public note of recognition.],
)
