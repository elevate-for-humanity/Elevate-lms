// Real CLI compatibility test. Its only database target is the ephemeral loopback
// PostgreSQL service in required CI; no production credentials or SQL are used.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reviewedMigrations, runReviewedCLI, validateReviewedDryRun } from './reviewed-stabilization-migrations.mjs';

const base = 'postgresql://postgres@127.0.0.1:5432/postgres?sslmode=disable';
const target = 'postgresql://postgres@127.0.0.1:5432/efh_reviewed_cli_fixture?sslmode=disable';
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true' };
const sql = (url, statement) => execFileSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-At', url, '-c', statement], { encoding: 'utf8', env, timeout: 30000 }).trim();
const version = execFileSync('supabase', ['--version'], { encoding: 'utf8', env, timeout: 30000 });
assert.match(version, /(?:^|\s)v?3\.4\.0(?:\s|$)/, 'actual pinned CLI version required');
const workdir = await mkdtemp(join(tmpdir(), 'efh-cli-ordering-fixture-'));
let created = false;
try {
  sql(base, 'CREATE DATABASE efh_reviewed_cli_fixture');
  created = true;
  sql(target, `CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, name text, statements text[]);
    INSERT INTO supabase_migrations.schema_migrations VALUES
      ('20260526000001','prefix_history',ARRAY['SELECT nonexistent_replayed_history()']),
      ('2026052600000100','extended_history',ARRAY['SELECT nonexistent_replayed_history()']),
      ('20261129100000','later_history',ARRAY['SELECT nonexistent_replayed_history()']);`);
  const history = () => JSON.parse(sql(target, 'SELECT jsonb_agg(to_jsonb(m) ORDER BY version) FROM supabase_migrations.schema_migrations m'));
  const before = history();
  const dir = join(workdir, 'supabase', 'migrations');
  await mkdir(dir, { recursive: true });
  await writeFile(join(workdir, 'supabase', 'config.toml'), 'project_id = "efh_reviewed_cli_fixture"\n');
  const cli = args => runReviewedCLI([...args, '--workdir', workdir, '--yes'], { env });
  cli(['migration','fetch','--remote='+target]);
  const filename = ({version,name}) => version+'_'+name+'.sql';
  assert.deepEqual((await readdir(dir)).sort(), before.map(filename).sort());
  assert.deepEqual(history(), before, 'fetch must not alter the database ledger');
  // These are deliberately harmless synthetic statements, not the production SQL.
  // The first version is older than the remote head; the rest are newer.
  // One probe file per reviewed manifest entry, so the dry run below must
  // list the full reviewed set.
  for (const [index, item] of reviewedMigrations.entries()) {
    const statement = index === 0
      ? 'CREATE TABLE public.reviewed_cli_probe (id integer PRIMARY KEY);\n'
      : `INSERT INTO public.reviewed_cli_probe VALUES (${index});\n`;
    await writeFile(join(dir, filename(item)), statement);
  }
  const args = ['db','push','--remote='+target,'--skip-vault','--include-all'];
  validateReviewedDryRun(cli([...args,'--dry-run']), reviewedMigrations);
  assert.deepEqual(history(), before, 'dry run must not alter applied history');
  assert.equal(sql(target, "SELECT to_regclass('public.reviewed_cli_probe') IS NULL"), 't');
  cli(args);
  const after = history();
  assert.deepEqual(after.filter(row => before.some(old => old.version===row.version)), before, 'original version/name/statements must be preserved');
  assert.deepEqual(after.filter(row => !before.some(old => old.version===row.version)).map(({version,name})=>({version,name})), reviewedMigrations.map(({version,name})=>({version,name})));
  assert.equal(sql(target, 'SELECT count(*) FROM public.reviewed_cli_probe WHERE id=1'), '1');
  validateReviewedDryRun(cli([...args,'--dry-run']), []);
  assert.deepEqual(history(), after, 'repeat dry run must be read-only');
  console.log('Verified pinned CLI fetch, mixed-width reconciliation, exact dry run, ordered fixture apply, immutable history and idempotence');
} finally {
  try { if (created) sql(base, 'DROP DATABASE efh_reviewed_cli_fixture WITH (FORCE)'); }
  finally { await rm(workdir, {recursive:true,force:true}); }
}
