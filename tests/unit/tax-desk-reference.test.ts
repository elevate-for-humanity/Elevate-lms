import { describe, it, expect } from 'vitest';
import {
  DESK_REFERENCE_CORPUS,
  deskReferenceForForm,
  searchDeskReference,
} from '@/lib/tax-software/desk-reference';

describe('preparer desk reference', () => {
  it('is built only from official irs.gov sources', () => {
    expect(DESK_REFERENCE_CORPUS.length).toBeGreaterThanOrEqual(24);
    for (const entry of DESK_REFERENCE_CORPUS) {
      expect(entry.url).toMatch(/^https:\/\/www\.irs\.gov\//);
      expect(entry.summary.length).toBeGreaterThan(40);
      expect(entry.forms.length).toBeGreaterThan(0);
    }
  });

  it('has unique ids and citations', () => {
    const ids = new Set(DESK_REFERENCE_CORPUS.map((e) => e.id));
    expect(ids.size).toBe(DESK_REFERENCE_CORPUS.length);
  });

  it('finds the Schedule C shelf for a business question', () => {
    const results = searchDeskReference('schedule c business expenses');
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((e) => e.forms.includes('SCHEDULE_C'))).toBe(true);
  });

  it('finds dependency rules for a dependents question', () => {
    expect(searchDeskReference('dependents standard deduction')[0]?.id).toBe('pub-501');
    const childResults = searchDeskReference('qualifying child dependent');
    expect(childResults.slice(0, 3).some((e) => e.id === 'pub-501')).toBe(true);
  });

  it('serves the entries for a form on a return in progress', () => {
    const for9465 = deskReferenceForForm('9465');
    expect(for9465.some((e) => e.id === 'i9465')).toBe(true);
    const forW2 = deskReferenceForForm('W-2');
    expect(forW2.some((e) => e.id === 'iw2w3')).toBe(true);
  });

  it('returns an empty shelf for nonsense instead of guessing', () => {
    expect(searchDeskReference('zzzqqq nonexistent')).toEqual([]);
  });
});
