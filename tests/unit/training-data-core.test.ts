import { describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
// @ts-ignore - plain ESM module under scripts/
import { gatePairs, assignSplit, normalizePair } from '../../scripts/training-data/core.mjs';

const clean = {
  instruction: 'Build a lesson on clipper maintenance for barber students',
  input: 'Course: Barber Apprenticeship',
  output: 'Step one: unplug the clipper. '.repeat(20),
  source_type: 'course_lesson',
  source_id: 'lesson-1',
  outcome_evidence: { course_id: 'c1' },
  created_at: '2026-12-01T00:00:00Z',
};

describe('training-data core gates', () => {
  it('keeps a clean, evidenced pair and assigns a stable split', () => {
    const { kept, rejected } = gatePairs([clean]);
    expect(rejected).toHaveLength(0);
    expect(kept).toHaveLength(1);
    expect(assignSplit(normalizePair(clean))).toBe(kept[0].split);
  });

  it('rejects a pair containing an email address', () => {
    const dirty = { ...clean, source_id: 'lesson-2', output: 'Contact someone@example.com. ' + 'x'.repeat(250) };
    const { kept, rejected } = gatePairs([dirty]);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('pii_detected');
  });

  it('rejects a pair containing a secret-shaped token', () => {
    // Owner ruling (Dec 27, 2026): the fixture must be realistic — a
    // randomly generated, correctly formatted, high-entropy key shape —
    // so the detector is proven against the real thing. It is generated
    // at runtime from crypto randomness: never issued by any provider,
    // never a real credential, and no key-shaped literal rests in the
    // repo for the credential scan to (correctly) block.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    const bytes = randomBytes(64);
    const syntheticKey = 'sk-proj-' + [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
    const dirty = { ...clean, source_id: 'lesson-3', output: `key = "${syntheticKey}" ` + 'x'.repeat(200) };
    const { kept, rejected } = gatePairs([dirty]);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('secret_detected');
    expect(rejected[0].detail).toBe('openai_style_key');
  });

  it('dedupes identical content', () => {
    const { kept, rejected } = gatePairs([clean, { ...clean, source_id: 'lesson-4' }]);
    expect(kept).toHaveLength(1);
    expect(rejected.some((r: any) => r.reason.startsWith('duplicate'))).toBe(true);
  });

  // Owner ruling (Dec 27 2026): published business contact emails are
  // whitelisted for the website_publication source only.
  const businessEmail = 'info@samplebusiness.com';
  const whitelistOptions = { publishedBusinessEmails: new Set([businessEmail]) };
  const pubPair = {
    instruction: 'Build and publish the website "Sample Business" (sample).',
    input: 'Site name: Sample Business\nSubdomain: sample',
    output:
      `{"contact": "${businessEmail}", "pages": ["home", "about", "services"]}` +
      ' Published site configuration content, kept whole for training. '.repeat(8),
    source_type: 'website_publication',
    source_id: 'site-1',
    outcome_evidence: { publication_id: 'site-1' },
    created_at: '2026-12-01T00:00:00Z',
  };

  it('keeps a website_publication pair whose only email is allowlisted', () => {
    const { kept, rejected } = gatePairs([pubPair], undefined, whitelistOptions);
    expect(rejected).toHaveLength(0);
    expect(kept).toHaveLength(1);
  });

  it('rejects the allowlisted email when it appears in another source', () => {
    const asLesson = { ...pubPair, source_type: 'course_lesson', source_id: 'lesson-x' };
    const { kept, rejected } = gatePairs([asLesson], undefined, whitelistOptions);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('pii_detected');
    expect(rejected[0].detail).toBe('email_address');
  });

  it('rejects a website_publication pair containing a non-allowlisted email', () => {
    const other = {
      ...pubPair,
      source_id: 'site-2',
      output: pubPair.output + ' Reach the owner at person@elsewheremail.com for details.',
    };
    const { kept, rejected } = gatePairs([other], undefined, whitelistOptions);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('pii_detected');
    expect(rejected[0].detail).toBe('email_address');
  });

  it('rejects an allowlisted publication pair that also contains a phone number', () => {
    const withPhone = {
      ...pubPair,
      source_id: 'site-3',
      output: pubPair.output + ' Call (317) 555-0142 to book.',
    };
    const { kept, rejected } = gatePairs([withPhone], undefined, whitelistOptions);
    expect(kept).toHaveLength(0);
    expect(rejected[0].reason).toBe('pii_detected');
    expect(rejected[0].detail).toBe('us_phone');
  });
});
