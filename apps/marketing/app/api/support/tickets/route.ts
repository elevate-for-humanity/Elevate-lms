// PUBLIC ROUTE: public support ticket submission from /support/ticket.
//
// The ticket page rendered the built SupportForm, which posts here, but this
// route never existed — submissions had nowhere to land. This mirrors the
// authenticated LMS ticket route (apps/lms/app/api/support) for anonymous
// visitors: the ticket is persisted to support_tickets first (user_id is
// nullable for public submissions; the requester's name/email ride in the
// description so staff can reply), then the support inbox is notified by
// email. The ticket is saved even if the notification email fails.

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { sendEmail } from '@/lib/email/service';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function _POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'strict');
  if (limited) return limited;

  const body = await request.json().catch(() => ({}));
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : 'general';
  const message = typeof body.description === 'string' ? body.description.trim() : '';

  if (!name || !EMAIL_RE.test(email) || !subject || !message) {
    return NextResponse.json(
      { error: 'Name, a valid email, subject, and description are required' },
      { status: 400 },
    );
  }
  if (name.length > 120 || email.length > 200 || subject.length > 200 || message.length > 5000 || category.length > 50) {
    return NextResponse.json({ error: 'Support request is too long' }, { status: 400 });
  }

  const supabase = await requireAdminClient();
  const { data: ticket, error: ticketError } = await supabase
    .from('support_tickets')
    .insert({
      user_id: null,
      subject: `[${category}] ${subject}`,
      description: `From: ${name} <${email}>\n\n${message}`,
      status: 'open',
      priority: category === 'urgent' ? 'high' : 'normal',
    })
    .select('id')
    .single();
  if (ticketError || !ticket) {
    return NextResponse.json({ error: 'Support request could not be saved' }, { status: 500 });
  }

  const sent = await sendEmail({
    to: PLATFORM_DEFAULTS.supportEmail,
    subject: `[Website Support/${category}] ${subject}`,
    html: `<h2>Website support request</h2><p><strong>From:</strong> ${escapeHtml(name)} (${escapeHtml(email)})</p><p><strong>Category:</strong> ${escapeHtml(category)}</p><hr/><p>${escapeHtml(message).replaceAll('\n', '<br/>')}</p>`,
    text: `Website support request\nFrom: ${name} (${email})\nCategory: ${category}\n\n${message}`,
  });

  return NextResponse.json({ success: true, ticketId: ticket.id, emailed: Boolean(sent) });
}

export const POST = withApiAudit('/api/support/tickets', _POST);
