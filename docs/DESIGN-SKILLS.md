# Design skills: provenance and supply-chain review

Attest's UI guidance draws on third-party Claude skills. They are treated as **untrusted
input**: pinned, read in full before use, never installed globally, and never allowed to run
code that touches the network or writes outside a scratch directory.

## Pinned sources (reviewed 2026-12-10)

| Skill | Source @ commit | Licence | Status |
|---|---|---|---|
| frontend-design | anthropics/skills @ c82f95bc9d46 | Apache-2.0 | Approved (text only) |
| web-design-guidelines | vercel-labs/agent-skills @ 5a37a6329fba | MIT (declared; no LICENSE file in repo) | Approved (text only; bundled command.md SHA-256 d246b026…0234) |
| react-best-practices | vercel-labs/agent-skills @ 5a37a6329fba | MIT (declared) | Approved (text only) |
| composition-patterns | vercel-labs/agent-skills @ 5a37a6329fba | MIT (declared) | Approved (text only) |
| web-interface-guidelines | vercel-labs/web-interface-guidelines @ 434b7f913646 | MIT | Content approved; `install.sh` **not used** (curls unpinned `main` into global agent dirs) |
| ui-ux-pro-max | nextlevelbuilder/ui-ux-pro-max-skill @ ad81b313fe97 | MIT | Search scripts approved for isolated runs only; **plugin install rejected** (bundles sibling skills that call a cloud image API and shell out to `npx`) |
| bencium-controlled-ux-designer | bencium/bencium-claude-code-design-skill @ 00261c116a1d | MIT | Approved (text only) |
| design-audit | bencium/bencium-claude-code-design-skill @ 00261c116a1d | MIT | Approved (text only) |
| bencium marketplace (whole) | same | MIT | **Rejected**: includes a Stop hook that sends session transcripts to a cloud model |

## Review procedure
1. Clone into an isolated scratch dir with `git clone --filter=blob:none`; check out the pinned SHA.
2. Read every SKILL.md, reference, manifest (`plugin.json`, `marketplace.json`), hook and script.
3. Grep for network access (`urllib`, `requests`, `fetch`, `curl`), process spawning
   (`subprocess`, `child_process`, `npx`), file writes, env/secret reads, prompt-injection
   phrases, HTML comments and zero-width/bidi characters.
4. Scripts may run only if they use the standard library and make no network calls, and then only as
   `python3 -I <abs path>` from the scratch dir, never with `--persist`/`--force` into this repo.
5. Record revision, licence and verdict here; re-review on any revision bump.

## Rules adopted
The distilled, Attest-specific rules (layout, type, colour, motion tokens, forms, dialogs,
lists, keyboard, a11y names, React performance, composition, states, responsive collapse)
live in `design-system/MASTER.md` and `docs/DESIGN.md`, each tagged with its source rule ID (e.g. WIG MUST, RBP
`bundle-dynamic-imports`, CP `patterns-explicit-variants`, PM `focus-management`).

## Resolved conflicts between sources
- Sentence case for headings and buttons (over WIG's Title Case).
- Busy buttons keep their label, show a spinner, set `aria-busy`, block double-submit.
- `children` over render props (Vercel CP over Pro Max stack row).
- Monospace only for evidence IDs, hashes and anchors.
- Motion durations are tokens (100/150/200/250/300 ms; exit ≈ 0.7× enter), never ad hoc.
- Fonts are self-hosted; no runtime requests to Google Fonts or any CDN.

## Not adopted
Marketing/landing patterns, GSAP scroll effects, shake-on-error, glassmorphism, remote fonts,
Pro Max `--persist` output, any skill installer script, any plugin marketplace.

## How the skills influenced Session 02

| Source | Decision it drove |
| --- | --- |
| Frontend Design | Concepts were generated brief-first. Concept A was chosen because its devices carry information: paper means a document and a thread means an evidence link. Its list of design "tells" removed all-caps eyebrows, arrow-suffixed buttons and decorative monospace. Motion is spent in two places only: the thread and the seal. |
| Web Interface Guidelines | Full-height shell with bounded, focusable scroll panes. Native `<dialog>` with focus return. Tabular numerals for counts. Sentence case. `…` on loading copy. Status always shown with icon and text. Never `transition: all`. |
| React Best Practices | Heavy views are lazy-loaded with `React.lazy` (the original-PDF viewer and pdf.js). There are no components defined inside components, and derived state is computed during render. |
| Composition Patterns | Explicit variants (`Button` primary, quiet, ghost and danger; `Seal` approved, unreviewed and revoked) instead of boolean props. The claim inspector is composed from small single-purpose parts. |
| Bencium UX | Empty, loading, error and success states for every list. Forgiveness: no input is cleared on error, and reversible actions are not confirmed. The responsive collapse order is: bench first, then rail. |
| UI/UX Pro Max | App-shell guidance (list, detail, inspector). Accessible-and-ethical constraints: visible focus, skip link and reduced motion. Its palette and fonts, and its GSAP motion, were rejected. |


## How the skills influenced Session 04

No new skill sources were added or updated; the pinned sources above were used as reviewed.

| Source | Decision it drove |
| --- | --- |
| Frontend Design | Restraint: no new visual devices. Session 04 changes interaction, wording and hierarchy inside the existing Evidence Studio identity (paper, thread, seal). Copy guidance drove the task-named areas, action-named buttons ("Download the completed workbook") and plain check explanations. |
| Web Interface Guidelines | Inline confirmation plus Undo instead of modal confirmation for reversible actions; `/` to focus search; accessible names kept complete when labels shorten; drafts preserved across navigation and reload. |
| Bencium UX | Forgiveness (kept drafts, Undo on authority changes), progressive disclosure (advanced AI limits, technical check detail) and asking for information when it is needed (reviewer name at first approval). |
| React Best Practices | Pure logic moved out of components (`web/src/lib/queue.ts`, `web/src/lib/workflow.ts`) so it is unit-tested; a ResizeObserver hook decides label length instead of duplicating markup per breakpoint. |
