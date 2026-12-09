# Competitor Landscape

Research date: 2026-12-09. Scope: Loopio, Responsive (formerly RFPIO), Conveyor, Vanta Questionnaire Automation, Inventive AI, AutoRFP.ai.

## How to read this document

- Everything a vendor says about its own product is a **vendor claim**. Accuracy percentages, speed gains and win-rate figures are reported by vendors with no published methodology. None were independently verified here.
- "Not found" means the official pages I could reach did not say. It does not mean the feature is missing.
- Prices appear only where a page showed them publicly on 2026-12-09. Third-party price estimates are labelled as such and should not be relied on.
- No vendor was contacted and no account, trial or demo was requested. Nothing here comes from hands-on use.
- **Loopio's marketing site (loopio.com) did not load.** Both the fetch tool and a plain HTTP request got an empty bot-challenge page (HTTP 202). The Loopio section therefore rests on Loopio's public help centre (support.loopio.com) and third-party listings, and is less complete than the others.

---

## 1. Loopio

- **Positioning:** Long-established response-management platform built around a curated content library ("single source of truth"). Third-party listings describe it as built for mid-market and enterprise companies (Capterra FAQ). Its own figure of "1,700+ companies" is a vendor claim seen via search snippets and Capterra.
- **Target customer:** Proposal/bid teams, sales, and security reviewers at mid-market and enterprise companies, mainly in SaaS, technology, financial services, healthcare and business services (Capterra).
- **Core workflow:** Import a source document (Word, Excel or PDF) into a Project. "Magic" does a first pass, filling unassigned, unanswered entries with Library content. Entries are assigned to SMEs, then reviewed and marked complete. The project is exported to Word, Excel, HTML or back into the source document format (help centre dictionary).
- **AI approach (as claimed):** "Magic" does library matching. A separate generative AI "Get Answer" feature retrieves up to 10 top Library entries and drafts an answer from them. The help centre says it searches only the customer's library, not the web. Generative AI is "available on select accounts only" and admins can opt in or out at account and user level. The model and provider are not named.
- **Knowledge approach:** A Q&A-pair Library organised into Stacks, Categories and Subcategories, with permissions per Stack. Each entry has a Freshness Score that starts at 100% and decays until the entry is reviewed. Scheduled Review Cycles can be set per category or per entry. Generated answers are not learned automatically: a user must save them to the Library.
- **Citation/evidence (as claimed):** Search snippets of Loopio marketing say "every statement in Loopio includes linked citations" and that users can see which sources were used. **Unverified:** I could not load the marketing page, and the help-centre generative-AI FAQ does not mention citations.
- **Abstention:** The help centre says that when content is lacking, the feature "explicitly communicates that the answer cannot be generated."
- **Review/approval:** Each project entry has an assignee and a reviewer. The reviewer can edit, then "Mark as Complete", which locks the entry. Library content has its own scheduled review cycles. No separate "approver" role is defined in the help-centre dictionary.
- **Deployment:** Cloud SaaS. Capterra also lists "on-premise", which I could not confirm from any Loopio source. **Unverified.**
- **Pricing visibility:** Not publicly listed (quote only). Third-party estimates run from about $10k to over $50k per year (vendor-competitor blogs, Vendr-style aggregators). These are unverified, and several come from competitors.
- **Does well:** A mature library with freshness decay and scheduled review cycles. Export back to the source format. Help-centre documentation is clear about the limits of its generative AI. Highly rated on review sites (Capterra 4.6/5, 75 reviews).
- **Likely gaps for a small customer:** Quote-only enterprise pricing. Setup and library curation take real effort (a recurring con in reviews). Reviews describe matching quality as "hit or miss" and report formatting loss on export. It is cloud-only for practical purposes.

## 2. Responsive (formerly RFPIO)

