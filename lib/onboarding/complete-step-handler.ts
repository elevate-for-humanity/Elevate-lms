import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import {
  computeProgressRollup,
  hasVerifiedStateFunding,
} from '@/lib/onboarding/step-state';

const LEARNER_STEPS = new Set([
  'profile',
  'agreements',
  'orientation',
  'documents',
  'handbook',
  'funding',
  'schedule',
]);

export async function handleLearnerOnboardingStep(req: Request) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();
    // Shared session resolution: an expired access token with a valid
    // refresh token authenticates instead of answering 401, and a
    // temporary verification failure answers a retryable 503.
    const session = await getVerifiedUser(supabase);
    if (session.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = session.user;
    if (session.status !== 'authenticated' || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const step = String(body?.step || '');
    const stepData = body?.data && typeof body.data === 'object' ? body.data : {};
    if (!LEARNER_STEPS.has(step)) {
      return NextResponse.json({ error: 'Invalid onboarding step' }, { status: 400 });
    }

    const { data: profile, error: profileReadError } = await supabase
      .from('profiles')
      .select('role, orientation_completed, orientation_completed_at, documents_submitted_at, agreements_signed_at')
      .eq('id', user.id)
      .maybeSingle();

    if (profileReadError) {
      logger.warn('[onboarding] profile read failed', profileReadError);
      return NextResponse.json({ error: 'Unable to verify learner profile' }, { status: 503 });
    }

    const blockedRoles = ['program_holder', 'employer', 'partner', 'admin', 'super_admin', 'staff'];
    if (profile?.role && blockedRoles.includes(profile.role)) {
      return NextResponse.json({ error: 'This onboarding flow is for learners only.' }, { status: 403 });
    }

    if (step === 'funding') {
      // A learner whose enrollment funding is state-funded AND verified by
      // staff (WIOA/WRG/WorkOne/JRI, funding_verified=true) has nothing to
      // confirm — the step is already satisfied by the enrollment record
      // (owner directive, Dec 8, 2026). Writing profiles.funding_confirmed
      // for them would also trip trg_enforce_profile_funding_confirmation,
      // which requires a verified participant_funding_authorizations row —
      // a different store from the enrollment verification — and would
      // default their funding_source to 'self_pay' below. Return success
      // without touching the profile; staff-side verification is unchanged.
      const { data: fundingEnrollment } = await supabase
        .from('program_enrollments')
        .select('funding_source, funding_verified')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (
        hasVerifiedStateFunding({
          fundingSource: fundingEnrollment?.funding_source,
          fundingVerified: fundingEnrollment?.funding_verified,
        })
      ) {
        return NextResponse.json({
          success: true,
          step,
          satisfiedByVerifiedFunding: true,
          allComplete: false,
        });
      }
    }

    const now = new Date().toISOString();
    // NOTE: status / is_complete / current_step are NOT written here. They
    // are derived from the step flags by computeProgressRollup after the
    // write below, so a later step can never reset a completed learner back
    // to 'in_progress' and current_step can never sit at 0 while later
    // steps verify complete.
    const progressUpdates: Record<string, unknown> = {
      user_id: user.id,
      role: profile?.role || 'student',
      step,
      updated_at: now,
    };

    if (step === 'profile') {
      progressUpdates.profile_completed = true;
      progressUpdates.profile_completed_at = now;
    }
    if (step === 'agreements') {
      progressUpdates.agreements_completed = true;
      progressUpdates.agreements_completed_at = now;
    }
    if (step === 'handbook') {
      progressUpdates.handbook_acknowledged = true;
      progressUpdates.handbook_acknowledged_at = now;
    }
    if (step === 'documents') {
      progressUpdates.documents_uploaded = true;
      progressUpdates.documents_uploaded_at = now;
    }
    if (step === 'orientation') {
      // Orientation lives on the progress row too (column added by the
      // 20261207160000 migration) so progress-derived rollups can see the
      // step every orientation writer records on the profile.
      progressUpdates.orientation_completed = true;
      progressUpdates.orientation_completed_at = now;
    }

    const { error: progressError } = await supabase
      .from('onboarding_progress')
      .upsert(progressUpdates, { onConflict: 'user_id' });

    if (progressError) {
      logger.error('[onboarding] onboarding progress write failed', progressError);
      return NextResponse.json({ error: 'Unable to save onboarding progress' }, { status: 503 });
    }

    const profileUpdates: Record<string, unknown> = { updated_at: now };
    if (step === 'agreements') profileUpdates.agreements_signed_at = now;
    if (step === 'documents') profileUpdates.documents_submitted_at = now;
    if (step === 'handbook') profileUpdates.handbook_acknowledged_at = now;
    if (step === 'orientation') {
      profileUpdates.orientation_completed = true;
      profileUpdates.orientation_completed_at = now;
    }
    if (step === 'funding') {
      profileUpdates.funding_confirmed = true;
      profileUpdates.funding_source = String((stepData as Record<string, unknown>).funding_source || 'self_pay');
    }
    if (step === 'schedule') {
      profileUpdates.schedule_selected = true;
      profileUpdates.cohort_start_date = (stepData as Record<string, unknown>).cohort_start_date || null;
      profileUpdates.schedule_preference = (stepData as Record<string, unknown>).schedule_preference || null;
    }

    const { error: profileWriteError } = await supabase
      .from('profiles')
      .update(profileUpdates)
      .eq('id', user.id);

    if (profileWriteError) {
      logger.error('[onboarding] profile update failed', profileWriteError);
      return NextResponse.json({ error: 'Unable to save onboarding milestone' }, { status: 503 });
    }

    if (step === 'orientation') {
      const { error: enrollmentError } = await supabase
        .from('program_enrollments')
        .update({
          enrollment_state: 'orientation',
          orientation_completed_at: now,
          next_required_action: 'DOCUMENTS',
          updated_at: now,
        })
        .eq('user_id', user.id)
        .in('enrollment_state', ['applied', 'onboarding', 'orientation']);

      if (enrollmentError) {
        logger.error('[onboarding] enrollment orientation update failed', enrollmentError);
        return NextResponse.json({ error: 'Unable to advance enrollment' }, { status: 503 });
      }
    }

    const [{ data: progress }, { data: refreshedProfile }] = await Promise.all([
      supabase
        .from('onboarding_progress')
        .select('status, profile_completed, agreements_completed, handbook_acknowledged, documents_uploaded, orientation_completed')
        .eq('user_id', user.id)
        .maybeSingle(),
      supabase
        .from('profiles')
        .select('orientation_completed, handbook_acknowledged_at')
        .eq('id', user.id)
        .maybeSingle(),
    ]);

    // One rollup for every writer: all five core steps, handbook included
    // (both learner checklists require it — previously a learner could be
    // marked fully complete with the handbook never acknowledged).
    // Orientation and handbook also honor the profile-side evidence the
    // step writes above, in case the progress mirror lags one write behind.
    const rollup = computeProgressRollup({
      profile_completed: progress?.profile_completed,
      agreements_completed: progress?.agreements_completed,
      handbook_acknowledged:
        progress?.handbook_acknowledged || refreshedProfile?.handbook_acknowledged_at,
      documents_uploaded: progress?.documents_uploaded,
      orientation_completed:
        progress?.orientation_completed || refreshedProfile?.orientation_completed,
    });

    // Completion is sticky: a learner already marked completed is never
    // downgraded by a later step write; the five-flag rollup governs
    // learners who are still in progress.
    const wasCompleted = progress?.status === 'completed';
    const effectiveComplete = wasCompleted || rollup.isComplete;

    await supabase
      .from('onboarding_progress')
      .update({
        status: effectiveComplete ? 'completed' : 'in_progress',
        is_complete: effectiveComplete,
        current_step: rollup.currentStep,
        completed: effectiveComplete,
        ...(rollup.isComplete && !wasCompleted ? { completed_at: now } : {}),
        updated_at: now,
      })
      .eq('user_id', user.id);

    const allComplete = effectiveComplete;

    if (allComplete) {
      await supabase
        .from('profiles')
        .update({ onboarding_completed: true, onboarding_completed_at: now, updated_at: now })
        .eq('id', user.id);
    }

    return NextResponse.json({ success: true, step, allComplete });
  } catch (error) {
    logger.error(
      '[onboarding] complete step failed',
      normalizeError(error, 'Complete step failed'),
      getErrorContext(error),
    );
    return NextResponse.json({ error: 'Failed to complete onboarding step' }, { status: 500 });
  }
}
