import { NextResponse } from 'next/server';
import { z } from 'zod';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { sendEmail } from '@/lib/email/sendgrid';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

const schema = z.object({
  type: z.enum(['safety', 'harassment', 'fraud', 'policy', 'other']),
  description: z.string().trim().min(1).max(10000),
  anonymous: z.boolean(), contact: z.string().max(254).optional()
}).refine(data => data.anonymous || z.string().email().safeParse(data.contact).success);

export async function POST(request: Request) {
  const limit = await applyRateLimit(request, 'contact');
  if (limit) return limit;
  const data = schema.safeParse(await request.json().catch(() => null));
  if (!data.success) return NextResponse.json({error: 'Invalid report.'}, { status: 400 });
  const { type, description, anonymous, contact } = data.data;
  const body = (anonymous ? 'Anonymous report' : 'Contact: ' + contact) + '\n\n' + description;
  // Keep confidential reports out of the general marketing and staff inboxes.
  const sent = await sendEmail({
    to: 'compliance@' + PLATFORM_DEFAULTS.canonicalDomain,
    subject: 'Confidential compliance report - ' + type,
    text: body, html: '<pre>' + body.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;') + '</pre>',
    singleAttempt: true,
  }).catch(() => null);
  const id = sent?.data?.messageId || sent?.data?.trackingIds?.[0];
  if (!sent?.success || !id) return NextResponse.json({error:'Delivery unconfirmed.'}, {status:503});
  return NextResponse.json({ok:true, id}, {headers:{'Cache-Control':'no-store'}});
}
