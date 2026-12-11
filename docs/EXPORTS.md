# Export purposes (0.3.0-rc.3)

Every export has a purpose. The purpose decides what may appear in the file, and the server enforces it for every format; the Export screen only chooses it. The preview shows exactly what the chosen purpose will contain.

| Purpose | Who it is for | Contains | Never contains | Formats |
| --- | --- | --- | --- | --- |
| **Client submission** (default, recommended) | The client | The client's questions (ID, section, wording) and the **approved** answers. Unapproved questions read "No response provided." (blank cells in spreadsheets) | Drafts, review status, verification output, evidence quotes or document names, approver names, decision or question notes, exclusion reasons, DRAFT or INTERNAL labels | Completed copy of the client's workbook, DOCX, XLSX, CSV, JSON |
| **Evidence package** | A client who asked for proof | The client submission, plus **only the citations you tick** under *Select evidence* (document, location and the quoted passage). Nothing is ticked by default; only citations of approved answers can be chosen | Everything the client submission never contains; unselected citations; whole source documents | DOCX, XLSX, JSON |
| **Internal review package** | Your team | Every current answer (unapproved ones marked `[DRAFT – not approved]`), review status, evidence appendix, exclusions with reasons, approvals; the JSON holds the full record of revisions, evidence and decisions | — | All formats; files are prefixed `INTERNAL-` and marked INTERNAL throughout |

## Safeguards before a client or evidence export

- **Approved only.** An answer is included only when its current revision carries an unrevoked approval for exactly that text.
- **Names and edited question fields.** The company, questionnaire and client names, and any question ID, section or wording a person typed or edited in Attest, are checked for notes and placeholders with the same policy as answers. Certain cases ("Internal note: …", "TBD", "[insert …]") block the export until fixed; likely cases ("[Company Name]", "XX") need a tick confirming they are meant for the client. Wording that came from the client's own file is never flagged or changed.
- **Working labels.** In names and edited question fields, labels such as "Waiting on:", "Internal only", "Not for the client" or "Do not send" block the export; "DRAFT", "INTERNAL", "WIP" or "Pending review" need the tick.
- **Evidence packages** never offer or include a passage whose source has since been replaced or removed.
- **Company name.** A provisional "Untitled workspace" name must be replaced first.
- **Drop-down answer cells.** When the client's answer cell only accepts listed values (for example Yes, No, Partial), only the matching value is written ("Yes. Customer data is encrypted…" becomes "Yes"; "Partially" becomes "Partial") and the Export screen and History say which cells were reduced. An answer that does not begin with an allowed value is not written there; it is listed with the reason. Lists are read whether they hold literal values, point at cells (also on a hidden sheet), use a defined name, or are stored in Excel 2010+'s extension list; if a list cannot be read (for example INDIRECT), the answer is not written into that cell and the reason is listed. In the internal copy, an unapproved answer is not written into a drop-down cell, because it could not be marked DRAFT there.
- **Completed workbook fidelity.** The copy is built and checked in memory against the original: untouched cells, formulas, merged cells, data validation, styles, sheets and their visibility, every written answer, and every drop-down value written. If any check fails, no file is created, nothing is listed and nothing downloads; the screen explains what failed. Your answers and approvals are unchanged; try again, or choose the response document or workbook instead. The imported original is never written.

## Older exports

Exports made before 0.3.0-rc.3 are listed with their old policy: "approved only" files may include review columns, an evidence appendix and exclusion reasons, and "DRAFT" files are the equivalent of today's internal package. Do not send older "approved only" XLSX or DOCX files to a client without checking them.