- **Positioning:** Calls itself the leader in "Strategic Response Management" and "#1 AI RFP Software" (vendor claim, citing G2). It reports nearly 2,000 customers and 25+ Fortune 100 users (vendor claims). Its own homepage gives conflicting figures for library size and managed-opportunity value.
- **Target customer:** Bid/proposal managers, sales, InfoSec/IT, marketing, investor relations, and also "Small Businesses" as a listed segment. The pricing tiers lean towards teams with dedicated proposal operations.
- **Core workflow:** Response Projects for RFx, questionnaires and assessments, with Requirements Analysis, intake ("Request Projects"), LookUp, eSignature and a Trust Center as further products.
- **AI approach (as claimed):** "Responsive AI", with AI Assistant, AI Draft, Ask and "agents" described as "digital specialists" working alongside humans. Answers are "grounded" in "approved, centralized, and compliant content—not open internet sources." There is a "Quality Check" step for "inconsistencies or unsupported claims." Models and providers are not stated on the pages read.
- **Knowledge approach:** A central Content Library of Q&A pairs plus connected data sources. SMEs fill gaps that the scoring flags.
- **Citation/evidence (as claimed):** "Clear citations for each response." **TRACE Score** (help centre) rates AI answers 0–100 across Trustworthiness, Relevance, Accuracy, Completeness and Explainability, at 20 points each. The colour shows the weakest dimension, and a badge appears if any dimension is below 12. Documented limits: it applies only to rich-text answers generated from sourced content. **A manual edit disables the score.** It does not cover drop-downs or checkboxes. Its calculation method is not published.
- **Abstention:** Not addressed on the anti-hallucination FAQ page.
- **Review/approval:** "Structured review workflows" and assignments/tasks. No detailed approval semantics were found on the pages read.
- **Deployment:** Cloud SaaS. The Growth tier mentions "flexible hosting options" without detail.
- **Pricing visibility:** Partially public. **Emerging starts at $10,000** (unit not explicitly stated, presumably annual). Growth and Enterprise are by quote. Pricing is built from an annual platform fee plus user licences plus add-ons and services (pricing page, seen 2026-12-09).
- **Does well:** Breadth: intake, requirements analysis, a large integrations catalogue (vendor claim), and a published, documented per-answer quality signal with known limits.
- **Likely gaps for a small customer:** At least $10k per year plus seats and services. A broad, enterprise-oriented surface. The TRACE score says nothing about an answer once a human edits it. Cloud only.

## 3. Conveyor

- **Positioning:** "Customer trust" platform: AI for security reviews, security questionnaires and, since 2025, RFPs ("purpose-built AI for these high-stakes requests"). Named customers include Zapier, Atlassian, Carta and dbt Labs (vendor claims).
- **Target customer:** Security/compliance, presales and sales teams at software companies.
- **Core workflow:** Questionnaires arrive through Slack, a CRM, ticketing or Claude. An agent triages and answers them by your rules, tags reviewers and returns completed files. Portal questionnaires are completed through a browser extension. The board stages are Started, Ready for review and Approved. A hosted Trust Center deflects requests before they become questionnaires.
- **AI approach (as claimed):** "RAG engine" that "only pulls from your approved knowledge." It "learns from every completed questionnaire." The model provider was not found.
- **Knowledge approach:** An AI-managed library synced from drives, wikis, support sites, documents and past questionnaires. A "Knowledge Librarian" keeps it current, with conflict detection (a homepage graphic shows "17 conflicts detected") and flagging of outdated data. It syncs both ways with the Trust Center.
- **Citation/evidence (as claimed):** Each answer is "cited to its source documents." A confidence score "flags exactly which answers need human review." There is an audit trail of what was answered, what was sourced and who reviewed it.
- **Abstention:** Not described on the pages read.
- **Accuracy claims (vendor):** "95% AI accuracy out of the box", "98% questionnaire completion", "91% less time per review", with no published methodology. The page also claims "under 50%" accuracy for "legacy competitors", which is unsubstantiated.
- **Review/approval:** Human review of exceptions flagged by confidence, with Approved as a board stage. Approval semantics (for example, whether approval binds to a specific answer version) are not described.
- **Deployment:** Cloud SaaS (inferred from a web app, browser extension and hosted Trust Center; hosting details not stated).
- **Pricing visibility:** Not publicly listed. The pricing page shows "Enterprise: Custom", "priced on usage, not access", with no per-user fees. A comparison table has an unlabelled "Up to 15" column of unclear meaning.
- **Does well:** End-to-end automation of the security-review funnel, including deflection through a Trust Center and portal autofill. Strong focus on security questionnaires.
- **Likely gaps for a small customer:** Custom enterprise pricing. Value depends on volume and on integrations (Slack, CRM, ticketing) that a small team may not have. It is designed around automating approval of high-confidence answers rather than reviewing each one, which may not suit a team that wants to check every answer.

## 4. Vanta Questionnaire Automation

