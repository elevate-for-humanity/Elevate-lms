import 'server-only';
import { logger } from '@/lib/logger';

/**
 * Consumer for the orphan job_queue types (shell audit 2026-12-12):
 * certificate_issued, welcome_email, send_email, provision_license,
 * suspend_license had producers and no consumer; course_ingestion rows
 * are resumable drafts (status = stage), so they are never claimed as
 * jobs — only stale drafts are dispositioned to failed.
 * application_submitted keeps its own dedicated processor.
 *
 * Claim is CAS on (status, attempts): two cron runners cannot execute
 * the same row. Failures retry with backoff until the attempt budget,
 * then land failed with last_error — never silently dropped, never
 * fake-completed. Stale welcome emails expire instead of sending late.
 */

export const JOB_QUEUE_CONSUMER_TYPES = [
  'certificate_issued',
  'welcome_email',
  'send_email',
  'provision_license',
  'suspend_license',
] as const;

export const WELCOME_EMAIL_STALE_MS = 14 * 24 * 60 * 60 * 1000;
export const INGESTION_DRAFT_STALE_MS = 30 * 24 * 60 * 60 * 1000;

type Db = { from: (table: string) => any };
type JobRow = {
  id: string;
  type: string;
  payload: Record<string, any> | null;
  status: string;
  attempts: number | null;
  max_attempts?: number | null;
  run_after: string | null;
  created_at: string | null;
  updated_at?: string | null;
};

export type JobQueueDeps = {
  sendEmail?: (options: { to: string; subject: string; html: string; text?: string }) => Promise<boolean>;
  now?: () => Date;
};

