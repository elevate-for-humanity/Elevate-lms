import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail } from '@/lib/email/sendgrid';
import { logger } from '@/lib/logger';
import { programHolderReferralsReady } from './referral-readiness';

export type HolderApplicationCopy = {
  id: string;
  programId?: string | null;
  programSlug: string;
  name: string;
  email: string;
  phone: string;
  userId?: string | null;
};
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] || char,
  );

const OWNER_ROLES = ['owner', 'primary', 'training_provider'];

/**
 * Copies a student application into the dashboard of the one accountable
 * training holder for its program (Elizabeth, 2026-12-12: "applications
 * should copy into dashboards").
 *
 * This mirrors the database routing trigger
 * (route_application_to_program_holder_v1): primary owner first, then the
 * earliest active owner/training-provider assignment; regional/state
 * coordinators never receive the owner queue, and Achieve only receives CNA
 * applications once its agreement receipts are ready. The dashboard copy is
 * not opt-in — a holder must see applications for their own program — but
 * the email copy still requires the holder's explicit
 * features.application_copies opt-in, so applicant contact details are not
 * pushed to inboxes that never asked for them.
 */
export async function copyApplicationToProgramHolders(
  db: SupabaseClient,
  application: HolderApplicationCopy,
) {
  let program: { id: string; title: string } | null = null;
  const lookups: Array<() => PromiseLike<{ data: unknown; error: unknown }>> = [];
  if (application.programId) {
    lookups.push(() =>
      db.from('programs').select('id,title').eq('id', application.programId).maybeSingle(),
    );
  }
  if (application.programSlug) {
    // program_interest is not always a slug (e.g. "cna-cert", or a program
    // title), so fall back to an exact title/name match before giving up.
    lookups.push(() =>
      db.from('programs').select('id,title').eq('slug', application.programSlug).maybeSingle(),
    );
    lookups.push(() =>
      db.from('programs').select('id,title').ilike('title', application.programSlug).maybeSingle(),
    );
    lookups.push(() =>
      db.from('programs').select('id,title').ilike('name', application.programSlug).maybeSingle(),
    );
  }
  for (const lookup of lookups) {
    const { data, error } = await lookup();
    if (error) throw new Error('Application copy program could not be verified.');
    if (data) {
      program = data as { id: string; title: string };
      break;
    }
  }
  if (!program) return;

  const { data: assignments, error: assignmentError } = await db
    .from('program_holder_programs')
    .select('program_holder_id,role_in_program,is_primary,created_at')
    .eq('program_id', program.id)
    .eq('status', 'active');
  if (assignmentError) throw new Error('Application copy assignments could not load.');
  const ownerAssignments = (assignments || [])
    .filter((row: any) =>
      OWNER_ROLES.includes(String(row.role_in_program || 'owner').toLowerCase()),
    )
    .sort((a: any, b: any) => {
      if (Boolean(a.is_primary) !== Boolean(b.is_primary)) return a.is_primary ? -1 : 1;
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    });
  const ids = [...new Set(ownerAssignments.map((row: any) => row.program_holder_id))];
  if (!ids.length) return;

  const { data: holders, error: holderError } = await db
    .from('program_holders')
    .select('id,status,contact_email,features,mou_signed')
    .in('id', ids)
    .in('status', ['active', 'approved', 'approved_pending_mou']);
  if (holderError) throw new Error('Application copy recipients could not load.');
  const holderById = new Map((holders || []).map((holder: any) => [holder.id, holder]));

  let holder: any = null;
  for (const id of ids) {
    const candidate = holderById.get(id);
    if (!candidate) continue;
    // Coordinators observe a region; they are not the training owner and
    // must not receive the applicant queue (isolation).
    if (candidate.features?.regional_assignment?.all_programs_in_region === true) continue;
    if (/coordinator/i.test(String(candidate.features?.approved_role || ''))) continue;
    if (!(await programHolderReferralsReady(db, candidate.id, candidate))) continue;
    holder = candidate;
    break;
  }
  if (!holder) return;

  const { data: existing, error: existingError } = await db
    .from('program_holder_students')
    .select('id')
    .eq('program_holder_id', holder.id)
    .eq('application_id', application.id)
    .maybeSingle();
  if (existingError) throw new Error('Application copy could not be checked.');
  if (!existing) {
    const { error } = await db.from('program_holder_students').insert({
      program_holder_id: holder.id,
      application_id: application.id,
      program_id: program.id,
      user_id: application.userId || null,
      student_id: application.userId || null,
      applicant_name: application.name,
      applicant_email: application.email,
      applicant_phone: application.phone,
      status: 'applied',
      application_status: 'submitted',
      label: 'Student application',
    });
    if (error && error.code !== '23505') throw new Error('Application copy could not be saved.');
  }

  if (
    holder.features?.application_copies !== true ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(holder.contact_email || '')
  )
    return;
  const subject = `Application copy [${application.id}]: ${program.title}`;
  const { data: sent, error: sentError } = await db
    .from('email_logs')
    .select('id')
    .eq('recipient_email', holder.contact_email)
    .eq('subject', subject)
    .in('status', ['accepted', 'sent', 'delivered'])
    .limit(1);
  if (sentError) throw new Error('Application copy delivery history could not load.');
  if (sent?.length) return;
  const result = await sendEmail({
    to: holder.contact_email,
    subject,
    replyTo: application.email,
    singleAttempt: true,
    html: `<h2>New application: ${escape(program.title)}</h2><p><strong>Name:</strong> ${escape(application.name)}</p><p><strong>Email:</strong> ${escape(application.email)}</p><p><strong>Phone:</strong> ${escape(application.phone)}</p><p><strong>Application:</strong> ${escape(application.id)}</p><p><a href="https://app.elevateforhumanity.org/program-holder/students/pending">Open your applications dashboard</a></p>`,
  });
  if (!result.success)
    logger.error('[applications] program holder copy email failed', undefined, {
      applicationId: application.id,
      holderId: holder.id,
      error: result.error,
    });
}
