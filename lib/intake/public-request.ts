/**
 * Shared helpers for the marketing public-intake endpoints built
 * 2026-12-12 (shell audit M1/M2): compliance reports, advising and
 * licensing requests, event/webinar registration, staff add-student.
 *
 * Contract for every caller: success is returned ONLY after a durable
 * database row exists. Notification email is attempted after the insert
 * and its outcome is recorded on the row / returned to the caller —
 * a failed notification never turns a saved record into a fake failure,
 * and a failed insert never becomes a fake success.
 */
import { NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { sendEmail } from '@/lib/email/sendgrid';
import { logger } from '@/lib/logger';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export function clean(value: unknown, max = 2000): string {
  return String(value ?? '').trim().slice(0, max);
}

export function validEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function unavailable(what: string) {
  return NextResponse.json(
    { ok: false, error: `${what} is temporarily unavailable. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
    { status: 503 },
  );
}

export async function requireDb(what: string) {
  const db = await getAdminClient();
  if (!db) return { db: null, response: unavailable(what) };
  return { db, response: null };
}

/** Authenticated user from the request session, or a 401 response. */
export async function requireUser() {
  const supabase = await createClient();
  const verified = await getVerifiedUser(supabase);
  if (verified.status === 'verification_unavailable') {
    return { user: null, response: unavailable('Sign-in verification') };
  }
  if (verified.error || !verified.user) {
    return {
      user: null,
      response: NextResponse.json({ ok: false, error: 'Please sign in and try again.' }, { status: 401 }),
    };
  }
  return { user: verified.user, response: null };
}

export const STAFF_ROLES = ['admin', 'super_admin', 'staff', 'org_admin'] as const;

/** Authenticated staff/admin user, or a 401/403 response. */
export async function requireStaff(db: any) {
  const { user, response } = await requireUser();
  if (!user) return { user: null, role: null, response };
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  const role = profile?.role ?? null;
  if (!role || !(STAFF_ROLES as readonly string[]).includes(role)) {
    return {
      user: null,
      role,
      response: NextResponse.json({ ok: false, error: 'Staff access is required.' }, { status: 403 }),
    };
  }
  return { user, role, response: null };
}

/**
 * Notify a department mailbox about a saved intake row. Returns true only
 * when the provider accepted the message; never throws.
 */
export async function notifyMailbox(params: {
  to: string;
  subject: string;
  lines: Array<[string, string]>;
  replyTo?: string;
}): Promise<boolean> {
  try {
    const rows = params.lines
      .filter(([, value]) => value)
      .map(([label, value]) => `<p><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`)
      .join('');
    const result = await sendEmail({
      to: params.to,
      from: `Elevate Website <info@${PLATFORM_DEFAULTS.canonicalDomain}>`,
      ...(params.replyTo && validEmail(params.replyTo) ? { replyTo: params.replyTo } : {}),
      subject: params.subject,
      html: `${rows}<hr><p><em>Submitted from ${PLATFORM_DEFAULTS.canonicalDomain}</em></p>`,
    });
    if (!result.success) {
      logger.error('[intake] notification not accepted', { to: params.to, error: result.error });
      return false;
    }
    return true;
  } catch (error) {
    logger.error('[intake] notification failed', {
      to: params.to,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
