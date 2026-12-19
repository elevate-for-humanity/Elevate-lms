// Case-manager hours export (shell audit M3, 2026-12-12).
// Staff-only CSV of real ojt_hours_log rows. The page itself reads the
// same table server-side; approve/reject lives in ./[id]/route.ts.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireDb, requireStaff } from '@/lib/intake/public-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export async function GET(request: Request) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const { db, response } = await requireDb('Hours export');
  if (!db) return response;
  const { user, response: staffResponse } = await requireStaff(db);
  if (!user) return staffResponse;

  const { data: rows, error } = await db
    .from('ojt_hours_log')
    .select('id, student_id, work_date, check_in_time, check_out_time, total_hours, approved, review_status, reviewed_at')
    .order('work_date', { ascending: false })
    .limit(1000);
  if (error) {
    return NextResponse.json({ ok: false, error: 'Hours could not be loaded for export.' }, { status: 503 });
  }

  const studentIds = [...new Set((rows ?? []).map((r: any) => r.student_id).filter(Boolean))];
  const { data: profiles } = studentIds.length
    ? await db.from('profiles').select('id, full_name, email').in('id', studentIds)
    : { data: [] };
  const names = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name || p.email || p.id]));

  const header = 'student,work_date,check_in,check_out,total_hours,approved,review_status,reviewed_at';
  const lines = (rows ?? []).map((r: any) =>
    [names.get(r.student_id) ?? r.student_id, r.work_date, r.check_in_time, r.check_out_time ?? '', r.total_hours ?? '', r.approved ? 'yes' : 'no', r.review_status ?? (r.approved ? 'approved' : 'pending'), r.reviewed_at ?? '']
      .map(csvCell)
      .join(','),
  );
  return new NextResponse([header, ...lines].join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="apprentice-hours.csv"',
      'Cache-Control': 'no-store',
    },
  });
}
