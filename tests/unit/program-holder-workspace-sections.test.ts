import { describe, expect, it } from 'vitest';
import { WORKSPACE_SECTION_GROUPS } from '@/lib/program-holder/workspace-sections';

describe('holder workspace section scoping (Dec 7, 2026, F9)', () => {
  it('dashboard keeps the full group set', () => {
    expect(new Set(WORKSPACE_SECTION_GROUPS.dashboard)).toEqual(
      new Set(['programs', 'roster', 'training', 'documents', 'reports', 'courses', 'payout', 'settings']),
    );
  });

  it('payouts loads only the payout group (no roster/training/documents)', () => {
    expect(WORKSPACE_SECTION_GROUPS.payouts).toEqual(['payout']);
  });

  it('settings loads only the settings group', () => {
    expect(WORKSPACE_SECTION_GROUPS.settings).toEqual(['settings']);
  });

  it('documents does not pull the roster or training loads', () => {
    expect(WORKSPACE_SECTION_GROUPS.documents).toContain('documents');
    expect(WORKSPACE_SECTION_GROUPS.documents).toContain('courses');
    expect(WORKSPACE_SECTION_GROUPS.documents).not.toContain('roster');
    expect(WORKSPACE_SECTION_GROUPS.documents).not.toContain('training');
  });

  it('loads the course assignment and payout evidence used by the compliance checklist', () => {
    expect(WORKSPACE_SECTION_GROUPS.compliance).toEqual(expect.arrayContaining(['courses', 'payout']));
  });

  it('roster-coupled sections keep the enrichment groups they render', () => {
    for (const section of ['students', 'at-risk', 'hours', 'compliance']) {
      expect(WORKSPACE_SECTION_GROUPS[section]).toContain('roster');
      expect(WORKSPACE_SECTION_GROUPS[section]).toContain('training');
      expect(WORKSPACE_SECTION_GROUPS[section]).toContain('documents');
    }
  });
});
