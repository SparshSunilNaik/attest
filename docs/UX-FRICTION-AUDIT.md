# UX friction audit (Session 04)

**Sources.** Four independent review personas run as two separate review agents against the Session 03 build (`fd1eb9c`) on isolated fictional data: **A** first-time user, **B** experienced reviewer on a 120-question questionnaire, **C** compliance lead (approval integrity), **D** keyboard and assistive-technology user. Their findings are merged here with the developer's scripted walkthrough notes ([UX-BASELINE.md](UX-BASELINE.md)). Duplicates were merged and the higher severity kept. These are expert walkthroughs and scripted measurements, **not research with real users**.

**Severity.** P0: can cause a wrong or unapproved answer to be sent, or loses work. P1: blocks or seriously slows a core task. P2: avoidable effort or confusion. P3: polish.

**Status** refers to the Session 04 release candidate (`0.3.0-rc.2`). *Fixed* means the acceptance criterion is checked by a test or by a measured walkthrough named in the row.

## P0

### F1 Confirmation-only drafts could be approved (A1, C)
- **Journey:** J11, J14. **Repro:** draft a question whose sources conflict; the evidence-only draft reads "Confirmation needed: …; that is not current, approved evidence." It splits into a request and an unsupported remark, which escaped the placeholder rule, so "Approve revision" was offered.
- **Why:** a note to the team could be approved and exported to a client as an answer.
- **Proposal:** a leading confirmation request with no supported statement is a placeholder; enforce on the server (decision endpoint) and in the UI.
- **Safety:** strengthens approval integrity; no threshold changed.
- **Acceptance:** the decision endpoint refuses it (`not_an_answer`); the UI offers "Write the answer" instead of approval; unit tests cover all-abstention, request-plus-remark, and real answers that also ask something.
- **Status:** fixed (`0cbd073`, `web/src/lib/session04.test.ts`).

### F2 Typed answers lost on leaving the question or reloading (B2, J8, J17)
- **Repro:** Write it myself → type → open another question, or reload → the text is gone.
- **Why:** lost work; users learn to distrust the editor.
- **Proposal:** keep the unsaved text on this device as it is typed; restore it, say so, and offer Discard. Never save or approve it implicitly.
- **Safety:** the kept text is not a revision; it is checked and approvable only after Save.
- **Acceptance:** e2e "an answer being typed survives leaving the question and reloading, and Resume returns to it"; J17 ends with the text restored.
- **Status:** fixed (`0729a92`; a restore bug for unanswered questions found by the final walkthrough was fixed in `810ac7d`).

## P1

### F3 The approval dialog opens every time; no approve-and-next (B1, J14)
- **Why:** on a 120-question questionnaire the same confirmation is repeated for answers that have nothing to acknowledge.
- **Proposal:** approve inline when every statement is backed by current evidence, nothing is to be confirmed and there are no blockers, with "Approve and next" and "Approve only". Everything else still goes through the dialog with per-item acknowledgement.
- **Safety:** the exact revision and text hash are still sent; the server still refuses placeholders and unacknowledged blockers; a reviewer name is still required. No bulk approval.
- **Acceptance:** e2e workflow: a clean revision is approved with no dialog; a revision with an unsupported sentence shows no inline approve and requires the dialog with checkboxes. Reviewer session: 10 dialogs → 0 for the same 10 approvals.
- **Status:** fixed (`0729a92`, `4d00370`).

### F4 No question search or jump in 120 questions (B, J15)
- **Proposal:** find by ID or words (`/`), section filter, "Next unresolved" (`n`).
- **Acceptance:** J15 9 → 2 interactions. **Status:** fixed.

### F5 No review by exception (B, C)
- **Proposal:** a queue grouped from stored state only: Not started, Ready to review, Missing evidence, Conflicting sources, Needs clarification, Approved; counts per group; no confidence scores.
- **Safety:** derived from support state, blockers, confirmation-only and scope flags; nothing invented. **Acceptance:** unit tests for every bucket. **Status:** fixed.

### F6 Bulk import classifies one authority per dialog (A, B, J4)
- **Proposal:** one import list, a type per file; Unreviewed by default; file-name suggestions shown and applied only on request; older versions in the same batch suggested as superseded; select rows and set their type together.
- **Safety:** no file becomes evidence without an explicit choice. Suggestions match 13 of 22 pack files, 0 wrong; the other 9 get no suggestion and stay Unreviewed.
- **Acceptance:** J4 24 → 14 interactions, 5 → 1 dialogs, 22 of 22 documents end with their intended authority. **Status:** fixed.

