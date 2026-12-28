// Harvest CLI — one documented, re-runnable command:
//
//   node scripts/training-data/harvest.mjs \
//     --out ~/workspace/training-data \
//     --git-repo /path/to/Elevate-lms \
//     [--git-limit 4000] [--since 2026-09-01]
//
// Reads prior state (harvest-state.json in --out) and skips source_ids and
// content hashes already harvested, so scheduled re-runs are incremental:
// new landed commits, new publications, new published lessons feed in on
// their own. Writes training/train.jsonl, eval/eval.jsonl, manifest.json,
// and rejected.jsonl (metadata only — rejected CONTENT is never persisted,
// because scrub rejections exist precisely when content is unsafe to keep).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gatePairs, buildManifest, DEFAULT_GATES } from './core.mjs';
import { gitCandidates, supabaseCandidates } from './extractors.mjs';

function arg(name, fallback = null) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const outDir = arg('out', 'training-data');
const gitRepo = arg('git-repo');
const gitLimit = Number(arg('git-limit', '4000'));
const since = arg('since');

mkdirSync(join(outDir, 'training'), { recursive: true });
mkdirSync(join(outDir, 'eval'), { recursive: true });

const statePath = join(outDir, 'harvest-state.json');
const state = existsSync(statePath)
  ? JSON.parse(readFileSync(statePath, 'utf8'))
  : { source_ids: [], content_hashes: [], last_git_sha: null };

const candidates = [];
if (gitRepo) candidates.push(...gitCandidates(gitRepo, { limit: gitLimit, since }));
if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
  candidates.push(...(await supabaseCandidates(process.env)));
}

// Owner ruling (Dec 27 2026): the contact emails already rendered on the
// live published sites are whitelisted for the website_publication source
// only. The allowlist is drawn from the published rows themselves (the
// verify-* fixtures are not published sites), and the manifest records it
// verbatim so the exception is provably limited to those addresses.
async function publishedBusinessEmailAllowlist(env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/website_publications?select=subdomain,site_config`, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`postgrest website_publications (allowlist) -> ${res.status}`);
  const rows = await res.json();
  const emails = new Set();
  const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  for (const row of rows) {
    if (/^verify-/.test(row.subdomain || '')) continue;
    for (const m of JSON.stringify(row.site_config ?? {}).matchAll(emailRe)) emails.add(m[0]);
  }
  return emails;
}

const publishedBusinessEmails =
  process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? await publishedBusinessEmailAllowlist(process.env)
    : new Set();

const seenSources = new Set(state.source_ids);
const seenContent = new Set(state.content_hashes);
const fresh = candidates.filter((c) => !seenSources.has(`${c.source_type}:${c.source_id}`));

const { kept, rejected } = gatePairs(fresh, DEFAULT_GATES, { publishedBusinessEmails });
const newPairs = kept.filter((p) => !seenContent.has(p.content_hash));

const appendJsonl = (path, rows) => {
  if (!rows.length) return;
  const lines = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(path, lines, { flag: 'a' });
};
appendJsonl(join(outDir, 'training', 'train.jsonl'), newPairs.filter((p) => p.split === 'training'));
appendJsonl(join(outDir, 'eval', 'eval.jsonl'), newPairs.filter((p) => p.split === 'eval'));
appendJsonl(
  join(outDir, 'rejected.jsonl'),
  rejected.map((r) => ({
    source_type: r.pair.source_type,
    source_id: r.pair.source_id,
    reason: r.reason,
    detail: r.detail ?? null,
  })),
);

for (const p of newPairs) {
  seenSources.add(`${p.source_type}:${p.source_id}`);
  seenContent.add(p.content_hash);
}
writeFileSync(
  statePath,
  JSON.stringify(
    { source_ids: [...seenSources], content_hashes: [...seenContent], updated_at: new Date().toISOString() },
    null,
    2,
  ),
);

const manifest = buildManifest({
  pairs: newPairs,
  rejected,
  generatedAt: new Date().toISOString(),
  harvest: {
    candidates: candidates.length,
    fresh_candidates: fresh.length,
    git_repo: gitRepo,
    git_limit: gitLimit,
    since,
    whitelist: { source: 'website_publication', addresses: [...publishedBusinessEmails].sort() },
  },
});
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest.totals));
