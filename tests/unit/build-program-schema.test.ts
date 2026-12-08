import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildProgramSchemaFromPartial,
} from '@/lib/programs/build-program-schema';

describe('build-program-schema', () => {
  it('builds a valid schema from an authoritative program record', () => {
    const schema = buildProgramSchemaFromPartial({
      slug: 'reentry-specialist',
      title: 'Reentry Specialist',
      category: 'Human Services',
    });
    expect(schema.slug).toBe('reentry-specialist');
    // Dec 7, 2026: no credential was supplied, so the schema must carry
    // NONE — the old assertion pinned the fabricated generic trio that
    // rendered as "3 credentials" placeholder copy on live pages.
    expect(schema.credentials.length).toBe(0);
    expect(schema.outcomes.length).toBeGreaterThanOrEqual(5);
    expect(schema.cta.applyHref).toContain('reentry-specialist');
  });

  it('carries only the real credential when one is recorded', () => {
    const schema = buildProgramSchemaFromPartial({
      slug: 'reentry-specialist',
      title: 'Reentry Specialist',
      category: 'Human Services',
      credential: 'Certified Reentry Specialist',
      tuition: 1500,
    });
    expect(schema.credentials.map((c) => c.name)).toEqual(['Certified Reentry Specialist']);
    expect(schema.selfPayCost).toBe('$1,500');
    expect(schema.laborMarket.growthRate).toBe('');
  });

  it('resolves slug aliases via load path inputs', () => {
    const schema = buildProgramSchemaFromPartial({
      slug: 'cpr-aed',
      title: 'CPR AED',
      category: 'Healthcare',
    });
    expect(schema.sector).toBe('healthcare');
    expect(schema.programType).toBe('certification');
  });

  it('does not silently rewrite authoritative database slugs', () => {
    const schema = buildProgramSchemaFromPartial({
      slug: 'phlebotomy-technician',
      title: 'Phlebotomy Technician',
      category: 'Healthcare',
    });
    expect(schema.slug).toBe('phlebotomy-technician');
  });
});

describe('single program page renderer', () => {
  it('[program]/page.tsx has no legacy ProgramPage or cf-programs fallback', () => {
    const page = readFileSync(join(process.cwd(), 'apps/marketing/app/programs/[program]/page.tsx'), 'utf8');
    expect(page).not.toContain('cf-programs');
    expect(page).not.toContain('function ProgramPage');
    expect(page).toContain('loadProgramForPage');
    expect(page).toContain('ProgramDetailPage');
  });

  it('cf-programs.ts is removed', () => {
    const exists = require('node:fs').existsSync(join(process.cwd(), 'lib/programs/cf-programs.ts'));
    expect(exists).toBe(false);
  });
});
