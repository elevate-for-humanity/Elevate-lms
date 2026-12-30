import { NextRequest, NextResponse } from 'next/server';

import { requireAdminClient } from '@/lib/supabase/admin';
import { hydrateProcessEnv } from '@/lib/secrets';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

// This route is called by scheduled cron daily at 6 AM
// Cron expression: 0 11 * * * (11:00 UTC = 6:00 AM EST)
async function _POST(request: NextRequest) {
  try {
    await hydrateProcessEnv();
    // Verify cron secret to prevent unauthorized calls
    const authHeader = request.headers.get('authorization');
    if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    await hydrateProcessEnv();
    const supabase = await requireAdminClient();

    // Calculate yesterday's date
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Indiana/Indianapolis' }).format(new Date());
    const yesterday = new Date(localDate + 'T12:00:00Z');
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const ymd = yesterday.toISOString().slice(0, 10);

    // Call the database function
    const { data, error }: any = await supabase.rpc('run_daily_attendance_alerts', {
      p_date: ymd,
    });

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: 'Internal server error',
          date: ymd,
        },
        { status: 500 },
      );
    }

    const result = data?.[0] || {
      processed_count: 0,
      alert_count: 0,
      critical_count: 0,
    };

    // The 7 a.m. ET daily digest itself is delivered by the database
    // (pg_cron job 'student-progress-daily-digest' →
    // emit_daily_student_progress_digest() → in-app notifications to
    // admins with the digest preference on). An earlier placeholder here
    // suggested an email leg in this route; that was never the delivery
    // path and the dead comment is removed (fix program A-20,
    // Dec 30 2026).

    // Hour-approval aging (fix program J-06, Dec 30 2026): apprentice hour
    // entries sit in 'submitted' until the host shop approves them — that
    // decision is the shop's and nobody can make it for them, but entries
    // aging past a week used to sit in silence. Surface them daily: one
    // admin alert per day naming the count and the oldest entries, so
    // staff can nudge the shop. Best-effort — never breaks the report.
    let agingSubmittedHours: number | null = null;
    try {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { data: aging } = await supabase
        .from('apprenticeship_hours')
        .select('id, student_id, shop_id, date_worked, submitted_at, created_at')
        .eq('status', 'submitted')
        .lt('submitted_at', sevenDaysAgo)
        .order('submitted_at', { ascending: true })
        .limit(200);
      agingSubmittedHours = aging?.length ?? 0;
      if (aging && aging.length > 0) {
        const todayStart = new Date();
        todayStart.setUTCHours(0, 0, 0, 0);
        const { data: existing } = await supabase
          .from('admin_alerts')
          .select('id')
          .eq('alert_type', 'hour_approvals_aging')
          .gte('created_at', todayStart.toISOString())
          .limit(1);
        if (!existing || existing.length === 0) {
          await supabase.from('admin_alerts').insert({
            alert_type: 'hour_approvals_aging',
            severity: 'warning',
            message: `${aging.length} apprentice hour entries have waited over 7 days for host-shop approval. Oldest submitted: ${aging[0].submitted_at}. Nudge the shops — approval is their decision, but it should never age in silence.`,
            metadata: {
              count: aging.length,
              oldest: aging.slice(0, 25).map((h: Record<string, unknown>) => ({
                entry_id: h.id,
                student_id: h.student_id,
                shop_id: h.shop_id,
                date_worked: h.date_worked,
                submitted_at: h.submitted_at,
              })),
            },
            is_resolved: false,
          });
        }
      }
    } catch {
      agingSubmittedHours = null;
    }

    return NextResponse.json({
      ok: true,
      date: ymd,
      processed: result.processed_count,
      alerts_created: result.alert_count,
      critical_alerts: result.critical_count,
      aging_submitted_hours: agingSubmittedHours,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Internal server error',
      },
      { status: 500 },
    );
  }
}

// Allow GET for manual testing (remove in production)
async function _GET(request: NextRequest) {
  // Only allow in development
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Method not allowed in production' }, { status: 405 });
  }

  // Manually trigger the cron job for testing
  return POST(request);
}
export const GET = withRuntime(withApiAudit('/api/cron/daily-attendance-alerts', _GET));
export const POST = withRuntime(withApiAudit('/api/cron/daily-attendance-alerts', _POST));
