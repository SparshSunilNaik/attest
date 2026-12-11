# Design audit: Evidence Studio (Session 02)

An independent reviewer (a separate agent that did not design the interface and saw only screenshots and the design documents) reviewed the redesign in two bounded rounds. All screenshots used the fictional sample company; no owner data was shown. The reviewer could not judge motion, hover and focus states, or measured contrast; those are covered by the browser tests (axe in Chromium and WebKit, reduced-motion test) instead.

## Round 1 verdict (reviewer's words, condensed)

The identity is partly achieved: the Vault, the Delivery preview and a selected supported claim clearly read as an evidence workstation (paper on a dark desk, a thread to a highlighted passage, the dashed seal). Home, Settings and parts of Intake read closer to a generic dark dashboard. The approval-gating copy contradicted the controls.

## Round 1 findings and what was done

| ID | Severity | Finding | Action |
| --- | --- | --- | --- |
| B1 | Blocker | At 768 px the top bar overlapped: workspace selector over the privacy pill, "Response Studio" clipped, Delivery unreachable | **Fixed.** Navigation gets its own row below 1024 px. A new layout check fails the build on any overlapping or scrolling header item at every desktop and tablet size (our overflow checks had missed it). |
| B2 | Blocker | "Blocks approval" shown next to an enabled Approve button, cleared by one checkbox; unsupported statements not individually confirmed | **Fixed.** Wording is now "Must be confirmed to approve" (the design is acknowledged override, not a hard block); every unsupported statement is a separate required confirmation, recorded in the approval note. |
| M1 | Major | The thread ends at an evidence card, not a document page; no thread on tablets | **Kept, by decision.** The card *is* the cited passage on paper with "Open in source" to the full page; drawing across a sheet on tablets would cover the answer. Recorded as a known limitation. |
| M2 | Major | The "no source" stub crossed into the inspector at 1280 | **Fixed.** Replaced by an inline "no source" marker in the answer text; the thread is drawn only for a real link. |
| M3 | Major | "Check what was left out" unreachable below 1280 px | **Fixed.** "Left out (N)" opens it as a sheet. |
| M4 | Major | Home generic: several pale-blue primary buttons, pagination for four items, raw path, count mismatch | **Partly fixed.** Dossier actions are secondary, so there is one primary action. The identical names were a test-data artefact. The path display and the 8-vs-9 count (the Vault counts a failed scanned import) are left as minor items. |
| M5 | Major | Draft status glyph looked like a loading spinner | **Fixed.** Ring with a centre dot; labels remain in titles and accessible names. |
| M6 | Major | A scanned PDF kept a green "Approved policy" chip | **Fixed.** Unusable files lead with "▲ Not usable as evidence". |
| M7 | Major | Phones opened Studio on the question list; Intake table cramped | **Partly fixed.** Phones open on the selected question. The Intake table on phones is unchanged (phones are a fallback, not a target). |
| M8 | Major | Search results that disagree are not flagged; terms not highlighted | **Not fixed this session.** Conflicts are flagged in Response Studio where answers are made; noted for the next session. |
| Minor | | Citation marker orphaned; off-palette file-type and answer-type colours; empty batch unexplained; "[ ]" hint wrapping; all-caps "ONLY" | **Fixed.** |
| Minor/Polish | | Vault excerpts are raw metadata; 1440 empty space; Delivery legend wrapping; native date-picker icons; small seal text; Studio footer stacking at 1024 | Recorded; not changed. |

## Round 2

The reviewer checked the round-1 fixes on new screenshots.

| ID | Round-2 status | Notes |
| --- | --- | --- |
| B1, B2, M2, M3, M6 | Resolved | Confirmed at 1280, 1024, 768 and 390 |
| M1 | Not resolved (accepted by design) | See round 1 |
| M4 | Partly resolved | Path display, pagination of four cards and the source count remain minor |
| M5 | Partly resolved | The ring-with-dot also marked "info" lines and activity rows. **Fixed after round 2:** info lines use an "i" marker and activity rows a neutral dot, so the glyph means only "draft". |
| M7 | Partly resolved | The phone Intake table is unchanged |
| M8 | Not resolved | Deferred (see round 1) |

**New Major found in round 2: the thread appeared to come from the wrong sentence.** When a claim ended mid-line, the lead ran along that line under the *next* statement, which reads as the opposite connection. **Fixed:** the thread now starts where the claim reaches the end of a line with nothing after it (every wrapped claim has such a point). Only a one-line claim followed by other text drops below the answer first. While checking this, a related defect was found and fixed: for a passage holding several statements, the verdict ladder showed the first check against that source rather than the one that decided the verdict, so a supported claim could display failing tiles.

**New Minors in round 2.** The 390 px navigation strip gave no sign that it scrolls: fixed with an edge fade. The 1024 px Studio footer stacked its buttons: partly fixed by putting the status on one row and using a smaller seal; the buttons can still wrap.

The review stopped after two rounds, as planned. The remaining open items are listed above and in `docs/MVP-SCOPE.md`.

## Kept, per the reviewer

