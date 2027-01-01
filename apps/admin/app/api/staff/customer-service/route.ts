import { createClient } from '@/lib/supabase/server';

import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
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

    // Get all protocols
    const { data: protocols, error: protocolsError } = await supabase
      .from('customer_service_protocols')
      .select('*')
      .order('category');

    if (protocolsError) {
      return NextResponse.json({ error: 'Failed to fetch data' }, { status: 500 });
    }

    // Get active tickets (assigned to user or unassigned) from the
    // canonical staff customer-service store, customer_service_tickets —
    // the table the staff-portal page reads and the ticket-claim action
    // writes. This route previously read service_tickets, a separate
    // 0-row store, and embedded student/assigned profiles through foreign
    // keys that do not exist, so it 500'd on every call. Hydrate profiles
    // separately instead.
    const { data: ticketRows, error: ticketsError } = await supabase
      .from('customer_service_tickets')
      .select('*')
      .in('status', ['open', 'in_progress'])
      .or(`staff_id.eq.${user.id},staff_id.is.null`)
      .order('priority', { ascending: false })
      .order('created_at', { ascending: true });

    if (ticketsError) {
      return NextResponse.json({ error: 'Failed to fetch tickets' }, { status: 500 });
    }

    const profileIds = [
      ...new Set(
        (ticketRows ?? []).flatMap((t: any) => [t.student_id, t.staff_id]).filter(Boolean),
      ),
    ];
    const { data: profiles } = profileIds.length
      ? await supabase.from('profiles').select('id, first_name, last_name, email').in('id', profileIds)
      : { data: [] };
    const profileMap = Object.fromEntries((profiles ?? []).map((p: any) => [p.id, p]));
    const tickets = (ticketRows ?? []).map((t: any) => ({
      ...t,
      student: profileMap[t.student_id] ?? null,
      assigned: profileMap[t.staff_id] ?? null,
    }));

    return NextResponse.json({
      protocols,
      tickets,
      openTickets: tickets?.filter((t) => t.status === 'open').length || 0,
      inProgressTickets: tickets?.filter((t) => t.status === 'in_progress').length || 0,
    });
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/staff/customer-service', _GET);
