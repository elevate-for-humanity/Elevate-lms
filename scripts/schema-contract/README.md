# Schema-contract gate

`check.mjs` fails a build whose runtime code references a table, view, or
column that does not exist in the production schema. It exists because the
platform shipped that defect class repeatedly — e.g. a sitemap query selecting
`created_at` from `website_publications` (production: `published_at`) and a
curriculum gap scanner querying `course_quizzes` / `course_media` (production:
`quizzes` / `course_media_assets`). Both reached production because nothing in
the release path compared code references against the real schema.

## How it runs

- CI job `schema-contract-gate` in `.github/workflows/ci.yml` — the release
  workflow only hands off on a successful CI run, so a phantom reference
  blocks the release path.
- Job `schema-contract-gate` in `.github/workflows/supabase-migrations.yml` —
  the migrations stage of every release waits on it.
- Tests: `node --test scripts/schema-contract/check.test.mjs` (planted phantom
  table/column/relation must fail; clean fixtures must pass; the checked-in
  snapshot must keep the historical truths).

## The contract

`production-schema.json` is a snapshot of production `information_schema`
(public schema: every table and view with its columns). Production is the
truth on this platform — the repo migration ledger is known to lag it — so the
gate checks against production, unioned with any table/column created by a
migration file in `supabase/migrations/` (so a same-release migration does not
false-positive).

Refresh the snapshot after any production schema change that did not come
from a repo migration: run `refresh-snapshot.sql` against production (Supabase
dashboard SQL editor or the Management API SQL endpoint), and save the output
as `production-schema.json` with fresh `generated_at` / `source` fields.

## Exemptions

`allowlist.json` exempts specific files (never wildcards), each with a
written reason — currently the dead modules the Dec 27, 2026 full-platform
sweep proved have zero importers. A phantom reference on any live path is a
defect to fix at the root, never an exemption to add.