1. Documents as lit paper in the Vault, the Delivery preview and evidence cards.
2. The thread from a supported claim to the highlighted passage, with the Scope / Value / Affirmation / Commitment verdict tiles.
3. The approval dialog's "Approval records / It does not establish" pair and the text fingerprint.
4. Type roles: serif for document voice, grotesk for interface, mono for references.
5. The scanned-PDF state that says what happened and what to do next.

## Verified by tests, not by eye

- No document scrolling and no clipped containers at 1920×1080, 1440×900, 1366×768, 1280×760, 1280×720, 1024×768 and 768×1024; no sideways scroll at 390 and 320 px.
- No overlapping header items at any of those sizes.
- axe (WCAG 2.0/2.1 A and AA, serious and critical) clean at 1440 and 1024 on every screen, in Chromium and WebKit.
- Reduced motion disables decorative animation.
- Firefox could not be launched on this machine (one bounded attempt); Safari with VoiceOver was not tested.

## Round 3 (Session 03, populated product)

The same independent-reviewer setup as before: a separate agent that saw only the design documents and ten new screenshots of the fictional sample (`docs/screenshots/session-03/`), at 1440, 1024 and 390 px.

**Verdict (condensed):** the populated screens, namely the claim thread, the evidence-bench conflict, the side-by-side disagreements in search and the paper package, read as an evidence workstation and not a generic dashboard. What the client asks, what Attest proposes and which evidence supports it are clear. What remains uncertain and what the person must decide were undermined by counts, scope labels and an enabled Approve button.

| ID | Severity | Finding | Action |
| --- | --- | --- | --- |
| B1 | Blocker | Approve was enabled on a draft that only asks for confirmation (a conflict note) | **Fixed.** Such drafts cannot be approved: the server refuses (`not_an_answer`), and Studio shows "Write the answer" instead. The evaluation harness checks this. |
| M1 | Major | The privacy pill said "Connected · model" while no key was set | **Fixed.** It reads "Connected mode, not ready (no key)" until a request could be sent. |
| M2 | Major | Conflicts were invisible in the counts (0 blocked; Delivery "Needs evidence 0") | **Fixed.** A draft with insufficient or conflicting evidence is filed as "needs evidence", so it counts as blocked everywhere. |
| M3 | Major | "Scope not stated" next to "✓ Applies to the asked scope" | **Fixed.** When neither side states a scope, the tile says so ("treated as the whole company"). |
| M4 | Major | The evidence draft repeated a fact, and markers sat after the full stop | **Fixed.** A fact quoted by two sources becomes one sentence with both citations, and markers go before the full stop. |
| M5 | Major | At 1024 px, secondary draft actions sit under the footer and the footer stacks | **Partly fixed.** The answer actions moved above the warnings (Edit answer is always reachable; a browser test checks it). The footer still wraps at 1024 px. |
| Minors | | Developer method text; "1 sources"; drafts filling the delivery progress bar | **Fixed.** The method text is in a "How this was checked" disclosure, the plural is fixed, and drafts no longer fill the bar. |
| Minors (open) | | Query terms not highlighted in search; two search fields while the panel is open; vault excerpts show raw metadata; hollow circles instead of the specified hollow squares in coverage; phone cards nested; out-of-palette answer-type colours; "structured check · ok" jargon | Recorded; not changed. |

**Kept, per the reviewer:** the claim-to-passage thread with the four checks; the evidence-bench conflict with "What to ask for"; the side-by-side value cards in search; the sparse-workspace steps and topic coverage; the Delivery paper preview; the Settings step strip that separates configuration from permission.

**Not re-reviewed:** the fixes above were checked with the browser tests and our own screenshots, but the final visual version was **not** independently re-reviewed.

## Round 4 (Session 04, interaction refinement)

Session 04 did not change the visual identity (tokens, type, paper, thread, seal). It changed interaction, wording and hierarchy; see `design-system/MASTER.md` → *Interaction model*. Two independent review agents audited the Session 03 build (four personas, `docs/UX-FRICTION-AUDIT.md`), and a separate agent reviewed the finished build in the running app, followed by a repeat review after its findings were fixed.

**What the final review said worked:** conflict resolution on the evidence card with Undo, refusal of confirmation-only drafts, approval bound to the exact wording, the approved-only export default, and no page-level scrolling at 1440, 1280 and 1024 px.

**What it found wrong** (all P0 and most P1 fixed; see the audit's R1–R16): one-click approval accepted undecided Yes/No answers, uncited "N/A" and Attest's own notes; the export check mislabelled included answers; batch drafting had disappeared; keyboard focus was lost after approving. The rule is now enforced by the server, not only by the button.

**Design items closed from round 3:** the 1024 px footer wrap (M5, now a status line above one action row with shortened labels and unchanged accessible names) and "structured check · ok" jargon (replaced by a plain next step; codes under *Technical detail*).

**Still open:** a statement can read "Not supported" while all four check tiles are green (the scope tile compares with the source, not the question); 1024 px is dense; drafts can include sentences about other plans or regions; query terms are not highlighted in search; phone cards remain nested.

**Verified by tests, not by eye:** no page scroll or clipping at seven sizes and in every empty state; no serious axe violations on populated screens at 1440 and 1024, first launch, every empty area, the import tray and the shortcut list. No claim of accessibility conformance is made.
