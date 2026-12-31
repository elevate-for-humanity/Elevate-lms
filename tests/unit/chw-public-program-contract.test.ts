import { describe, expect, it } from 'vitest';
import { COMMUNITY_HEALTH_WORKER } from '@/data/programs/community-health-worker';
import { getStaticProgram } from '@/data/programs';

describe('Community Health Worker public program contract', () => {
  it('supplies the mandatory public sections without changing the authored price or credential', () => {
    const program = COMMUNITY_HEALTH_WORKER;
    expect(program.slug).toBe('chw-cert');
    expect(program.selfPayCost).toBe('$3,800');
    expect(program.credentials.map((credential) => credential.name)).toEqual(['Indiana Community Health Worker Certificate']);
    expect(program.curriculum.length).toBeGreaterThan(0);
    expect(program.complianceAlignment.length).toBeGreaterThan(0);
    expect(program.laborMarket).toMatchObject({ medianSalary: 51850, sourceYear: 2025, region: 'United States' });
    expect(program.careers.some((career) => career.title === 'Community Health Worker')).toBe(true);
    expect(program.breadcrumbs.at(-1)?.label).toContain('Community Health Worker');
  });

  it('preserves the canonical application entry in public normalization', () => {
    const program = getStaticProgram('chw-cert');
    expect(program).toBeDefined();
    expect(program?.cta.applyHref).toBe('/programs/chw-cert/apply');
    expect(program?.curriculum.length).toBeGreaterThan(0);
    expect(program?.selfPayCost).toBe('$3,800');
  });
});
