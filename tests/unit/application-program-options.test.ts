import { describe, expect, it } from 'vitest';
import {
  fallbackApplicationProgramOptions,
  isApplicationProgramRow,
  toApplicationProgramOptions,
} from '@/lib/programs/application-program-options';
import {
  PROGRAM_SLUG_ALIASES,
  PROGRAMS,
  resolveSlug,
  VALID_SLUGS,
} from '@/lib/program-registry';

describe('canonical application program options (Dec 7, 2026 sweep fix)', () => {
  it('keeps programs and drops short courses / microcourses', () => {
    const options = toApplicationProgramOptions([
      { slug: 'cna', title: 'Certified Nursing Assistant (CNA)', kind: 'program' },
      { slug: 'enchanted-hearts-cpr-certification', title: 'CPR Certification', kind: 'short_course' },
      { slug: 'enchanted-hearts-tb-validation', title: 'TB Validation', kind: 'short_course' },
      { slug: 'skills-micro', title: 'Micro', kind: 'microcourse' },
    ]);
    expect(options).toEqual([{ slug: 'cna', title: 'Certified Nursing Assistant (CNA)' }]);
  });

  it('treats rows without a kind as programs (pre-migration resilience)', () => {
    expect(isApplicationProgramRow({})).toBe(true);
    expect(isApplicationProgramRow({ kind: null })).toBe(true);
    const options = toApplicationProgramOptions([{ slug: 'welding', title: 'Welding' }]);
    expect(options).toHaveLength(1);
  });

  it('displays cosmetology-apprenticeship as "Cosmetology" even when the DB title is the old name', () => {
    // Owner finding, Dec 17, 2026: applicants do not recognize the program
    // under "Hair Stylist Apprenticeship". The override applies until the
    // DB `programs.title` itself is corrected.
    const options = toApplicationProgramOptions([
      { slug: 'cosmetology-apprenticeship', title: 'Hair Stylist Apprenticeship', kind: 'program' },
    ]);
    expect(options).toEqual([{ slug: 'cosmetology-apprenticeship', title: 'Cosmetology' }]);
    expect(
      fallbackApplicationProgramOptions().find((o) => o.slug === 'cosmetology-apprenticeship')?.title,
    ).toBe('Cosmetology');
  });

  it('dedupes by slug and skips blank rows', () => {
    const options = toApplicationProgramOptions([
      { slug: 'cna', title: 'CNA', kind: 'program' },
      { slug: 'cna', title: 'CNA duplicate', kind: 'program' },
      { slug: '', title: 'No slug', kind: 'program' },
      { slug: 'no-title', title: ' ', kind: 'program' },
    ]);
    expect(options).toEqual([{ slug: 'cna', title: 'CNA' }]);
  });

  it('carries the program\u2019s canonical tuition through for program-aware disclosures', () => {
    const options = toApplicationProgramOptions([
      { slug: 'cna', title: 'CNA', kind: 'program', price: 2200 },
      { slug: 'medical-assistant', title: 'Medical Assistant', kind: 'program', total_cost: 5000 },
    ]);
    expect(options).toEqual([
      { slug: 'cna', title: 'CNA', price: 2200 },
      { slug: 'medical-assistant', title: 'Medical Assistant', price: 5000 },
    ]);
  });

  it('leaves price absent (never zero or invented) when the row carries none', () => {
    const options = toApplicationProgramOptions([
      { slug: 'welding', title: 'Welding', kind: 'program', price: null },
      { slug: 'qma', title: 'QMA', kind: 'program', price: 0 },
    ]);
    expect(options).toEqual([
      { slug: 'welding', title: 'Welding' },
      { slug: 'qma', title: 'QMA' },
    ]);
    expect(fallbackApplicationProgramOptions().every((o) => o.price === undefined)).toBe(true);
  });
});

describe('program registry dedupe (Dec 7, 2026 sweep fix)', () => {
  it('has no near-duplicate program names', () => {
    const names = PROGRAMS.map((p) => p.name.toLowerCase().replace(/ program$/, ''));
    expect(names.filter((n) => n === 'medical assistant')).toHaveLength(1);
    expect(names.filter((n) => n === 'pharmacy technician')).toHaveLength(1);
    expect(names.filter((n) => n === 'phlebotomy' || n === 'phlebotomy technician')).toHaveLength(1);
    expect(PROGRAMS.some((p) => p.slug === 'financial-literacy')).toBe(false);
  });

  it('legacy slugs resolve to the canonical program but are not valid list slugs', () => {
    for (const [legacy, canonical] of Object.entries(PROGRAM_SLUG_ALIASES)) {
      expect(resolveSlug(legacy)).toBe(canonical);
      expect(VALID_SLUGS.has(legacy)).toBe(false);
      expect(VALID_SLUGS.has(canonical)).toBe(true);
    }
  });

  it('uses the display name for cosmetology-apprenticeship', () => {
    expect(PROGRAMS.find((p) => p.slug === 'cosmetology-apprenticeship')?.name).toBe(
      'Cosmetology',
    );
  });
});
