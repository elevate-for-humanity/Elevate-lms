import { logger } from '@/lib/logger';
import { hydrateProcessEnv } from '@/lib/secrets';
import { withResilience, breakers } from '@/lib/resilience';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { randomUUID } from 'node:crypto';

export interface EmailAttachment {
  content: string;
  filename: string;
  type?: string;
  disposition?: 'attachment' | 'inline';
  contentId?: string;
}

export interface EmailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  from?: string;
  replyTo?: string;
  cc?: string | string[];
  bcc?: string | string[];
  /** One shared conversation; automated mail keeps individual delivery by default. */
  groupRecipients?: boolean;
  attachments?: EmailAttachment[];
  /** Durable outbox owns retry policy; ambiguous sends must never auto-retry. */
  singleAttempt?: boolean;
}

type EmailSendResult = {
  success: boolean;
  error?: string;
  data?: { provider: string; messageId?: string; trackingIds?: string[] };
  from?: string;
};

async function auditTransportDelivery(
  options: EmailOptions,
  result: EmailSendResult,
  resolvedFrom: string,
  provider: 'sendgrid' | 'unconfigured' = 'sendgrid',
  trackingIds: string[] = [],
): Promise<void> {
  try {
    // Dynamic import avoids making the email transport part of the Supabase
    // bootstrap dependency graph. If the service-role client is unavailable
    // (build-time/local tooling), email sending still behaves exactly as before.
    const { getAdminClient } = await import('@/lib/supabase/admin');
    const db = await getAdminClient();
    if (!db) return;

    const recipients = Array.isArray(options.to) ? options.to : [options.to];
    const now = new Date().toISOString();
    const rows = recipients
      .map((recipient) => String(recipient || '').trim())
      .filter(Boolean)
      .map((recipient, index) => ({
        id: trackingIds[index] || randomUUID(),
        action: 'email_transport_send',
        recipient_email: recipient,
        recipient,
        to: recipient,
        subject: options.subject,
        provider,
        status: result.success ? 'accepted' : 'failed',
        error_message: result.error ?? null,
        error: result.error ?? null,
        sent_at: result.success ? now : null,
        message_id: result.data?.messageId ?? null,
        details: {
          transport: provider,
          from: resolvedFrom,
          provider_status: result.success ? 'accepted' : 'failed',
          has_attachments: Boolean(options.attachments?.length),
          bcc_count: options.bcc ? (Array.isArray(options.bcc) ? options.bcc.length : 1) : 0,
        },
        metadata: {
          transport: provider,
          from: resolvedFrom,
        },
      }));

    if (!rows.length) return;
    const { error } = await db.from('email_logs').insert(rows);
    if (error) {
      logger.warn('[Email] delivery audit insert failed', { error: error.message });
    }
  } catch (error) {
    logger.warn('[Email] delivery audit unavailable', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Send email via SendGrid HTTP API (no SDK — direct fetch).
 * All email in the app routes through this single function.
 * Hydrates secrets from Supabase app_secrets on first call.
 *
 * Every runtime send attempt is also written to email_logs when the service-role
 * database client is available. That makes student/application emails auditable
 * even when the calling feature does not maintain its own delivery log.
 */
export async function sendEmail(options: EmailOptions): Promise<EmailSendResult> {
  // Staff recipients may be real even when the initiating identity is synthetic.
  // Stop the isolated four-role workflow before credentials or delivery are used.
  if (process.env.QA_APPLICATION_SNAGS_ACCEPTANCE === '1' &&
      process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') === 'https://isdgjcdabhxxozarmxta.supabase.co') {
    return { success: false, error: 'Isolated application acceptance email suppressed' };
  }
  // Ensure runtime secrets (SENDGRID_API_KEY, EMAIL_FROM, etc.) are in process.env
  await hydrateProcessEnv();

  const FROM_EMAIL =
    process.env.EMAIL_FROM ||
    process.env.MAIL_FROM ||
    'Elevate for Humanity <info@elevateforhumanity.org>';
  const REPLY_TO_EMAIL = process.env.REPLY_TO_EMAIL || 'support@elevateforhumanity.org';

  const from = options.from || FROM_EMAIL;
  const replyTo = options.replyTo ?? REPLY_TO_EMAIL;
  const toArr = Array.isArray(options.to) ? options.to : [options.to];
  const ccArr = options.cc ? (Array.isArray(options.cc) ? options.cc : [options.cc]) : undefined;
  const bccArr = options.bcc
    ? Array.isArray(options.bcc)
      ? options.bcc
      : [options.bcc]
    : undefined;

  const sendgridKey = process.env.SENDGRID_API_KEY;
  if (!sendgridKey) {
    logger.warn('[Email] SENDGRID_API_KEY not configured — email not sent');
    const result: EmailSendResult = {
      success: false,
      error: 'Email service not configured. Set SENDGRID_API_KEY.',
    };
    await auditTransportDelivery(options, result, from, 'unconfigured');
    return result;
  }

  const trackingIds = toArr.map(() => randomUUID());
  const result = await sendViaSendGrid(sendgridKey, {
    singleAttempt: options.singleAttempt,
    from,
    replyTo,
    to: toArr,
    trackingIds,
    groupRecipients: options.groupRecipients,
    ...(ccArr ? { cc: ccArr } : {}),
    subject: options.subject,
    html: options.html,
    ...(options.text ? { text: options.text } : {}),
    ...(options.attachments ? { attachments: options.attachments } : {}),
    ...(bccArr ? { bcc: bccArr } : {}),
  });
  await auditTransportDelivery(options, result, from, 'sendgrid', trackingIds);
  return result;
}

async function sendViaSendGrid(
  apiKey: string,
  opts: {
    to: string[];
    trackingIds: string[];
    from: string;
    subject: string;
    html: string;
    text?: string;
    replyTo: string;
    cc?: string[];
    bcc?: string[];
    groupRecipients?: boolean;
    attachments?: EmailAttachment[];
    singleAttempt?: boolean;
  },
): Promise<EmailSendResult> {
  try {
    const personalizations = opts.groupRecipients ? [{
      to: opts.to.map(email => ({ email })),
      custom_args: { elevate_email_log_ids: JSON.stringify(Object.fromEntries(
        opts.to.map((email, index) => [email.toLowerCase(), opts.trackingIds[index]]),
      )) },
      ...(opts.cc?.length ? { cc: opts.cc.map(email => ({ email })) } : {}),
      ...(opts.bcc?.length ? { bcc: opts.bcc.map(email => ({ email })) } : {}),
    }] : opts.to.map((email, index) => ({
      to: [{ email }],
      custom_args: { elevate_email_log_id: opts.trackingIds[index] },
      ...(opts.cc?.length ? { cc: opts.cc.map(email => ({ email })) } : {}),
      ...(opts.bcc?.length ? { bcc: opts.bcc.map((bcc) => ({ email: bcc })) } : {}),
    }));

    const body = JSON.stringify({
      personalizations,
      from: parseSendGridFrom(opts.from),
      reply_to: parseSendGridFrom(opts.replyTo),
      subject: opts.subject,
      content: [
        ...(opts.text ? [{ type: 'text/plain', value: opts.text }] : []),
        { type: 'text/html', value: opts.html },
      ],
      ...(opts.attachments?.length
        ? {
            attachments: opts.attachments.map((attachment) => ({
              content: attachment.content,
              filename: attachment.filename,
              type: attachment.type || 'application/octet-stream',
              disposition: attachment.disposition || 'attachment',
              ...(attachment.contentId ? { content_id: attachment.contentId } : {}),
            })),
          }
        : {}),
    });

    const resp = await withResilience(
      () =>
        fetch('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(10_000),
        }),
      {
        circuitBreaker: breakers.sendgrid,
        attempts: opts.singleAttempt ? 1 : 3,
        baseDelayMs: 1000,
        label: 'sendgrid',
        // Don't retry 4xx — those are permanent failures (bad key, invalid address, etc.)
        shouldRetry: (err) => {
          const msg = err instanceof Error ? err.message : String(err);
          return !msg.includes('4');
        },
      },
    );

    if (!resp.ok) {
      logger.error('[Email] SendGrid rejected request', { status: resp.status });
      return {
        success: false,
        error: `SendGrid rejected request (${resp.status})`,
        from: opts.from,
      };
    }

    return {
      success: true,
      data: {
        provider: 'sendgrid',
        messageId: resp.headers.get('x-message-id') || undefined,
        trackingIds: opts.trackingIds,
      },
    };
  } catch (error) {
    logger.error('[Email] SendGrid send outcome unavailable');
    return { success: false, error: 'Operation failed' };
  }
}

/** Parse "Name <email>" format into SendGrid {email, name} object */
function parseSendGridFrom(from: string): { email: string; name?: string } {
  const match = from.match(/^(.+?)\s*<(.+?)>$/);
  const [, name, email] = match ?? [];
  if (name && email) return { name: name.trim(), email: email.trim() };
  return { email: from };
}

/**
 * Fire-and-forget email send. Never throws.
 */
export async function trySendEmail(
  options: EmailOptions,
): Promise<{ ok: boolean; error?: string }> {
  const result = await sendEmail(options);
  return {
    ok: result.success,
    ...(result.error ? { error: result.error } : {}),
  };
}

export async function sendWelcomeEmail(params: {
  email: string;
  name: string;
  programName: string;
  dashboardUrl: string;
  includesMilady?: boolean; // kept for call-site compatibility — ignored
}) {
  const lmsSection = `
            <div style="background: #eff6ff; border: 1px solid #bfdbfe; padding: 20px; border-radius: 8px; margin: 20px 0;">
              <h3 style="margin-top: 0; color: #1e40af;">Start Your Theory Training</h3>
              <p style="margin-bottom: 15px;">Your theory coursework is available in the <strong>Elevate LMS</strong> — all lessons, quizzes, and checkpoints are in your student portal.</p>
              <p style="text-align: center; margin-bottom: 0;">
                <a href="${params.dashboardUrl}" style="display: inline-block; padding: 12px 30px; background: #2563eb; color: white; text-decoration: none; border-radius: 6px; font-weight: bold;">Go to My Courses &rarr;</a>
              </p>
            </div>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
    <body style="font-family:Arial,sans-serif;line-height:1.6;color:#333">
      <div style="max-width:600px;margin:0 auto;padding:20px">
        <div style="background:#f97316;color:white;padding:30px;text-align:center"><h1>Welcome to ${PLATFORM_DEFAULTS.orgName}!</h1></div>
        <div style="padding:30px;background:#f9fafb">
          <h2>Hi ${params.name},</h2>
          <p>Congratulations! You've successfully enrolled in <strong>${params.programName}</strong>.</p>
          ${lmsSection}
          <p><strong>To get started:</strong></p>
          <ol><li>Click the button below to log in to your student portal</li><li>Complete the required orientation (about 10 minutes)</li><li>Once orientation is done, your courses will be unlocked</li></ol>
          <p style="text-align:center"><a href="${params.dashboardUrl}" style="display:inline-block;padding:12px 30px;background:#f97316;color:white;text-decoration:none;border-radius:6px;margin:20px 0">Log In to Student Portal</a></p>
          <p>If you have any questions, reply to this email or call ${PLATFORM_DEFAULTS.supportPhone}.</p>
          <p>Best regards,<br>The ${PLATFORM_DEFAULTS.orgName} Team</p>
        </div>
        <div style="padding:20px;text-align:center;color:#666;font-size:14px">
          <p>Elevate for Humanity Career &amp; Technical Institute<br>120 East Market Street, Suite 930, Indianapolis, IN 46204</p>
        </div>
      </div>
    </body></html>`;

  return sendEmail({ to: params.email, subject: `Welcome to ${params.programName}!`, html });
}

export async function sendCreatorApprovalEmail(params: { email: string; name: string }) {
  return sendEmail({
    to: params.email,
    subject: 'Your Creator Application Has Been Approved!',
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#10b981">Creator Application Approved!</h2><p>Hi ${params.name},</p><p>Your creator application has been approved. You can now start creating and selling courses.</p><p><a href="${process.env.NEXT_PUBLIC_SITE_URL}/creator/products" style="display:inline-block;padding:12px 30px;background:#10b981;color:white;text-decoration:none;border-radius:6px">Go to Creator Dashboard</a></p></div>`,
  });
}

export async function sendCreatorRejectionEmail(params: {
  email: string;
  name: string;
  reason: string;
}) {
  return sendEmail({
    to: params.email,
    subject: 'Creator Application Update',
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2>Creator Application Update</h2><p>Hi ${params.name},</p><p>We're unable to approve your application at this time.</p><p><strong>Reason:</strong> ${params.reason}</p><p>You're welcome to reapply in the future.</p></div>`,
  });
}

export async function sendPayoutConfirmationEmail(params: {
  email: string;
  name: string;
  amount: number;
  payoutId: string;
}) {
  return sendEmail({
    to: params.email,
    subject: `Payout Processed: $${params.amount.toFixed(2)}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#10b981">Payout Processed!</h2><p>Hi ${params.name},</p><div style="font-size:32px;font-weight:bold;color:#10b981;text-align:center;margin:20px 0">$${params.amount.toFixed(2)}</div><p><strong>Payout ID:</strong> ${params.payoutId}</p><p>Funds should arrive within 2-5 business days.</p></div>`,
  });
}

export async function sendProductApprovalEmail(params: {
  email: string;
  name: string;
  productName: string;
}) {
  return sendEmail({
    to: params.email,
    subject: `Product Approved: ${params.productName}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#10b981">Product Approved!</h2><p>Hi ${params.name},</p><p>Your product "<strong>${params.productName}</strong>" is now live on the marketplace.</p></div>`,
  });
}

export async function sendProductRejectionEmail(params: {
  email: string;
  name: string;
  productName: string;
  reason: string;
}) {
  return sendEmail({
    to: params.email,
    subject: `Product Needs Revision: ${params.productName}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2>Product Review Update</h2><p>Hi ${params.name},</p><p>Your product "<strong>${params.productName}</strong>" requires revisions.</p><p><strong>Reason:</strong> ${params.reason}</p></div>`,
  });
}

export async function sendMarketplaceSaleNotification(params: {
  creatorEmail: string;
  creatorName: string;
  productName: string;
  amount: number;
  buyerName: string;
}) {
  return sendEmail({
    to: params.creatorEmail,
    subject: `New Sale: ${params.productName}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#10b981">New Sale!</h2><p>Hi ${params.creatorName},</p><p><strong>Product:</strong> ${params.productName}</p><p><strong>Buyer:</strong> ${params.buyerName}</p><p><strong>Amount:</strong> <span style="font-size:24px;font-weight:bold;color:#10b981">$${params.amount.toFixed(2)}</span></p></div>`,
  });
}

export async function sendMarketplaceApplicationEmail(params: {
  adminEmail: string;
  applicantName: string;
  applicantEmail: string;
}) {
  return sendEmail({
    to: params.adminEmail,
    subject: 'New Creator Application',
    html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#10b981">New Creator Application</h2><p><strong>Name:</strong> ${params.applicantName}</p><p><strong>Email:</strong> ${params.applicantEmail}</p><p>Please review in the admin dashboard.</p></div>`,
  });
}
