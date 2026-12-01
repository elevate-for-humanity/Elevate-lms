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
    expect(schema.credentials.length).toBeGreaterThanOrEqual(3);
    expect(schema.outcomes.length).toBeGreaterThanOrEqual(5);
    expect(schema.cta.applyHref).toContain('reentry-specialist');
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

  it('[program]/page.tsx renders an alias in place instead of redirecting', () => {
    const page = readFileSync(join(process.cwd(), 'apps/marketing/app/programs/[program]/page.tsx'), 'utf8');
    expect(page).not.toContain('permanentRedirect');
    expect(page).toContain('loadProgramForPage');
    expect(page).toContain('ProgramDetailPage');
  });

  it('[program]/page.tsx canonicalizes metadata to the resolved slug', () => {
    const page = readFileSync(join(process.cwd(), 'apps/marketing/app/programs/[program]/page.tsx'), 'utf8');
    expect(page).toContain('loadProgramMetadataSource');
    expect(page).not.toContain('/programs/${program}');
    expect(page).toContain('/programs/${source.slug}');
  });

  it('cf-programs.ts is removed', () => {
    const exists = require('node:fs').existsSync(join(process.cwd(), 'lib/programs/cf-programs.ts'));
    expect(exists).toBe(false);
  });
});