async function defaultSendEmail(options: { to: string; subject: string; html: string; text?: string }) {
  const { sendEmail } = await import('@/lib/email/service');
  return sendEmail(options);
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

async function handleJob(db: Db, job: JobRow, deps: JobQueueDeps, now: Date): Promise<'completed' | 'expired'> {
  const payload = job.payload ?? {};
  const send = deps.sendEmail ?? defaultSendEmail;
  switch (job.type) {
    case 'welcome_email': {
      const due = job.run_after ? Date.parse(job.run_after) : NaN;
      if (!Number.isNaN(due) && now.getTime() - due > WELCOME_EMAIL_STALE_MS) return 'expired';
      if (!payload.email) throw new Error('WELCOME_EMAIL_NO_RECIPIENT');
      const step = payload.step === 'day3' ? 'day3' : 'day1';
      const sent = await send({
        to: String(payload.email),
        subject: step === 'day3' ? `Checking in on ${payload.programName ?? 'your program'}` : `Getting started with ${payload.programName ?? 'your program'}`,
        html: `<p>Hi ${esc(payload.firstName ?? 'there')},</p><p>${step === 'day3' ? 'How is your first week going? Open your dashboard and finish your next lesson.' : 'Welcome aboard. Open your dashboard to start your first lesson and meet your program team.'}</p>`,
        text: `Hi ${payload.firstName ?? 'there'}, open your Elevate dashboard to continue ${payload.programName ?? 'your program'}.`,
      });
      if (!sent) throw new Error('WELCOME_EMAIL_SEND_FAILED');
      return 'completed';
    }
    case 'certificate_issued': {
      const learnerId = payload.learnerId ?? payload.userId;
      if (!payload.certificateId && !learnerId) throw new Error('CERTIFICATE_JOB_NO_IDENTITY');
      if (learnerId) {
        const { error } = await db.from('notifications').upsert(
          {
            user_id: learnerId,
            type: 'achievement',
            title: 'Certificate Issued!',
            message: `Congratulations! Your certificate${payload.credentialName ? ` for ${payload.credentialName}` : ''} is ready.`,
            action_url: payload.certificateUrl ?? null,
            metadata: { certificate_id: payload.certificateId ?? null },
            idempotency_key: `certificate-issued:${payload.certificateId ?? job.id}`,
          },
          { onConflict: 'idempotency_key', ignoreDuplicates: true },
        );
        if (error) throw new Error(`CERTIFICATE_NOTIFICATION_FAILED: ${error.message}`);
      }
      if (payload.learnerEmail) {
        const sent = await send({
          to: String(payload.learnerEmail),
          subject: 'Your certificate is ready',
          html: `<p>Hi ${esc(payload.learnerName ?? 'there')},</p><p>Your certificate${payload.credentialName ? ` for ${esc(payload.credentialName)}` : ''} has been issued.${payload.certificateUrl ? ` <a href="${esc(payload.certificateUrl)}">View it here</a>.` : ''}</p>`,
        });
        if (!sent) throw new Error('CERTIFICATE_EMAIL_SEND_FAILED');
      }
      return 'completed';
    }
    case 'send_email': {
      if (!payload.to || !payload.subject) throw new Error('SEND_EMAIL_NO_RECIPIENT_OR_SUBJECT');
      const sent = await send({
        to: String(payload.to),
        subject: String(payload.subject),
        html: String(payload.html ?? payload.text ?? ''),
        text: payload.text ? String(payload.text) : undefined,
      });
      if (!sent) throw new Error('SEND_EMAIL_FAILED');
      return 'completed';
    }
    case 'provision_license':
    case 'suspend_license': {
      const licenseId = payload.licenseId ?? payload.managedLicenseId;
      const organizationId = payload.organizationId ?? payload.organization_id;
      if (!licenseId && !organizationId) throw new Error(`${job.type.toUpperCase()}_NO_LICENSE_IDENTITY`);
      let query = db.from('managed_licenses').update({
        status: job.type === 'provision_license' ? 'active' : 'suspended',
        updated_at: now.toISOString(),
      });
      query = licenseId ? query.eq('id', licenseId) : query.eq('organization_id', organizationId);
      const { data, error } = await query.select('id');
      if (error) throw new Error(`${job.type.toUpperCase()}_FAILED: ${error.message}`);
      if (!data?.length) throw new Error(`${job.type.toUpperCase()}_LICENSE_NOT_FOUND`);
      return 'completed';
    }
    default:
      throw new Error(`JOB_TYPE_NO_HANDLER: ${job.type}`);
  }
}

export async function processJobQueue(db: Db, deps: JobQueueDeps = {}, limit = 25) {
  const now = (deps.now ?? (() => new Date()))();
  const staleProcessingBefore = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  const { data: jobs, error } = await db
    .from('job_queue')
    .select('*')
    .in('type', [...JOB_QUEUE_CONSUMER_TYPES])
    .in('status', ['pending', 'processing'])
    .lte('run_after', now.toISOString())
    .order('created_at', { ascending: true })
    .limit(Math.max(1, Math.min(limit, 100)));
  if (error) throw new Error(`JOB_QUEUE_FETCH_FAILED: ${error.message}`);

  const summary = { scanned: jobs?.length ?? 0, completed: 0, expired: 0, retried: 0, failed: 0, skipped: 0 };
  for (const job of (jobs ?? []) as JobRow[]) {
    if (job.status === 'processing' && job.updated_at && job.updated_at > staleProcessingBefore) {
      summary.skipped += 1;
      continue;
    }
    const attempts = Number(job.attempts ?? 0);
    const budget = Number(job.max_attempts ?? 5) || 5;
    // CAS claim
    const { data: claimed, error: claimError } = await db
      .from('job_queue')
      .update({ status: 'processing', attempts: attempts + 1, updated_at: now.toISOString() })
      .eq('id', job.id)
      .eq('status', job.status)
      .eq('attempts', attempts)
      .select('id')
      .maybeSingle();
    if (claimError || !claimed) {
      summary.skipped += 1;
      continue;
    }
    try {
      const outcome = await handleJob(db, job, deps, now);
      const { error: doneError } = await db
        .from('job_queue')
        .update({
          status: outcome === 'expired' ? 'failed' : 'completed',
          processed_at: now.toISOString(),
          updated_at: now.toISOString(),
          last_error: outcome === 'expired' ? 'WELCOME_EMAIL_EXPIRED_STALE: not sent late' : null,
        })
        .eq('id', job.id)
        .eq('status', 'processing')
        .eq('attempts', attempts + 1);
      if (doneError) throw new Error(`JOB_QUEUE_COMPLETE_WRITE_FAILED: ${doneError.message}`);
      if (outcome === 'expired') summary.expired += 1;
      else summary.completed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const exhausted = attempts + 1 >= budget;
      await db
        .from('job_queue')
        .update({
          status: exhausted ? 'failed' : 'pending',
          run_after: new Date(now.getTime() + 5 * 60 * 1000 * (attempts + 1)).toISOString(),
          updated_at: now.toISOString(),
          last_error: message.slice(0, 1000),
        })
        .eq('id', job.id)
        .eq('status', 'processing')
        .eq('attempts', attempts + 1);
      if (exhausted) summary.failed += 1;
      else summary.retried += 1;
      logger.warn('[job-queue] job failed', { jobId: job.id, type: job.type, exhausted, error: message });
    }
  }

  // course_ingestion drafts: disposition stale ones, never execute them.
  const draftCutoff = new Date(now.getTime() - INGESTION_DRAFT_STALE_MS).toISOString();
  const { data: staleDrafts, error: draftError } = await db
    .from('job_queue')
    .update({
      status: 'failed',
      processed_at: now.toISOString(),
      updated_at: now.toISOString(),
      last_error: 'COURSE_INGESTION_DRAFT_EXPIRED: resumable draft older than 30 days',
    })
    .eq('type', 'course_ingestion')
    .in('status', ['pending', 'summarizing', 'extracting'])
    .lt('created_at', draftCutoff)
    .select('id');
  if (draftError) logger.warn('[job-queue] stale ingestion draft sweep failed', draftError);
  return { ...summary, ingestionDraftsExpired: staleDrafts?.length ?? 0 };
}
