# Attest user guide

Attest helps you answer a client's security or RFP questionnaire from your company's own approved documents, and shows the evidence behind every sentence before you send anything. Start with the fictional sample company (Workspaces → **Open the sample company**) to try every step without your own documents.

## 1. Workspaces

A workspace holds one company's knowledge, its questionnaires and their answers. Set the reviewer name (used on approvals) and, if the company sells several products, tiers or regions, list them in **Settings → Workspace**: Attest uses them to tell which statement applies to whom.

## 2. Knowledge vault: add what the company already knows

**Import sources** and choose each document's authority:

| Authority | Can it prove an answer? |
| --- | --- |
| Approved policy / Approved specification | Yes, while current (no review date in the past) |
| Past approved answer | No: shown as history, never as proof |
| Unreviewed (marketing, drafts) | No |
| Superseded | No, and excluded from search by default |

Add effective and review dates. A document past its review date stops counting as proof until you replace it. Replacing a document keeps its history and marks affected approvals for re-review.

A vault with only a few sources shows **next steps** and **topic coverage**: which routine questionnaire topics (encryption, access control, retention, backups, incidents, certifications, data location, availability) already have a statement in a current, approved source, and who usually owns the gaps.

**Search** finds passages and shows where results **disagree**: a *conflict* (two current approved sources, same customers), a *possible conflict* (scope, authority or a condition makes it unclear), a *scope difference* (different products, tiers or regions; both can be true) or a *superseded* source. Attest never picks a winner by rank.

Scanned (image-only) PDFs are detected and reported; Attest does not read them (no OCR).

## 3. Intake: read the client's questionnaire

Create a questionnaire (client, product, tier and region scope), then import the client's file (XLSX, DOCX, PDF, CSV or text). Attest lists every question with its section, answer type and exact location (sheet and cell, table row or page). The client's file is never changed.

Check the extraction: filter to *inferred*, *may be two questions* or *type unclear*; open a question to correct its text, type, scope or conditions; split, merge or reorder; and look at **Left out** for lines that were set aside. On a phone, questions are shown as cards with **Correct this question**.

## 4. Response Studio: answer with evidence

Pick a question. The evidence bench shows **what the knowledge vault says**: whether current evidence supports the question, the parts of a multi-part question that are and are not evidenced, conflicts, and a **What to ask for** request you can copy for the team that owns the missing answer.

Draft an answer:

- **Draft from evidence (no AI)** quotes the strongest current sources with citations, or says plainly that confirmation is needed.
- **Draft with AI** (optional) uses a local model or, in Connected mode, an OpenRouter model. For OpenRouter you see exactly what would be sent before anything leaves the computer.
- **Write it yourself**: cite sources as [1], [2] from the bench.

Select any sentence to see its proof: the thread to the cited passage and four checks (scope, value and unit, affirmation, commitment). Sentences without current, approved support are marked *no source* or *needs review*. A draft that only asks for confirmation is a note to your team; it cannot be approved.

## 5. Approve the exact wording

**Approve revision N** opens a dialog showing the text being approved and what approval does and does not establish. Each unsupported statement must be confirmed separately. Approval belongs to that revision's text fingerprint: editing creates a new, unapproved revision; changing a cited source marks the approval for re-review.

## 6. Delivery

See how many answers are approved, preview the response document, choose **Approved answers only** (others left blank and listed) or **Everything, marked DRAFT**, and export: a completed copy of the client's workbook, a response XLSX or DOCX, CSV, JSON, and an evidence appendix.

## 7. AI and privacy

**Private mode** (default) makes no external requests of any kind. To use OpenRouter:

1. Choose OpenRouter as the provider.
2. Save an API key (this session only, or the macOS Keychain). Create the key on openrouter.ai with a credit limit.
3. Enter an exact model id. In **free-only mode** (default) Attest checks the model's published prices before every request and sends nothing unless the model and every provider serving it are $0, and, with "zero data retention only" on, that a zero-retention endpoint exists.
4. Turn on **Connected mode** and accept the disclosure. This is the permission to send; steps 1–3 only configure.

Use **Test the connection** (fixed fictional text, no workspace data) and **Check key limits** (OpenRouter's own report). If a request is ever reported as costing money, Attest stops all requests and returns to Private mode until you clear it.

## 8. Backups

**Settings → Backups → Create**, then **Verify**. Backups contain your documents and database (never API keys). Restore into an empty folder with `node server/src/cli/backup.ts restore <file> <empty folder>`.