- **Positioning:** A security-questionnaire module inside, or alongside, Vanta's compliance automation (GRC) platform: "agentic workflows that automate questionnaires from start to finish." It cites an IDC figure of "81% faster completion" (vendor-commissioned claim).
- **Target customer:** Companies already using Vanta for SOC 2 or ISO compliance, from startups to enterprise. It is also sold standalone.
- **Core workflow:** Six stages: intake (Salesforce, Jira, Slack, Trust Center), AI first pass, delegation to owners, collaboration, final review and export in the original format or CSV, then reporting on time saved. It handles spreadsheets, documents, PDFs and portals (through an extension).
- **AI approach (as claimed):** Exact library matches are reused first. Otherwise "Vanta AI" drafts from previous answers and uploaded resources, with configurable tone and length. Vendor claims: answers "80% or more" of questions and AI answers are accepted "up to 95% of the time" (footnoted as varying by knowledge base).
- **Knowledge approach:** An answer library built from past questionnaires, uploaded documents and synced Vanta policies, with custom tags (product, region, industry). "Coverage insights" show topics with gaps or conflicts. A help-centre article mentions this, while the product page lists gap identification as "coming soon", so it is unclear which is current.
- **Citation/evidence (as claimed):** "Well-cited" responses. Clicking an answer shows "where it came from." The citation granularity (document versus passage) was not found.
- **Abstention:** Questions can be marked "Flagged" or "Needs answer" and must then be reviewed manually.
- **Review/approval:** Owners and approvers per stage. **There is a setting that automatically marks Vanta AI answers as Approved.** With it off, AI answers are Drafts that need manual approval (help centre, via search snippet). On completion, new or edited answers can be imported back into the library.
- **Deployment:** Cloud SaaS.
- **Pricing visibility:** No dollar prices. Questionnaire capacity is tied to tiers, and the two official pages disagree: the product page lists a base of 144 and Advanced 288 questionnaires per year, while the main pricing page lists Plus at 25 and Professional at 144 per year. Both are quote only.
- **Does well:** A tight fit for companies whose evidence (policies, controls, tests) already lives in Vanta. Trust Center plus questionnaire plus GRC in one vendor.
- **Likely gaps for a small customer:** Most valuable only if you already pay for Vanta. Annual questionnaire caps. Security questionnaires only, not general RFPs. Auto-approval can blur the line between AI output and human sign-off.

## 5. Inventive AI

- **Positioning:** "AI-first RFP and sales questionnaire response platform." A testimonial on the page contrasts it with "library-first" tools. It is expanding into a CRM "Sales Agent" (marked as coming soon or early access).
- **Target customer:** Bid/proposal, sales and solutions engineering, IT/security and marketing teams in technology, financial services, healthcare and professional services.
- **Core workflow:** Intake, a go/no-go agent, cited drafts from a "knowledge hub", routing of open items to experts, a compliance agent that checks forms, signatures and page limits, then submission.
- **AI approach (as claimed):** Drafts only from the customer's connected content: "Every AI response is cited and comes from our unified knowledge hub." It claims "hallucination-free responses" and "over 95% accuracy" (vendor claims, no methodology). It supports MCP for external AI clients.
- **Knowledge approach:** A unified hub synced from SharePoint, Google Drive, Notion, Confluence, Slack, Salesforce and Zendesk. An AI content manager surfaces conflicts as content changes.
- **Citation/evidence (as claimed):** "Every answer links to the exact passage it came from" (document names and page numbers are shown in examples). It gives a **0–100% confidence score** described as "how strongly your connected knowledge supports a given answer." **Contradiction checker:** conflicting sources are flagged "Pending Review" with each passage shown, for a reviewer to resolve before sign-off.
- **Abstention:** "Flags 'information unavailable' instead of guessing" and routes the question to the owning SME.
- **Review/approval:** Assign editors and reviewers, set deadlines, and tag an expert to "review it, approve it, and move on." Version binding of approvals is not described.
- **Deployment:** Cloud SaaS (not stated explicitly). It claims SOC 2 Type II, encryption, RBAC/Okta, and that customer content is "never used to train AI outside your account."
- **Pricing visibility:** Partially public. The pricing page (inventive.ai/inventive-ai-pricing, seen 2026-12-09) says RFP Automation "starts at **$830/month**, billed annually", usage-based by RFPs processed, with unlimited users. Some third-party and vendor blog sources cite "about $10,000/year", which is consistent with $830 × 12. The /pricing URL returned 404.
- **Does well:** Closest to Attest's evidence model among those reviewed: passage-level citations, an explicit support score, conflict surfacing and an "information unavailable" path.
- **Likely gaps for a small customer:** About $10k per year at minimum. Requires connecting cloud drives and sending content to a vendor cloud. Confidence scores and "hallucination-free" are unverified marketing claims. Approval is not documented as tied to an exact revision.

