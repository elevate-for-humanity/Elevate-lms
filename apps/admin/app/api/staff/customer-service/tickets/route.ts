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

    // Create ticket
    const { data: ticket, error: ticketError } = await supabase
      .from('service_tickets')
      .insert({
        student_id,
        issue,
        priority: priority || 'medium',
        assigned_to: assigned_to || null,
        created_by: user.id,
        status: 'open',
      })
      .select(
        `
        *,
        student:student_id(id, first_name, last_name, email),
        assigned:assigned_to(id, first_name, last_name)
      `,
      )
      .maybeSingle();

    if (ticketError) {
      return NextResponse.json({ error: 'Ticket operation failed' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      ticket,
    });
  } catch (error) {
    return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/staff/customer-service/tickets', _POST);
