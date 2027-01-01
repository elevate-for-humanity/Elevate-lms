import { createHash } from 'node:crypto';

// The named emergency stop (Dec 29, 2026): public.execution_controls,
// created by reviewed migration 20261229220000. The migration is
// registered in the reviewed set and applied by the release train, but
// main CI runs BEFORE the train is allowed to apply it — the same
// ordering the studio review view projection (studio-team-review-
// schema.mjs) already resolves. Without this projection the mutation
// audit compares the stop's literal update payload against a live
// schema that cannot contain the table yet, fails every CI run, and
// thereby blocks the very promotion that would apply the migration.
export const executionControlsMigration = Object.freeze({
  version: '20261229220000', name: 'execution_controls',
  sha256: '2dd59715e8f771dcbea37c4fbb1bebf93ac86ecac425a79b624fb8a8fc09e1f7',
});

export const executionControlsTable = 'execution_controls';
const controlColumns = Object.freeze([
  'scope', 'stopped', 'reason', 'updated_by', 'updated_at',
]);

// Resolve only the exact, reviewed projection. Never fill gaps in a
// live table: when the table is installed, the live schema governs and
// this returns null.
export function preflightExecutionControls(schema, manifest, readMigration) {
  if (schema.has(executionControlsTable)) return null;
  const pin = executionControlsMigration;
  const entries = manifest.filter(item => item.version === pin.version);
  if (entries.length !== 1 || entries[0].name !== pin.name || entries[0].sha256 !== pin.sha256) {
    throw Error('EXECUTION_CONTROLS_REVIEWED_MIGRATION_REQUIRED');
  }
  const sql = readMigration(pin.version + '_' + pin.name + '.sql').toString();
  if (createHash('sha256').update(sql).digest('hex') !== pin.sha256) throw Error('EXECUTION_CONTROLS_MIGRATION_DRIFT');
  const body = sql.match(/create table if not exists public\.execution_controls \(\s*([\s\S]*?)\);/i)?.[1];
  if (!body) throw Error('EXECUTION_CONTROLS_PROJECTION_DRIFT');
  const columns = body
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !/^(constraint|primary key|unique|check|foreign key)/i.test(line))
    .map(line => line.match(/^"?([a-z_][a-z0-9_]*)"?\s/i)?.[1])
  ;
  if (columns.some(column => !column) || columns.join(',') !== controlColumns.join(',')) {
    throw Error('EXECUTION_CONTROLS_PROJECTION_DRIFT');
  }
  return new Set(controlColumns);
}
