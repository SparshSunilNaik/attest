import { describe, expect, it } from 'vitest';
import { inferType, questionConstraints, typeFromLabel } from '../src/intake/extract.ts';

describe('answer-type detection', () => {
  it.each([
    ['Attach your latest penetration test summary.', 'attachment'],
    ['Please provide a copy of your ISO certificate.', 'attachment'],
    ['How many employees do you have?', 'numeric'],
    ['What is the monthly fee for 100 users?', 'numeric'],
    ['Date of the latest external penetration test', 'date'],
    ['When was your disaster recovery plan last tested?', 'date'],
    ['Do you encrypt customer data at rest?', 'yes_no'],
    ['Briefly describe your incident response process.', 'long_text'],
    ['Which subprocessors will process our data?', 'long_text'],
    ['In which country is our data stored?', 'short_text'],
    ['Please state your registered company name.', 'short_text'],
  ])('%s → %s', (q, t) => expect(inferType(q).type).toBe(t));

  it('marks ambiguous cases instead of guessing silently', () => {
    const r = inferType('Do you support SSO and which identity providers?');
    expect(r.confidence).toBe('ambiguous');
    expect(r.alternatives.length).toBeGreaterThan(0);
  });

  it('reads yes/no-with-explanation and conditional questions', () => {
    expect(questionConstraints('Do you use subprocessors? If yes, list them.').explanationRequired).toBe(true);
    expect(questionConstraints('If you answered Yes to 4.2, describe the scope of the test.').conditionalOn).toBe('4.2');
    expect(questionConstraints('If yes to Q3, provide the certificate number.').conditionalOn).toBe('3');
  });

  it('maps column labels', () => {
    expect(typeFromLabel('File upload')).toBe('attachment');
    expect(typeFromLabel('Yes/No')).toBe('yes_no');
    expect(typeFromLabel('Narrative')).toBe('long_text');
  });
});
