/**
 * Section → query-group map for the program-holder workspace (Dec 7, 2026,
 * F9). Kept dependency-free so the scoping contract is unit-testable and so
 * the workspace builder and the section view share one definition.
 *
 * A section loads only the groups it renders; groups it does not load come
 * back in the same empty shape the admin mode returns, so rendering
 * behavior is unchanged — the data simply is not fetched. Roster-coupled
 * sections keep the groups their enrichment reads (training hours and
 * documents feed the roster's submitted-hours and evidence fields).
 */
export type ProgramHolderWorkspaceGroup =
  | 'programs'
  | 'roster'
  | 'training'
  | 'documents'
  | 'reports'
  | 'courses'
  | 'payout'
  | 'settings';

export const ALL_WORKSPACE_GROUPS: readonly ProgramHolderWorkspaceGroup[] = [
  'programs', 'roster', 'training', 'documents', 'reports', 'courses', 'payout', 'settings',
];

export const WORKSPACE_SECTION_GROUPS: Record<string, readonly ProgramHolderWorkspaceGroup[]> = {
  dashboard: ALL_WORKSPACE_GROUPS,
  students: ['programs', 'roster', 'training', 'documents'],
  'at-risk': ['programs', 'roster', 'training', 'documents'],
  pending: ['programs', 'roster'],
  'ready-to-test': ['programs', 'roster', 'training'],
  recruiting: ['programs', 'roster'],
  programs: ['programs', 'roster', 'courses'],
  hours: ['programs', 'roster', 'training', 'documents'],
  compliance: ['programs', 'roster', 'training', 'documents', 'courses', 'payout'],
  documents: ['programs', 'documents', 'courses'],
  reports: ['programs', 'roster', 'reports'],
  payouts: ['payout'],
  settings: ['settings'],
};
