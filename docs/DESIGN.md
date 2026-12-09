# Design

## Brief

Attest should feel like a premium document-intelligence workstation. It must communicate evidence, verification, deliberation, review, trust and completion, and it must not look like an AI chatbot. Workspaces are full height, without long scrolling dashboards. Navigation is horizontal.

## Three directions explored

Each direction was mocked as static HTML with the same Response Studio content (question C.1, "SSO for all products"). The mocks are in `design/explorations/` (`*.html` and `*.png`).

| Direction | Idea | Verdict |
| --- | --- | --- |
| **A. Evidence chamber** | Deep ink-blue room. Evidence passages are lit "specimens" with brass accents. | Atmospheric, but low contrast for long reading and close to the generic dark-theme look. The proposed answer and the evidence felt alike. |
| **B. Editorial review desk** | Document sheets on pale security-paper green. A serif "paper voice" for the client's request and the evidence, cobalt "stamp ink" for decisions, and an approval **seal**. | **Selected.** Four voices are clearly separated: the request, the proposed answer, the evidence and the human decision. Comfortable for long reading, and distinctive without decoration. |
| **C. Structured intelligence console** | Dense grid, tables, coordinates, percentages. | Efficient, but reads like a stock admin template. It also leans on percentages, which the brief warns against. |

## The selected system

**Palette (`web/src/styles.css`).** Paper `#e8ede8`, sheet `#fbfcf9`, ink `#1b2823` (a green-black, like security-paper print), secondary ink `#4f5d56`, rules `#cdd6cf`, stamp cobalt `#2846b4` for decisions and primary actions, and a highlighter tint `#f2e08e` for weakly supported text. Each state has a colour, a background and a **distinct shape**, so colour is never the only signal:
- supported: green dot;
- partial: half-filled circle;
- conflict or blocker: triangle;
- no evidence: hollow square;
- approved: cobalt tick;
- draft: dashed ring.

All text pairs meet WCAG AA, checked by axe in the browser tests.

**Type.** Instrument Sans is used for interface text. Source Serif 4 (with optical sizes) is the "document voice" for questions, answers and quoted evidence. JetBrains Mono is used only for coordinates such as cells, pages and IDs. All fonts are self-hosted.

**The one bold element: the approval seal.** A cobalt stamp shows the revision number, date, reviewer and the first characters of the text hash. It appears only when that exact revision is approved; otherwise a dashed "Not reviewed" outline sits in its place, or "Approval revoked" in red. It animates once, when an approval is recorded, and the motion is skipped under reduced-motion settings.

**Explanatory labels, not confidence scores.**
- States are named: "Supported by evidence", "Partly supported", "Sources conflict", "Not enough evidence".
- Evidence is "Can support an answer", "Related, not proof on its own" or "Context only".
- Answer sentences are underlined by support: green for supported, highlighter for weak, a wavy red line for unsupported, italic for "asks for confirmation". Hovering a sentence shows the reasons.

## Layout: full-height workspaces

Navigation runs horizontally: Knowledge · Intake · Response Studio · Delivery, plus the model status and Settings.

```
┌ Attest  [Company ▾]  Knowledge  Intake  Response Studio  Delivery          ● AI off   Settings ┐
├─────────────┬─────────────────────────────────────────────┬───────────────────────────┤
│ questions   │ THE CLIENT ASKS  (serif, ID · section · type)│ Evidence | Library | History│
│ progress    │ ─────────────────────────────────────────── │ cited in this revision      │
│ ledger ▮▮▯▯ │ YOUR ANSWER  (claim-marked serif, [1] links) │ what the vault says         │
│ filters     │ CHECKS  (blockers · cautions · confirmations)│  conflicts side by side     │
│ paginated   │ ─────────────────────────────────────────── │  passages: authority, age,  │
│ list        │ DECISION BAR  [Ready] [Request] [Approve 3]  ◎│  location, "View in source" │
└─────────────┴─────────────────────────────────────────────┴───────────────────────────┘
```

- Lists are **paginated**: 14 questions per rail page, 5 evidence passages, 12 sources, 18 extracted questions.
- Long content scrolls inside bounded panes. There is no blanket `overflow: hidden`.
- A browser test asserts that the page itself never scrolls at 1440×900 and 1280×760, and that no overflow-hidden container clips content.
- Below 980 px wide or 560 px tall the layout stacks and the page scrolls normally. This is the accessible fallback, and it is tested at 390×800.

**Keyboard.** J and K, or Alt+↑ and Alt+↓, move between questions. E edits the answer, ⌘S or Ctrl+S saves, and Esc cancels. Every control is reachable by Tab with a visible focus ring, and a skip link jumps to the workspace.

## Not done in Session 01

- No dark theme.
- No real Safari: only WebKit through Playwright.
- No screen-reader session (VoiceOver), only axe automated checks.
- The progress ledger shows one tick per question. For questionnaires much larger than about 300 questions it needs grouping.
