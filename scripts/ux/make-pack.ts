// Fictional "Larkspur Analytics" pack for usability walkthroughs (Session 04): 22 knowledge documents and a
// 120-question questionnaire in four sections, with tiers, regions, a genuine conflict and a superseded policy.
//   node scripts/ux/make-pack.ts [outDir]     (default .data/ux-pack/larkspur, git-ignored)
// Deterministic; entirely invented organisation, products and figures.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ExcelJS from 'exceljs';

const OUT = resolve(process.argv[2] ?? '.data/ux-pack/larkspur');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'knowledge'), { recursive: true });

type Doc = { file: string; authority: string; body: string[] };
const doc = (file: string, authority: string, title: string, ...sections: [string, string[]][]): Doc => ({
  file, authority, body: [`# ${title}`, '', ...sections.flatMap(([h, lines]) => [`## ${h}`, '', ...lines, ''])],
});
const DOCS: Doc[] = [
  doc('information-security-policy.md', 'approved_policy', 'Larkspur Analytics - Information Security Policy', ['Encryption', ['Customer data is encrypted at rest with AES-256.', 'Data in transit is protected with TLS 1.2 or higher.']], ['Access control', ['Multi-factor authentication is mandatory for all administrative access.', 'Privileged access is reviewed every quarter.']]),
  doc('data-retention-policy-v4.md', 'approved_policy', 'Larkspur Analytics - Data Retention Policy v4', ['Customer data', ['Customer data is deleted 30 days after contract termination.', 'Starter plan customers have audit logs retained for 30 days.', 'Enterprise plan customers have audit logs retained for 365 days.']]),
  doc('data-retention-policy-v3.md', 'superseded', 'Larkspur Analytics - Data Retention Policy v3 (2024)', ['Customer data', ['Customer data is deleted 90 days after contract termination.']]),
  doc('hosting-and-residency.md', 'approved_spec', 'Larkspur Analytics - Hosting and Data Residency', ['Regions', ['EU customer data is hosted in Frankfurt.', 'US customer data is hosted in Oregon.', 'Customers choose the EU or US region when a workspace is created.']]),
  doc('incident-response-policy.md', 'approved_policy', 'Larkspur Analytics - Incident Response Policy', ['Notification', ['Customers are notified of a confirmed security incident within 72 hours.']]),
  doc('customer-terms-security-schedule.md', 'approved_spec', 'Larkspur Analytics - Customer Terms, Security Schedule', ['Notification', ['Customers are notified of a confirmed security incident within 48 hours.']]),
  doc('business-continuity-plan.md', 'approved_policy', 'Larkspur Analytics - Business Continuity Plan', ['Recovery objectives', ['Recovery time objective (RTO): 8 hours.', 'Recovery point objective (RPO): 1 hour.']], ['Backups', ['Production databases are backed up every 4 hours.', 'Backups are retained for 35 days.']]),
  doc('access-control-standard.md', 'approved_policy', 'Larkspur Analytics - Access Control Standard', ['Passwords', ['User passwords must be at least 14 characters long.']], ['Single sign-on', ['SAML single sign-on is available on the Team and Enterprise plans.', 'SCIM user provisioning is available on the Enterprise plan only.']]),
  doc('vulnerability-management.md', 'approved_policy', 'Larkspur Analytics - Vulnerability Management', ['Remediation', ['Critical vulnerabilities are remediated within 7 days.', 'High vulnerabilities are remediated within 30 days.']], ['Testing', ['An independent penetration test is performed once a year.']]),
  doc('assurance-statement.md', 'approved_policy', 'Larkspur Analytics - Assurance Statement', ['Certifications', ['Larkspur Analytics is ISO 27001 certified.', 'A SOC 2 Type I report was completed in 2026; the SOC 2 Type II audit is in progress.']]),
  doc('subprocessor-list.md', 'approved_spec', 'Larkspur Analytics - Subprocessors', ['Subprocessors', ['Subprocessor: Northmere Cloud | Service: Infrastructure hosting | Location: Frankfurt and Oregon', 'Subprocessor: Quillon Mail | Service: Transactional email | Location: Ireland']]),
  doc('logging-and-monitoring.md', 'approved_policy', 'Larkspur Analytics - Logging and Monitoring', ['Monitoring', ['Security events are forwarded to a SIEM and reviewed every day.', 'Security event logs are retained for 13 months.']]),
  doc('secure-development.md', 'approved_policy', 'Larkspur Analytics - Secure Development', ['Practices', ['All code changes require peer review before release.', 'Dependencies are scanned for known vulnerabilities on every build.']]),
  doc('privacy-notice-summary.md', 'approved_policy', 'Larkspur Analytics - Privacy Summary', ['Roles', ['Larkspur Analytics acts as a processor for customer data.', 'Data subject requests are answered within 30 days.']]),
  doc('support-plans.md', 'approved_spec', 'Larkspur Analytics - Support Plans', ['Coverage', ['Enterprise plan customers receive 24x7 support.', 'Starter and Team plan customers receive support during business hours, Monday to Friday.']], ['Response', ['Priority 1 tickets on the Enterprise plan receive a response within 1 hour.']]),
  doc('service-level-agreement.md', 'approved_spec', 'Larkspur Analytics - Service Level Agreement', ['Availability', ['Enterprise plan: 99.9% monthly uptime SLA with service credits.', 'Starter and Team plans: 99.5% monthly uptime target, no service credits.']]),
  doc('encryption-key-management.md', 'approved_policy', 'Larkspur Analytics - Key Management', ['Keys', ['Customer-managed encryption keys are available as a paid add-on for the Enterprise plan.', 'Data encryption keys are rotated every 12 months.']]),
  doc('hr-security.md', 'approved_policy', 'Larkspur Analytics - People Security', ['Staff', ['All staff complete security awareness training every year.', 'Background checks are performed for all employees before they start.']]),
  doc('physical-security.md', 'approved_policy', 'Larkspur Analytics - Physical Security', ['Facilities', ['Larkspur Analytics has no data centres of its own; hosting is provided by Northmere Cloud.']]),
  doc('ai-features-faq.md', 'unreviewed', 'Larkspur Analytics - AI Features FAQ (marketing draft)', ['Claims', ['Larkspur is SOC 2 Type II certified and trusted by leading banks.']]),
  doc('approved-answers-2025.md', 'approved_response', 'Larkspur Analytics - Approved Answers 2025', ['Library', ['Question: How long is customer data retained after termination? Answer: 90 days.']]),
  doc('company-profile.md', 'approved_spec', 'Larkspur Analytics - Company Profile', ['Company', ['Larkspur Analytics Ltd is a fictional analytics platform company founded in 2017.', 'Larkspur Analytics employs 140 people.', 'Products: Larkspur Insight and Larkspur Pipelines.']]),
];
for (const d of DOCS) writeFileSync(join(OUT, 'knowledge', d.file), d.body.join('\n'));
writeFileSync(join(OUT, 'authorities.json'), JSON.stringify(Object.fromEntries(DOCS.map((d) => [d.file, d.authority])), null, 2));

