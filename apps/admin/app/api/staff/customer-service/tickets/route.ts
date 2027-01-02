import { createClient } from '@/lib/supabase/server';

import { NextResponse } from 'next/server';
import { parseBody, getErrorMessage } from '@/lib/api-helpers';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Verify user is staff/admin
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!profile || !['admin', 'staff', 'advisor'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await parseBody<{
      student_id?: string;
      issue?: string;
      priority?: string;
      assigned_to?: string;
    }>(request);
    const { student_id, issue, priority, assigned_to } = body;

    if (!student_id || !issue) {
      return NextResponse.json({ error: 'student_id and issue are required' }, { status: 400 });
    }

    // Create the ticket in the canonical staff customer-service store,
    // customer_service_tickets — the table the staff-portal page reads and
    // the ticket-claim action writes. This route previously inserted into
    // service_tickets (a separate 0-row store the page never reads, so
    // created tickets were invisible) using columns that table's staff
    // queue does not use, and then embedded profiles through foreign keys
    // that do not exist, so it 500'd after inserting. Map the request
    // fields onto the canonical columns (issue -> subject, assigned_to ->
    // staff_id) and hydrate profiles separately.
    const { data: ticketRow, error: ticketError } = await supabase
      .from('customer_service_tickets')
      .insert({
        student_id,
        user_id: student_id,
        subject: issue,
        priority: priority || 'medium',
        staff_id: assigned_to || null,
        status: 'open',
      })
      .select('*')
      .maybeSingle();

    if (ticketError) {
      return NextResponse.json({ error: 'Ticket operation failed' }, { status: 500 });
    }

    const profileIds = [ticketRow?.student_id, ticketRow?.staff_id].filter(Boolean);
    const { data: profiles } = profileIds.length
      ? await supabase.from('profiles').select('id, first_name, last_name, email').in('id', profileIds)
      : { data: [] };
    const profileMap = Object.fromEntries((profiles ?? []).map((p: any) => [p.id, p]));
    const ticket = ticketRow
      ? {
          ...ticketRow,
          student: profileMap[ticketRow.student_id] ?? null,
          assigned: profileMap[ticketRow.staff_id] ?? null,
        }
      : null;

    return NextResponse.json({
      success: true,
      ticket,
    });
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/staff/customer-service/tickets', _POST);