## 6. AutoRFP.ai

- **Positioning:** "The accuracy-first, AI-native, source-grounded platform for RFPs, security questionnaires, and DDQs", with "zero hallucination by design" (vendor claim). Brisbane-based. It differentiates mainly on **project-based pricing with unlimited users**.
- **Target customer:** Bid/proposal, sales/presales, security and due-diligence teams, notably SaaS, fintech and asset managers (DDQs). The pricing page says the Scale tier suits "sales or founder-led teams without a proposal writer."
- **Core workflow:** Import Excel, Word or PDF (or pull from 100+ portals through a browser extension), with go/no-go and gap analysis. Drafts come from approved content. Answers are assigned and reviewed, with multi-layer approval. Export goes to the buyer's Word or Excel template. Approved answers are saved back to the library.
- **AI approach (as claimed):** Writes "only from content your team has approved." It has Project Agent, Portal Agent, Q&A Agent (Slack/Teams), a Content Agent, and an MCP server for Claude, ChatGPT and Copilot.
- **Knowledge approach:** A library built from past responses plus daily sync from 15+ sources (Confluence, SharePoint, Drive, Notion). Owners and review schedules or expiry dates per answer, library or team. One Reviews & Tasks queue for expired or flagged content.
- **Citation/evidence (as claimed):** Each answer shows its sources and a "Trust Score" reflecting how well and how recently the sources support it (calculation not published). The Content Agent flags duplicates and disagreeing answers, and a draft that conflicts with approved content is flagged with the contradicting passage.
- **Abstention:** It "withholds the draft when evidence is missing". The question is marked "No Search Results" at zero trust and routed to a person (per AutoRFP's own comparison blog, a vendor source).
- **Review/approval:** Approvals can chain through up to three layers (user, team, user). Whether approval is bound to an exact revision is not described.
- **Deployment:** Cloud SaaS with US, EU or APAC hosting, SSO/SAML/SCIM, and claimed ISO 27001:2022 and SOC 2 Type II.
- **Pricing visibility:** **Public** (pricing page, seen 2026-12-09): Scale is **$833/mo ($9,996/yr) for up to 24 projects/yr**. Accelerate is **$1,299/mo ($15,588/yr) for up to 50 projects/yr**. Growth, Global and Enterprise are custom. There is a 12-month minimum term, a free 7-day proof of concept and a 30-day money-back guarantee with stated qualifying actions.
- **Note:** The homepage serves an agent and developer resource index to automated fetchers, so product details came from the pricing page, llms.txt and the vendor's own comparison blog.
- **Does well:** Transparent pricing, unlimited seats, an explicit abstention path, source ageing and conflict flagging. It is the most small-team-friendly commercial offering reviewed.
- **Likely gaps for a small customer:** Still about $10k per year with a 12-month commitment. Cloud-hosted. Value assumes a steady project volume. The "zero hallucination" claim is unverifiable.

---

## Comparison table

| | Loopio | Responsive | Conveyor | Vanta QA | Inventive AI | AutoRFP.ai | **Attest (planned)** |
|---|---|---|---|---|---|---|---|
| Primary focus | RFP + library | RFP/SRM suite | Security reviews (+RFP) | Security questionnaires | RFP + questionnaires | RFP, SecQ, DDQ | RFP/RFI/SecQ for small teams |
| Deployment | Cloud (on-prem listed by Capterra, unverified) | Cloud ("flexible hosting" on Growth) | Cloud (inferred) | Cloud | Cloud (inferred) | Cloud, US/EU/APAC | Local laptop |
| AI runs where | Vendor cloud (provider not named) | Vendor cloud | Vendor cloud | Vendor cloud | Vendor cloud | Vendor cloud | Local (Ollama) or none |
| Citations (claimed) | "Linked citations" (unverified) | Yes + TRACE score | Yes + confidence | "Well-cited"; click to see source | Passage-level + 0–100% support score | Sources + Trust Score | Passage-level evidence per claim |
| Conflict detection (claimed) | Not found | "Quality Check" for inconsistencies | Yes (library) | "Coverage insights" (gaps/conflicts) | Yes (contradiction checker) | Yes (Content Agent) | Planned, shown per answer |
| Abstains when unsupported (claimed) | Yes ("cannot be generated") | Not stated | Not stated | "Needs answer" / "Flagged" | Yes ("information unavailable") | Yes ("No Search Results") | Yes, by design |
| Approval tied to exact revision | Not described (Mark as Complete locks the entry) | Not described (edit voids score) | Not described | Not described; auto-approve option exists | Not described | Not described | Yes, by design |
| Trust Center | No (not found) | Yes | Yes | Yes | Not found | Not found | No |
| Integrations | Many (claimed) | "Broadest" (claimed) | Slack, CRM, ticketing, extension | Salesforce, Jira, Slack, extension | Drives, wikis, Slack, Salesforce, MCP | 15+ sources, CRMs, Slack/Teams, MCP | None |
| Public price | Not publicly listed | From $10,000 (Emerging) | Not publicly listed (custom, usage-based) | Not publicly listed | From $830/mo billed annually | $833/mo (24 projects/yr), $1,299/mo (50) | TBD |
| Seat model | Not public | Platform fee + user licences | No per-user fees (claimed) | Not public | Unlimited users | Unlimited users | No seats (planned) |
| Account required | Yes | Yes | Yes | Yes (Vanta) | Yes | Yes | No (planned) |

"Not described" means the official pages I read did not describe the feature. It does not mean the feature is absent.

---

## Where Attest could differentiate

1. **Local-first and privacy.** Every product reviewed is a cloud SaaS that ingests the customer's policies, architecture documents, pen-test summaries and past answers, and runs AI in the vendor's cloud. For a small consultancy handling client documents, or a SaaS company that does not want its SOC 2 report in another vendor's tenant, "nothing leaves this laptop" is a real and easily checked difference. Note that competitors answer this concern with certifications (SOC 2, ISO 27001) and no-training pledges, which many buyers accept.
2. **Evidence-state transparency.** Competitors show a single score per answer (TRACE, Trust Score, confidence %). Attest can show *per claim* whether it is supported, uncertain, conflicting or unsupported, with the passage behind each. Inventive and AutoRFP come closest. Responsive's documentation shows that its score is voided by a manual edit, which is exactly the moment a reviewer needs it.
3. **Approval of exact revisions.** None of the products reviewed documents that an approval is bound to a specific text revision and invalidated when the text changes. Loopio locks entries on "Mark as Complete". Vanta even offers auto-approval of AI answers. "This exact text was approved by a named person, at a known time, against this evidence" is a defensible and auditable position.
4. **Abstention instead of invention.** Several competitors now claim abstention (Loopio, Inventive, AutoRFP, and Vanta's "Needs answer"), so this is no longer unique. Attest's difference would have to be that abstention is the default and is visible in the export, not just in the UI.
5. **Low cost, no seat-based enterprise contract.** The lowest publicly visible commercial entry points are about $10k per year with an annual commitment (AutoRFP Scale, Inventive, Responsive Emerging). A team answering 5–15 questionnaires a year is poorly served by that price floor.
6. **No mandatory account.** Install and use without signing up, procurement or a vendor security review. That removes the irony of needing a vendor-risk assessment to buy a vendor-risk-questionnaire tool.

## Where Attest is weaker

- **No integrations.** There is no Slack, CRM, SharePoint, Confluence, Google Drive or portal autofill. Competitors pull questions from where they arrive and content from where it lives. Attest relies on manual import.
- **No collaboration.** A single user on a single machine. Real questionnaires often need input from security, legal and engineering. Competitors are built around assignment, routing and multi-reviewer workflows.
- **No Trust Center.** Conveyor, Vanta and Responsive reduce questionnaire volume by letting buyers self-serve. Attest only helps after a questionnaire arrives.
- **Unproven quality.** Competitors have thousands of customers and years of tuning, even though their accuracy figures are unverified. Attest has no customers, no benchmark and no track record. Local models (Ollama) are generally weaker than frontier cloud models at drafting and reasoning, and answer quality will depend on the user's hardware.
- **Single machine.** No sync, no backup service and no multi-device use. Losing the laptop means losing the library unless the user backs it up. There is no central admin or SSO.
- **No portal support.** Many security questionnaires now arrive through web portals. Competitors ship browser extensions for them.
- **No certifications or vendor maturity.** Larger buyers may still require a vendor assessment of the tool itself, even a local one, for example for software supply-chain reasons.
- **Thin content lifecycle.** Competitors have freshness decay, owners, review schedules and expiry. Attest would need its own equivalent to avoid answering from stale policies.

---

## Sources

All accessed 2026-12-09. "Vendor" means the source is the company's own site. Third-party sources marked "competitor" are published by one of the other vendors in this list.

**Loopio**
- https://loopio.com/ (FAILED: empty bot-challenge page)
- https://loopio.com/pricing/ (FAILED: empty)
- https://loopio.com/plans (FAILED: empty)
- https://loopio.com/platform/confident-answers/ (FAILED: empty; the citation claim is quoted from search-result snippets only, **unverified**)
- https://loopio.com/rfp-response-software/ (FAILED: empty)
- https://support.loopio.com/hc/en-us/articles/21952374791571-FAQ-Generative-AI (vendor help centre)
- https://support.loopio.com/hc/en-us/articles/4417065553171-Loopio-Dictionary (vendor help centre)
- https://support.loopio.com/hc/en-us/articles/360020468753-Can-I-Assign-a-Reviewer-for-a-Project-Entry (vendor help centre)
- https://www.capterra.com/p/133042/Loopio/ (third party; the on-premise listing is **unverified**)
- https://www.g2.com/products/loopio (FAILED: HTTP 403; review sentiment seen only in search snippets)
- Third-party price estimates were seen in search results only and not fetched: https://autorfp.ai/blog/loopio-pricing (competitor), https://www.inventive.ai/blog-posts/loopio-pricing (competitor), https://www.vendr.com/marketplace/loopio. **Unverified.**

**Responsive**
- https://www.responsive.io/ (vendor)
- https://www.responsive.io/pricing (vendor)
- https://www.responsive.io/faqs/ai-response-generation/how-does-responsive-prevent-ai-hallucination (vendor)
- https://help.responsive.io/en-US/responsive/article/EqGXTBno-using-responsives-trace-score (vendor help centre)
- https://www.responsive.io/products/responsive-ai (FAILED: HTTP 404)
- https://www.responsive.io/blog/introducing-trace-score (search snippet only)

**Conveyor**
- https://www.conveyor.com/ (vendor)
- https://www.conveyor.com/pricing (vendor)
- https://www.conveyor.com/products/security-questionnaire-automation (vendor)
- https://www.conveyor.com/questionnaire-automation (FAILED: HTTP 404)
- https://techcrunch.com/2023/10/11/conveyor-raises-12-5m-to-automate-security-reviews-using-llms (third party, search snippet only)
- https://techcrunch.com/2025/06/12/conveyor-uses-ai-to-automate-the-painful-process-of-vendor-security-reviews-and-rfps-with-ai (third party, search snippet only)

**Vanta**
- https://www.vanta.com/products/questionnaire-automation (vendor)
- https://www.vanta.com/pricing (vendor; first 100k characters read)
- https://help.vanta.com/en/articles/11345464-getting-started-with-questionnaire-automation (vendor help centre)
- https://help.vanta.com/en/articles/11345448-collaborating-on-questionnaires (search snippet only; the auto-approve setting and Draft/Flagged/Needs-answer statuses come from this snippet and are **not confirmed by a full fetch**)

**Inventive AI**
- https://www.inventive.ai/ (vendor)
- https://inventive.ai/inventive-ai-pricing (vendor)
- https://www.inventive.ai/features/response-generation (vendor)
- https://www.inventive.ai/pricing (FAILED: HTTP 404)
- https://www.inventive.ai/products/ai-rfp-software/features/contradiction-checker (search snippet only)
- https://www.g2.com/products/inventive-ai (search snippet only)

**AutoRFP.ai**
- https://www.autorfp.ai/ and https://autorfp.ai/ (vendor; served an agent/developer index, not product content)
- https://www.autorfp.ai/pricing (vendor)
- https://autorfp.ai/llms.txt (vendor)
- https://autorfp.ai/blog/autorfp-vs-inventive (vendor/competitor comparison; published 2026-08-17, updated 2026-11-24)
