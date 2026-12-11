# Attest user guide

Attest helps you answer a client's security or RFP questionnaire from your company's own approved documents, and shows the evidence behind every sentence before you send anything. The work runs in four areas, in order: **Knowledge** (what the company knows) → **Questionnaire** (what the client asks) → **Answers** (drafted from evidence, approved by a person) → **Export** (what is sent). Start by dropping your files on the first screen, or try the fictional sample company first. Press `?` anywhere for keyboard shortcuts.

## 1. Workspaces

A workspace holds one company's knowledge, its questionnaires and their answers. **Start with your files** creates one (rename it in **Settings → Workspace**); **New empty workspace** asks only for the company name. If the company sells several products, tiers or regions, list them in Settings: Attest uses them to tell which statement applies to whom. Your name for approvals is asked the first time you approve.

**Resume** on the first screen returns to the workspace, questionnaire and question you were last working on.

## 2. Knowledge: add what the company already knows

**Import files** (or drop files anywhere in a workspace). Every file is listed with its own type; documents start as *Unreviewed* until you choose. **Use suggestions** fills in types guessed from file names (for example an older version of a file in the same batch is suggested as *Superseded*); check them before importing. Tick several rows to set their type together. A client questionnaire in the same batch is recognised and becomes a questionnaire. Types:

| Authority | Can it prove an answer? |
| --- | --- |
| Approved policy / Approved specification | Yes, while current (no review date in the past) |
| Past approved answer | No: shown as history, never as proof |
| Unreviewed (marketing, drafts) | No |
| Superseded | No, and excluded from search by default |

Add effective and review dates. A document past its review date stops counting as proof until you replace it. Replacing a document keeps its history and marks affected approvals for re-review.

A vault with only a few sources shows **next steps** and **topic coverage**: which routine questionnaire topics (encryption, access control, retention, backups, incidents, certifications, data location, availability) already have a statement in a current, approved source, and who usually owns the gaps.

**Search** (`/`) updates as you type. It finds passages and shows where results **disagree**: a *conflict* (two current approved sources, same customers), a *possible conflict* (scope, authority or a condition makes it unclear), a *scope difference* (different products, tiers or regions; both can be true) or a *superseded* source. Attest never picks a winner by rank.

Scanned (image-only) PDFs are detected and reported; Attest does not read them (no OCR).

## 3. Questionnaire: read the client's questionnaire

Import the client's file (XLSX, DOCX, PDF, CSV or text): Attest creates the questionnaire, named from the file; set the client, product, tier and region scope on it if they matter. Attest lists every question with its section, answer type and exact location (sheet and cell, table row or page). The client's file is never changed.

Check the extraction: filter to *inferred*, *may be two questions* or *type unclear*; open a question to correct its text, type, scope or conditions; split, merge or reorder; and look at **Left out** for lines that were set aside. On a phone, questions are shown as cards with **Correct this question**.

## 4. Answers: answer with evidence

The question list on the left groups questions: **Not started**, **Ready to review** (every statement backed by current evidence), **Missing evidence**, **Conflicting sources**, **Needs clarification** and **Approved**. Find a question by its ID or words (`/`), filter by section, and press `n` (or **Next unresolved**) to go to the next question that is not approved.

Pick a question. The evidence bench shows **what the knowledge vault says**: whether current evidence supports the question, the parts of a multi-part question that are and are not evidenced, conflicts, and a **What to ask for** request you can copy for the team that owns the missing answer. Record whom you asked (**Waiting on**); it shows in the question list. When two current sources conflict and one is out of date, mark it **superseded** from the conflict card (Undo is offered); an **Unreviewed** source can be reviewed from its evidence card.

Draft an answer:

- **Draft from evidence (no AI)** quotes the strongest current sources with citations, or says plainly that confirmation is needed.
- **Draft with AI** (optional) uses a local model or, in Connected mode, an OpenRouter model. For OpenRouter you see exactly what would be sent before anything leaves the computer.
- **Write it myself**: cite sources as [1], [2] from the bench. When the vault has no approved passage for the question, this is the main action.

What you type is kept on this computer until you save it, even if you open another question or close the app; it is restored with a notice and can be discarded. It is not a revision and cannot be approved until saved.

Select any sentence to see its proof: the thread to the cited passage, four checks (scope, value and unit, affirmation, commitment) and, in plain words, what to do if a check fails. Sentences without current, approved support are marked *no source* or *needs review*. A draft that only asks for confirmation is a note to your team; it cannot be approved.

## 5. Approve the exact wording

When every statement is backed by current evidence and nothing is waiting for confirmation, approve directly: **Approve revision N and next** approves that exact wording and opens the next unresolved question (**Approve only** stays). Otherwise **Review and approve revision N…** opens a dialog showing the text being approved and what approval does and does not establish; each unsupported or unchecked statement must be confirmed separately. Approval never happens automatically or in bulk. Approval belongs to that revision's text fingerprint: editing creates a new, unapproved revision; changing a cited source marks the approval for re-review.

## 6. Export

Choose who the export is for (details in `docs/EXPORTS.md`):

- **Client submission** (default): the client's questions and your approved answers only. **Download the completed workbook** puts them into a copy of the client's own file (or a response document when the questionnaire was not a workbook). Nothing internal is included: no statuses, evidence, approver names, notes or drafts; unapproved questions read "No response provided."
- **Evidence package**: the same, plus only the citations you tick under **Select evidence**. Nothing is ticked until you choose.
- **Internal review**: everything for your team (drafts marked, statuses, evidence, approvals), labelled INTERNAL.

Before a client or evidence export, Attest checks names and any question text you typed or edited for notes and placeholders; fix what it lists, or confirm that likely ones are meant for the client. If the completed workbook fails its integrity check, no file is created and the screen says why; your answers and approvals are unchanged.

## 7. AI and privacy

**Private mode** (default) makes no external requests of any kind. To use OpenRouter:

1. Choose OpenRouter as the provider.
2. Save an API key (this session only, or the macOS Keychain). Create the key on openrouter.ai with a credit limit.
3. Enter an exact model id. In **free-only mode** (default) Attest checks the model's published prices before every request and sends nothing unless the model and every provider serving it are $0, and, with "zero data retention only" on, that a zero-retention endpoint exists.
4. Turn on **Connected mode** and accept the disclosure. This is the permission to send; steps 1–3 only configure.

Use **Test the connection** (fixed fictional text, no workspace data) and **Check key limits** (OpenRouter's own report). If a request is ever reported as costing money, Attest stops all requests and returns to Private mode until you clear it.

## 8. Backups

**Settings → Backups → Create**, then **Verify**. Backups contain your documents and database (never API keys). Restore into an empty folder with `node server/src/cli/backup.ts restore <file> <empty folder>`.
