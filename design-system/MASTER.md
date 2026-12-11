# Attest design system: "Evidence Studio"

The design identity is an investigation desk at night. The application surface is a deep petrol-graphite desk. Company documents appear on it as **lit paper**, and they are the only light, elevated surfaces. Selecting a claim draws a **thread** from the claim to the exact passage that supports it. Material honesty applies: only documents and overlays have elevation. Everything else is flat and quiet.

## Tokens (`web/src/styles.css`)

| Token | Value | Use |
| --- | --- | --- |
| `desk` | `#0f1a1f` | Application background |
| `desk-2` | `#142329` | Raised panels: the inspector, rail and dialogs |
| `desk-3` | `#1b2d35` | Hover and selected rows |
| `line` / `line-2` | `#26393f` / `#33505a` | Hairlines and focusable outlines |
| `ink` / `ink-2` / `ink-3` | `#e8eff1` / `#b0c2c8` / `#8ea3ab` | Text (AA on `desk`, checked by axe) |
| `paper` / `paper-ink` / `paper-ink-2` | `#f4f5f0` / `#1c2326` / `#4f5d63` | Documents and evidence |
| `signal` / `signal-ink` | `#8fd3e8` / `#06252e` | Selection, threads, primary action and the approval seal |
| `ok` | `#5cc79f` | Supported. Status colour, never an action colour |
| `review` | `#e8bb5f` | Partial or needs review |
| `bad` | `#f07f6d` | Unsupported, conflict or blocker |
| `none` | `#93a3ab` | Insufficient evidence |

Status is always shape plus label plus colour, never colour alone:
- dot: supported
- half-ring: partial
- triangle: conflict or blocker
- hollow square: no evidence
- ticked seal: approved

## Type

- Interface: Schibsted Grotesk (variable). Base 15–16 px, line-height 1.5, weights 400/500/650.
- Document voice: Source Serif 4 (optical sizes). Used for client questions, answers and evidence. Answers use 17–18 px with 1.7 line-height and a 62–70 character measure.
- JetBrains Mono: only for references, hashes, cell coordinates and page anchors. These get `translate="no"`.
- Counts and dates use tabular numerals. Labels are sentence case. No all-caps eyebrow labels, no arrows appended to buttons.

## Motion (tokens)

| Use | Duration | Easing |
| --- | --- | --- |
| Press | 100 ms | |
| Hover | 150 ms | |
| Tab or claim switch | 200 ms | |
| Panels and the evidence bench | 260 ms | ease-out `cubic-bezier(0,0,.2,1)` |
| Exits | 180 ms | |

- Thread drawing uses `stroke-dashoffset`, 260 ms.
- The seal stamps once, when approval is recorded.
- Only `transform`, `opacity` and SVG stroke are animated.
- `prefers-reduced-motion` removes every animation.
- No continuous or decorative animation.

## Layout

- The app shell is full height: a 52 px top bar, then the workspace. Primary navigation is horizontal.
- Breakpoints:
  - **≥ 1280:** full layouts (rail, case, bench).
  - **1024–1279:** narrower bench.
  - **768–1023:** the bench and the rail become sheets opened on demand. There is still no page scroll.
  - **< 768, or height < 600:** stacked layout with normal page scrolling. This is the accessible fallback, also used at 320 px reflow and high zoom.
- Long documents and long answers scroll inside bounded panes. Nothing is clipped. Every pane that scrolls is keyboard-focusable.

## Components (explicit variants, no boolean-prop soup)

- `Button`: `primary`, `quiet`, `ghost`, `danger`.
- `StatusMark`: a glyph and a label.
- `Seal`: `approved`, `unreviewed`, `revoked`.
- `PaperPage`: renders extracted segments grouped by page.
- `Thread`: an SVG overlay with a readable text alternative.
- `Inspector`: a non-modal side panel.
- `Sheet`: a modal overlay used for narrow layouts only.
- `Dialog`: native `<dialog>`, which returns focus to its opener.
- `ImportTray` (Session 04): one list for every file, each row with its own type select; suggestions are labelled and applied only on request; results stay on each row.
- `Toast`: `ok`, `error`, and with an action (`Undo`). Plain confirmations clear when the area changes; errors and toasts with an action stay until they time out.

## Interaction model (Session 04)

- **Workflow names.** The four areas are named for the work, in order: Knowledge → Questionnaire → Answers → Export. Each tab carries a quiet progress hint (sources, questions, approved/total).
- **Next step always offered.** Every stage ends with the button for the next one: import results → "Check the questions" → "Start answering" → "Approve and next" → "Download the completed workbook".
- **Review by exception.** The Answers rail groups questions from stored state only: Not started, Ready to review, Missing evidence, Conflicting sources, Needs clarification, Approved. No confidence percentages.
- **Dialogs are for decisions with consequences.** Approval opens a dialog only when something must be acknowledged (an unsupported, weak or unchecked statement, or a blocker). A clean answer is approved inline. Reversible changes (mark superseded, review a source) use an inline confirmation that states the consequence, then a toast with Undo.
- **Never lose typing.** Unsaved answers are kept on the device and restored with a visible notice and a Discard action; they are never saved or approved implicitly.
- **Ask late.** Workspace creation asks only for a name; the reviewer name is asked at the first approval; questionnaires are named from their file.
- **Keyboard.** `/` find, `n` next unresolved, `j`/`k` move, `e` edit, `⌘S` save, `[`/`]` statements, `?` list of shortcuts. No approve shortcut exists, and none acts while the editor is open.
- **Narrow columns shorten labels, never wrap actions.** Accessible names keep the full wording ("Approve revision 3 and next") when the visible label shortens.

## Copy

- Plain verbs, sentence case, and errors that say what to do next.
- Approval copy always states what approval does **not** establish: it is internal, not certification, and not a signature.
- Check results are explained as what to do next ("The source does not say whether it applies to the plan asked about. Confirm that, or cite a source that states it."). Internal codes appear only under "Technical detail".
- One wording for statement counts everywhere, for example: 2 of 3 statements backed by current evidence, 1 without a source.