### F7 Resolving a conflict means leaving the question (A, B, J11)
- **Proposal:** on the conflict card, "This source is out of date…" → inline confirmation that states the consequences → Mark superseded (Undo in the toast) → redraft.
- **Safety:** explicit per source; never inferred from dates or rank; superseding withdraws approvals that cite it (existing server rule).
- **Acceptance:** J11 10 → 5 interactions, 3 → 0 screen changes, 1 → 0 dialogs. **Status:** fixed.

### F8 Unreviewed sources give no route to review (A, C)
- **Proposal:** "Review this source…" on Unreviewed evidence cards with an explicit type choice and Undo. **Status:** fixed (`4d00370`).

### F9 "Draft from evidence" is a dead end when there is no evidence (A)
- **Proposal:** when the vault has no approved passage, lead with "Write it myself", say why, and keep "Draft from evidence anyway". **Acceptance:** e2e layout test asserts the primary action on the sample's first question. **Status:** fixed.

### F10 Technical language in checks (A, C, J12)
- **Repro:** "structured check · ok", `certification_unsupported`, `lexical_only`.
- **Proposal:** a plain sentence per check outcome saying what to do; codes under "Technical detail". **Status:** fixed.

### F11 Status labels overlap and counts disagree (A, C)
- **Repro:** the Studio said "0 of 2 statements supported" while the dialog said "1 of 2".
- **Proposal:** one summary function for both places (backed / needs judgement / without a source / requests). **Status:** fixed; unit-tested.

### F12 Expert follow-ups are not tracked (B)
- **Proposal:** record who was asked and when ("Waiting on"), shown in the question list; stored in the question's notes, so it survives restarts. **Status:** fixed (minimal: one line, no reminders or due dates).

### F13 Question map is colour-only with tiny targets (D)
- **Status:** partly fixed. Ticks now carry the queue group in their accessible name and tooltip and the list beside them is the primary target; ticks are still 8 px and colour-coded. Deferred: a larger map mode.

### F14 Disabled buttons give no reason (A, D)
- **Status:** partly fixed. Approval is no longer a disabled button: the footer shows why ("Only asks for confirmation…", the reviewer-name field, or "Review and approve…"). Other disabled controls (Save with empty text, Import with no files) are unchanged.

## P2

### F15 Setup asks for too much before any value (A, J1, J2, J6)
- **Proposal:** start from files (a workspace is created with a provisional name), or a new empty workspace with only the company name; reviewer name at first approval; questionnaires created from their file.
- **Acceptance:** J2 3 → 2, J6 6 → 5 interactions (J14 rises 2 → 3 because the name is now entered there, once). **Status:** fixed.

### F16 Stale toasts follow across screens (A)
- **Status:** fixed: plain confirmations clear when the area changes; errors and toasts with Undo stay. A first version also cleared them when moving between questions, which hid the approval confirmation after "Approve and next"; found by the reviewer-session measurement and fixed (`d40be76`).

### F17 Context lost after search, restart or interruption (A, B, J5, J20)
- **Status:** fixed: "Resume" on Home returns to the last workspace, area, questionnaire and question (ids only, this browser). Search is live, so the query and results persist while reading.

### F18 AI settings overload (A, J18)
- **Status:** partly fixed: advanced limits and the embedding model sit behind disclosures. J18 still takes 8 interactions; the Connected-mode confirmation is a deliberate privacy gate and was kept.

### F19 Area names describe the software, not the work (A)
- **Status:** fixed: Knowledge, Questionnaire, Answers, Export, with progress hints.

### F20 Export needs a tab switch and a format choice (A, J16)
- **Status:** fixed: "Download the completed workbook" (or the response document when the questionnaire was not a workbook) on the Export screen; exclusions grouped by reason. J16 3 → 2.

## P3

### F21 Duplicate start buttons; data path and permissions on Home (A)
- **Status:** partly fixed: Home shows "Everything stays on this computer" with the path in a tooltip; the workspace card's "Continue…" and "Resume" can both appear (kept: they lead to different places when the last place is another workspace).

### F22 Answers footer wraps at 1024 px (design audit)
- **Status:** fixed: status line above one action row, shorter labels when the column is narrow (accessible names unchanged). Checked by the layout test at seven sizes and by screenshots.

## Not changed, on purpose

- Evidence thresholds, verification rules and expected evaluation outcomes: unchanged (evaluation gates in the checkpoint register).
- No automatic or bulk approval; no approval while editing; confirmation-only drafts never approvable.
- Connected mode still needs its explicit confirmation.
