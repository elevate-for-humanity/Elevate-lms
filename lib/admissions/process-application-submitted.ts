import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { resolveCanonicalSlug } from '@/lib/programs/slug';
import { generateDeterministicId } from '@/lib/utils/id-generator';
import { ensureApplicationBinderChecklist } from '@/lib/admissions/on-application-submitted';
import { isFixtureEmail } from '@/lib/admissions/fixture-email';

export interface ApplicationSubmittedPayload {
  applicationId: string;
  programSlug: string | null;
  email: string;
  firstName: string;
  lastName: string;
  fundingType: string | null;
}

export async function processApplicationSubmitted(db: SupabaseClient, payload: ApplicationSubmittedPayload) {
  const { applicationId, email, fundingType } = payload;

  let stage = 'APPLICATION';
  logger.info('[process-application-submissions] Processing application', { applicationId });

  try {
    // Use the saved canonical application as evidence, never trust the queue
    // payload alone for attribution, identity or staff access decisions.
    const { data: application, error: applicationError } = await db
      .from('applications')
      .select('id, email, phone, first_name, last_name, source, program_interest, program_slug, program_id, advisor_assigned, user_id, status, enrollment_id, revoked_at, duplicate_of_application_id, created_at')
      .eq('id', applicationId)
      .maybeSingle();
    if (applicationError) throw applicationError;
    // Cleanup may already have removed the disposable application. A real
    // row with a conflicting payload must still fail the identity check.
    if (!application && isFixtureEmail(email)) return { success: true, skippedFixture: true };
    if (!application) throw new Error('APPLICATION_NOT_FOUND');
    if (application.email?.trim().toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error('APPLICATION_IDENTITY_MISMATCH');
    }
    // Older producers may already have queued a fixture. Check the saved
    // identity before any lead, task, document or interview writes.
    if (isFixtureEmail(application.email)) {
      return { success: true, skippedFixture: true };
    }

    // A queued delivery can outlive the application's intake eligibility.
    if (application.duplicate_of_application_id || application.revoked_at
        || ['duplicate', 'revoked'].includes(application.status)) {
      return { success: true };
    }

    stage = 'PROGRAM';
    const savedProgram = application.program_slug?.trim() || application.program_interest?.trim();
    const programQuery = db.from('programs').select('id,slug');
    const { data: program, error: programError } = await (application.program_id
      ? programQuery.eq('id', application.program_id)
      : programQuery.eq('slug', resolveCanonicalSlug(savedProgram || ''))).maybeSingle();
    if (programError) throw programError;
    if (!program) throw new Error('PROGRAM_REVIEW_REQUIRED');

    stage = 'BINDER';
    await ensureApplicationBinderChecklist(db, program.slug);

    // 1. Create or reconcile the existing CRM lead, respecting the unique
    // email contract and never downgrading an already advanced lead stage.
    stage = 'CRM';
    const normalizedEmail = application.email.trim().toLowerCase();
    const { data: existingLead, error: leadLookupError } = await db
      .from('crm_leads')
      .select('id, stage, status, owner_user_id, application_id, enrollment_id, profile_id')
      .eq('email', normalizedEmail)
      .limit(1)
      .maybeSingle();
    if (leadLookupError) throw leadLookupError;

    let ownerId = application.advisor_assigned || null;
    type ExistingLead = NonNullable<typeof existingLead>;
    async function linkExistingLead(lead: ExistingLead) {
      if (lead.profile_id && application.user_id && lead.profile_id !== application.user_id) return;
      if (lead.application_id && lead.application_id !== applicationId) {
        // Each email has one lead. An old delivery must never detach another
        // confirmed enrollment or take ownership from a later application.
        if (lead.enrollment_id || lead.stage === 'converted' || lead.status === 'won') return;
        const prior = await db.from('applications')
          .select('created_at, enrollment_id, duplicate_of_application_id').eq('id', lead.application_id).maybeSingle();
        if (prior.error) throw prior.error;
        if (!prior.data?.created_at || prior.data.enrollment_id || !(application.created_at > prior.data.created_at)) return;
        if (prior.data.duplicate_of_application_id && prior.data.duplicate_of_application_id !== applicationId) return;
      }
      let update = db.from('crm_leads').update({
        application_id: applicationId,
        ...(lead.application_id !== applicationId ? { program_slug: program.slug } : {}),
        ...(!lead.profile_id && application.user_id ? { profile_id: application.user_id } : {}),
        last_contact_at: new Date().toISOString(),
        ...(lead.stage === 'new' ? { stage: 'application_received' } : {}),
        ...(lead.status === 'new' ? { status: 'in_progress' } : {}),
      }).eq('id', lead.id).eq('stage', lead.stage).eq('status', lead.status);
      update = lead.application_id ? update.eq('application_id', lead.application_id) : update.is('application_id', null);
      update = lead.profile_id ? update.eq('profile_id', lead.profile_id) : update.is('profile_id', null);
      update = lead.enrollment_id ? update.eq('enrollment_id', lead.enrollment_id) : update.is('enrollment_id', null);
      const result = await update.select('id').maybeSingle();
      if (result.error) throw result.error;
      if (!result.data) throw new Error('CRM lead changed during reconciliation');
      ownerId = lead.owner_user_id || application.advisor_assigned || null;
    }
    if (existingLead) {
      await linkExistingLead(existingLead);
    } else {
      const { error: leadInsertError } = await db.from('crm_leads').insert({
        full_name: [application.first_name, application.last_name].filter(Boolean).join(' '),
        email: normalizedEmail,
        phone: application.phone,
        source: application.source || 'website',
        program_slug: program.slug,
        stage: 'application_received',
        status: 'in_progress',
        application_id: applicationId,
        owner_user_id: ownerId,
        profile_id: application.user_id || null,
      });
      if (leadInsertError) {
        if (leadInsertError.code !== '23505') throw leadInsertError;
        // On concurrent email-unique insertion, recover the winning row and
        // link this canonical application instead of falsely reporting success.
        const { data: winningLead, error: recoveryError } = await db
          .from('crm_leads').select('id, stage, status, owner_user_id, application_id, enrollment_id, profile_id')
          .eq('email', normalizedEmail).limit(1).maybeSingle();
        if (recoveryError || !winningLead) throw new Error('CRM lead conflict could not be reconciled');
        await linkExistingLead(winningLead);
      }
    }

    // Email is unique across leads, so a genuine enrollment may belong to an
    // application whose lead was claimed by a different submission.
    stage = 'ENROLLMENT';
    let alreadyEnrolled = false;
    if (application.enrollment_id && application.user_id && ['approved', 'enrolled'].includes(application.status)
        && normalizedEmail
        && (application.program_id || application.program_slug === program.slug)
        && (!application.program_slug || application.program_slug === program.slug)) {
      const { data: enrollment, error } = await db.from('program_enrollments')
        .select('user_id, student_id, program_slug, enrollment_state')
        .eq('id', application.enrollment_id).eq('program_id', program.id)
        .in('status', ['active', 'enrolled', 'paused', 'completed', 'graduated'])
        .is('revoked_at', null).is('cancelled_at', null).maybeSingle();
      if (error) throw error;
      if (enrollment && (enrollment.user_id ?? enrollment.student_id) === application.user_id
          && (!enrollment.student_id || enrollment.student_id === application.user_id)
          && (!enrollment.program_slug || enrollment.program_slug === program.slug)
          && !['withdrawn', 'cancelled', 'revoked', 'refunded'].includes(enrollment.enrollment_state)) {
        const profile = await db.from('profiles').select('email').eq('id', application.user_id).maybeSingle();
        if (profile.error) throw profile.error;
        alreadyEnrolled = profile.data?.email?.trim().toLowerCase() === normalizedEmail;
      }
    }

    // 2. Create admission checklist tasks
    stage = 'TASKS';
    const checklistItems = alreadyEnrolled ? [] : [
      { title: 'Review application', description: 'Review submitted application and verify completeness', priority: 'high' },
      { title: 'Verify funding eligibility', description: `Check ${fundingType || 'self-pay'} funding status`, priority: 'high' },
      { title: 'Schedule interview', description: 'Contact applicant to schedule enrollment interview', priority: 'medium' },
      { title: 'Collect documents', description: 'Request required documents for digital binder', priority: 'medium' },
      { title: 'Send welcome packet', description: 'Send enrollment information and next steps', priority: 'low' },
    ];

    // Keep earlier review tasks (including completed tasks) instead of
    // creating a second differently titled review for the same application.
    const { data: priorTasks, error: priorTasksError } = await db.from('tasks')
      .select('id,title').eq('related_type', 'application').eq('related_id', applicationId);
    if (priorTasksError) throw priorTasksError;
    for (const item of checklistItems) {
      if (item.title === 'Review application' && priorTasks?.some(task =>
        task.title === item.title || task.title?.startsWith('Review application from '))) continue;
      // A prior worker may have completed some tasks before failing. Replays
      // must not create another checklist for the same application.
      const { data: existingTask, error: taskLookupError } = await db.from('tasks')
        .select('id')
        .eq('related_type', 'application')
        .eq('related_id', applicationId)
        .eq('title', item.title)
        .limit(1)
        .maybeSingle();
      if (taskLookupError) throw taskLookupError;
      if (existingTask) continue;
      const { error: taskError } = await db.from('tasks').upsert({
        id: generateDeterministicId(`admissions:${applicationId}:task:${item.title}`),
        program_id: program.id,
        instructions: item.description,
        title: item.title,
        description: item.description,
        priority: item.priority,
        status: 'pending',
        related_type: 'application',
        related_id: applicationId,
        assigned_to: ownerId,
        due_days: item.priority === 'high' ? 2 : 7,
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (taskError) throw taskError;
    }
    logger.info('[process-application-submissions] Checklist created', { applicationId, itemCount: checklistItems.length });

    stage = 'TIMELINE';
    // 3. Create timeline event
    const { data: priorEvent, error: eventLookupError } = await db
      .from('timeline_events').select('id')
      .eq('entity_type', 'application').eq('entity_id', applicationId)
      .eq('event_type', 'application_submitted').limit(1).maybeSingle();
    if (eventLookupError) throw eventLookupError;
    if (!priorEvent) {
      const { error: timelineError } = await db.from('timeline_events').upsert({
        id: generateDeterministicId(`admissions:${applicationId}:timeline:submitted`),
        entity_type: 'application',
        entity_id: applicationId,
        event_type: 'application_submitted',
        title: 'Application Submitted',
        description: `Application submitted for ${program.slug}`,
        metadata: { programSlug: program.slug, fundingType, firstName: application.first_name, lastName: application.last_name },
      }, { onConflict: 'id', ignoreDuplicates: true });
      if (timelineError) throw timelineError;
    }

    stage = 'PARIS';
    // 4. Queue PARIS analysis (if PARIS is configured)
    // Queue one PARIS analysis per application only if one is not already
    // recorded. This is a request, not evidence that PARIS accepted a repair.
    if (process.env.PARIS_APPLICATION_ANALYSIS_ENABLED === 'true') {
      const { data: priorParisJob, error: parisLookupError } = await db.from('job_queue')
        .select('id').eq('type', 'paris_analyze_application')
        .contains('payload', { applicationId }).limit(1).maybeSingle();
      if (parisLookupError) throw parisLookupError;
      if (!priorParisJob) {
        const { error: parisQueueError } = await db.from('job_queue').upsert({
          id: generateDeterministicId(`admissions:${applicationId}:paris-analysis`),
          type: 'paris_analyze_application',
          payload: { applicationId, programSlug: program.slug },
          run_after: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
        }, { onConflict: 'id', ignoreDuplicates: true });
        if (parisQueueError) throw parisQueueError;
      }
    }

    logger.info('[process-application-submissions] Application processed successfully', { applicationId });
    return { success: true };
  } catch (error) {
    // Keep only a known stage and machine code. Database messages/details may
    // contain applicant values and must never enter the queue failure ledger.
    const rawCode = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
    const dbCode = /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(rawCode) ? rawCode : null;
    const knownError = error instanceof Error && ['APPLICATION_NOT_FOUND', 'APPLICATION_IDENTITY_MISMATCH', 'PROGRAM_REVIEW_REQUIRED'].includes(error.message)
      ? error.message : null;
    const code = knownError === 'PROGRAM_REVIEW_REQUIRED' ? 'ADMISSIONS_PROGRAM_REVIEW_REQUIRED'
      : `ADMISSIONS_${stage}_${dbCode || knownError || 'UNAVAILABLE'}`;
    const retryable = dbCode
      ? /^(08|40|53)/.test(dbCode) || ['55P03', '57014', '57P01', '57P02', '57P03', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'].includes(dbCode)
      : !knownError;
    logger.error('[process-application-submissions] Failed to process application', undefined, { applicationId, stage, code });
    return { success: false, error: code, retryable };
  }
}
