import { createHash } from 'crypto';
import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/audit-export
 *
 * Exports audit_logs rows since the last completed export to Supabase
 * Storage as JSONL. Watermark lives in audit_export_log (to_timestamp of
 * the last completed export). Previously called a nonexistent
 * export_audit_snapshot RPC and uploaded to a differently-named bucket
 * than it created, so it could never succeed (shell audit 2026-12-12).
 */
async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const supabase = await requireAdminClient();
  if (!supabase) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });

  try {
    const { data: last, error: lastError } = await supabase
      .from('audit_export_log')
      .select('to_timestamp')
      .eq('status', 'completed')
      .order('to_timestamp', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastError) return NextResponse.json({ error: 'Snapshot failed' }, { status: 500 });

    const from = last?.to_timestamp ?? '1970-01-01T00:00:00.000Z';
    const to = new Date().toISOString();
    const { data: rows, error: fetchError } = await supabase
      .from('audit_logs')
      .select('*')
      .gt('created_at', from)
      .lte('created_at', to)
      .order('created_at', { ascending: true })
      .limit(10000);
    if (fetchError || !rows) return NextResponse.json({ error: 'Fetch failed' }, { status: 500 });

    if (rows.length === 0) {
      return NextResponse.json({ status: 'no_new_rows', message: 'No new audit entries since last export' });
    }

    const jsonl = rows.map((r: Record<string, unknown>) => JSON.stringify(r)).join('\n');
    const checksum = createHash('sha256').update(jsonl).digest('hex');
    const timestamp = to.replace(/[:.]/g, '-');
    const storagePath = `audit-exports/${timestamp}.jsonl`;

    await supabase.storage.createBucket('audit-archive', { public: false, fileSizeLimit: 52428800 });
    const { error: uploadError } = await supabase.storage
      .from('audit-archive')
      .upload(storagePath, new Blob([jsonl], { type: 'application/jsonl' }), {
        contentType: 'application/jsonl',
        upsert: false,
      });
    if (uploadError) return NextResponse.json({ error: 'Upload failed' }, { status: 500 });

    const exportedTo = rows[rows.length - 1].created_at ?? to;
    const { data: log, error: logError } = await supabase.from('audit_export_log').insert({
      export_time: to,
      rows_exported: rows.length,
      from_timestamp: from,
      to_timestamp: exportedTo,
      storage_path: storagePath,
      checksum,
      status: 'completed',
    }).select('id').single();
    if (logError) return NextResponse.json({ error: 'Export stored but watermark failed to record' }, { status: 500 });

    return NextResponse.json({
      status: 'exported',
      export_id: log.id,
      rows_exported: rows.length,
      storage_path: storagePath,
      checksum,
      from,
      to: exportedTo,
    });
  } catch (e) {
    logger.error('Audit export failed', e instanceof Error ? e : undefined);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/admin/audit-export', _POST);