const BASE: [string, string][] = [
  ['Is customer data encrypted at rest?', 'Yes/No'], ['Which TLS version protects data in transit?', 'Text'], ['Is multi-factor authentication enforced for administrators?', 'Yes/No'],
  ['How often is privileged access reviewed?', 'Text'], ['How many days after termination is customer data deleted?', 'Number'], ['How long are audit logs retained on the Starter plan?', 'Text'],
  ['How long are audit logs retained on the Enterprise plan?', 'Text'], ['Where is EU customer data hosted?', 'Text'], ['Where is US customer data hosted?', 'Text'],
  ['Within how many hours are customers notified of a security incident?', 'Number'], ['What is your recovery time objective?', 'Text'], ['What is your recovery point objective?', 'Text'],
  ['How often are production backups taken and how long are they retained?', 'Text'], ['What is the minimum password length?', 'Number'], ['Is SAML single sign-on available on the Starter plan?', 'Yes/No'],
  ['Is SCIM provisioning available on the Team plan?', 'Yes/No'], ['How quickly are critical vulnerabilities remediated?', 'Text'], ['How often is an independent penetration test performed?', 'Text'],
  ['Are you ISO 27001 certified?', 'Yes/No'], ['Are you SOC 2 Type II certified?', 'Yes/No'], ['List your subprocessors and their locations.', 'Text'],
  ['How long are security event logs retained?', 'Text'], ['Do all code changes require peer review?', 'Yes/No'], ['Do you act as a processor or controller for customer data?', 'Text'],
  ['Do Enterprise customers receive 24x7 support?', 'Yes/No'], ['What uptime do you commit to on the Team plan?', 'Text'], ['Are customer-managed encryption keys available on the Team plan?', 'Yes/No'],
  ['How often are data encryption keys rotated?', 'Text'], ['Do all staff complete annual security training?', 'Yes/No'], ['Do you operate your own data centres?', 'Yes/No'],
];
const SECTIONS = ['A - Security controls', 'B - Data protection', 'C - Resilience and operations', 'D - Commercial and support'];
const wb = new ExcelJS.Workbook();
wb.created = new Date('2026-12-01T00:00:00Z');
const ws = wb.addWorksheet('Questionnaire');
ws.columns = [{ header: 'ID', key: 'id', width: 8 }, { header: 'Question', key: 'q', width: 80 }, { header: 'Response', key: 'a', width: 50 }, { header: 'Answer type', key: 't', width: 14 }];
ws.getRow(1).font = { bold: true };
let row = 2;
SECTIONS.forEach((section, si) => {
  ws.getCell(`A${row}`).value = `Section ${section}`;
  ws.mergeCells(`A${row}:D${row}`);
  ws.getCell(`A${row}`).font = { bold: true };
  row++;
  BASE.forEach(([q, t], i) => {
    const variant = si === 0 ? q : si === 1 ? q.replace('?', ' for the Larkspur Insight product?') : si === 2 ? q.replace('?', ' (please answer for the EU region)?') : q.replace('?', ' Please explain.');
    ws.getCell(`A${row}`).value = `${String.fromCharCode(65 + si)}.${i + 1}`;
    ws.getCell(`B${row}`).value = variant;
    ws.getCell(`D${row}`).value = t;
    if (t === 'Yes/No') ws.getCell(`C${row}`).dataValidation = { type: 'list', allowBlank: true, formulae: ['"Yes,No,Partial"'] };
    row++;
  });
});
await wb.xlsx.writeFile(join(OUT, 'larkspur-120-question-security-review.xlsx'));
console.log(`Pack written to ${OUT}: ${DOCS.length} documents, ${SECTIONS.length * BASE.length} questions`);
