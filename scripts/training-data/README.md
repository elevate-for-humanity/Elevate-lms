# Training-data pipeline

Turns the platform's own successful work into a clean, provenance-carrying
dataset for fine-tuning the owned coder model.

## Re-run (incremental)

```bash
node scripts/training-data/harvest.mjs \
  --out ~/workspace/training-data \
  --git-repo /path/to/Elevate-lms \
  --git-limit 4000
# Supabase sources are included when SUPABASE_URL and
# SUPABASE_SERVICE_ROLE_KEY are set in the environment.
```

State lives in `<out>/harvest-state.json`; source ids and content hashes
already harvested are skipped, so scheduled re-runs only add new successes.

## Rules

- A candidate exists only with success evidence: a commit landed on main, a
  published site/course/lesson, a completed run with verified steps, or a
  repair carrying the release SHA that proves it landed.
- Pairs containing a secret or personal data are rejected and counted —
  never redacted-and-shipped. Rejected content is never persisted; only
  `{source_type, source_id, reason}` metadata is written to rejected.jsonl.
- The eval split is assigned by stable content hash (~12%, stratified by
  source) and is sacred: eval pairs are never trained on.
- Output: `training/train.jsonl`, `eval/eval.jsonl`, `manifest.json`
  (counts by source, rejection reasons, length stats, date range).
