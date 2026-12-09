import fs from 'node:fs';
import path from 'node:path';

describe('claim_video_jobs inspection candidates migration', () => {
  const migration = fs.readFileSync(
    path.join(
      process.cwd(),
      'supabase/migrations/20261209030000_claim_video_jobs_inspection_candidates.sql',
    ),
    'utf8',
  );

  it('claims queued and complete not_ready rows that carry a URL but no current evidence', () => {
    expect(migration).toContain("v.status in ('queued', 'complete')");
    expect(migration).toContain("coalesce(v.review_status, 'not_ready') = 'not_ready'");
    expect(migration).toContain("and nullif(btrim(v.video_url), '') is not null");
    expect(migration).toContain("v.quality_evidence = '{}'::jsonb");
    expect(migration).toContain(
      "or not (v.quality_evidence ?& array['mediaSha256', 'captionUrl', 'transcriptUrl'])",
    );
  });

  it('aligns the verified-completion promotion blocks with the live v9 gate', () => {
    expect(migration).not.toContain("= 'media-quality-v7'");
    expect(migration.match(/gateVersion' = 'media-quality-v9'/g)).toHaveLength(2);
  });

  it('keeps render candidates restricted to rows without a durable URL', () => {
    expect(migration).toMatch(
      /v\.status = 'queued'[\s\S]*nullif\(btrim\(v\.video_url\), ''\) is null[\s\S]*coalesce\(v\.retry_count, 0\) < 3/,
    );
  });

  it('does not resurrect failed rows for automatic retry', () => {
    const candidates = migration.slice(migration.indexOf('with candidates as'));
    expect(candidates).not.toContain("v.status = 'failed'");
  });
});
