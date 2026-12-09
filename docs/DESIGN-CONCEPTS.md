# Session 02 design concepts

Three materially different concepts were rendered with fictional data: the "Quillmere Canvas" audit-log question. The HTML and screenshots are in `design/concepts-s02/`. The owner's brief asked for something significantly more distinctive than the Session 01 editorial review desk, and specifically not a rearrangement of three panels.

| Concept | Idea | Strengths | Problems |
| --- | --- | --- | --- |
| **A. Evidence Studio** | A dark investigation desk. Documents are lit paper sheets on a "source bench". Selecting a claim in the answer draws a **thread** to the exact passage on the page, and field-by-field verdicts sit under the claim. | The most original of the three. It makes the product's central promise visible: *why* an answer is supported, and where that support is. Documents look like documents, and evidence discoverability is immediate. | Threads need real DOM measurement and a text alternative. A dark surface has to be checked carefully for contrast. |
| B. Intelligence Desk | A light editorial manuscript with scholarly sidenotes holding the evidence. | Very readable. Familiar to bid writers. | Close to the Session 01 desk and to the common "cream + serif" look. The sidenote column is tight at 1280 px. It does not feel like a bespoke evidence tool. |
| C. Verification Chamber | One claim at a time in a focused triage chamber, with large verdict tiles and keyboard verbs (accept, flag, next). | Fast keyboard review. The field-by-field verdict tiles are very clear. | It forces claim-by-claim friction even for one-line answers, hides the full answer while you review, and makes drafting awkward. |

**Decision: A, Evidence Studio.** It is also enriched by C's verdict tiles, which become the claim inspector's "verification ladder", and by B's typographic discipline for answers.

Why B and C were rejected:
- **B** improves typography but not the interaction model. The owner explicitly found the Session 01 look too conventional.
- **C** makes a good inspector but a poor workspace. Most answers have one to three claims, and a triage chamber adds a step for each of them.

What A must do to be acceptable:
- Every thread corresponds to a real evidence link. Supported claims connect to the passage in `supportedBy`. Unsupported claims show a dashed stub that ends in "no source".
- Threads are decoration on top of a readable inspector that states the same relationships in text.
- The desk and the paper meet WCAG AA.
- At tablet widths the bench becomes a sheet.
- Motion is limited to the thread draw and the seal.
