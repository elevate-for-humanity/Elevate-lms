import { describe, expect, it } from 'vitest';
import { normalizePublicProgram } from '@/data/programs';
import { BARBER_APPRENTICESHIP } from '@/data/programs/barber-apprenticeship';

describe('public program application CTA contract', () => {
  it('retains explicit application and inquiry links and the existing paid application entry', () => {
    const normalized = normalizePublicProgram(BARBER_APPRENTICESHIP);
    expect(normalized.cta.applyHref).toBe(BARBER_APPRENTICESHIP.cta.applyHref);
    expect(normalized.cta.requestInfoHref).toBe(BARBER_APPRENTICESHIP.cta.requestInfoHref);
    expect(normalized.cta.quickbooksCheckoutHref).toBe('/programs/barber-apprenticeship/apply');
  });

  it('restores a canonical application link when legacy metadata omits the CTA', () => {
    const legacy = { ...BARBER_APPRENTICESHIP };
    Reflect.deleteProperty(legacy, 'cta');
    const normalized = normalizePublicProgram(legacy);
    expect(normalized.cta.applyHref).toBe(`/apply?program=${encodeURIComponent(normalized.slug)}`);
    expect(normalized.cta.quickbooksCheckoutHref).toBe('/programs/barber-apprenticeship/apply');
  });
});
