'use server';

import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { computeProgressRollup } from '@/lib/onboarding/step-state';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export async function acknowledgeLearnerOrientation(
  _previous: { error: string },
  form: FormData,
): Promise<{ error: string }> {
  if (form.get('reviewed') !== 'yes') {
    return { error: 'Review the orientation and check the acknowledgement before continuing.' };
  }
  const session = await createClient();
  const verifiedSession = await getVerifiedUser(session);
  if (verifiedSession.status === 'verification_unavailable') {
    return { error: 'Sign-in verification is temporarily unavailable. Please try again shortly.' };
  }
  const user = verifiedSession.user;
  if (!user) return { error: 'Sign in again before completing orientation.' };
  const { data: profile, error: profileReadError } = await session
    .from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profileReadError || !profile) return { error: 'Your learner profile could not be verified.' };
  if (!['student', 'learner', 'apprentice', 'barber_apprentice', 'cosmetology_apprentice'].includes(profile.role)) {
    return { error: 'Only the learner can acknowledge their orientation.' };
  }
  // Verify ownership through the learner's session before any privileged write.
  const { data: enrollments, error: enrollmentReadError } = await session
    .from('program_enrollments').select('id')
    .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
    .in('status', ['active', 'enrolled', 'in_progress', 'pending', 'onboarding', 'orientation', 'applied'])
    .is('revoked_at', null).is('suspended_at', null).is('cancelled_at', null);
  if (enrollmentReadError || !enrollments?.length) {
    return { error: 'An active learner enrollment could not be verified. Contact learner support.' };
  }
  try {
    const db = await requireAdminClient();
    const now = new Date().toISOString();
    const { data: saved, error: enrollmentError } = await db
      .from('program_enrollments').update({ orientation_completed_at: now })
      .in('id', enrollments.map((row) => row.id))
      .or(`user_id.eq.${user.id},student_id.eq.${user.id}`)
      .is('revoked_at', null).is('suspended_at', null).is('cancelled_at', null)
      .select('id');
    if (enrollmentError || saved?.length !== enrollments.length) throw new Error('Enrollment save failed');
    const { data: savedProfile, error: profileError } = await db.from('profiles')
      .update({ orientation_completed: true, orientation_completed_at: now, updated_at: now })
      .eq('id', user.id).select('id').maybeSingle();
    if (profileError || !savedProfile) throw new Error('Profile save failed');
    const { data: previousProgress, error: progressReadError } = await db.from('onboarding_progress')
      .select('status,profile_completed,agreements_completed,handbook_acknowledged,documents_uploaded,orientation_completed')
      .eq('user_id', user.id).maybeSingle();
    if (progressReadError) throw new Error('Progress read failed');
    // One row per learner (onConflict user_id) with the orientation flag —
    // the same shape the step-complete handler writes. Previously this
    // upsert carried no flag at all, so progress-derived checklists could
    // never see an orientation completed on this surface.
    const rollup = computeProgressRollup({
      profile_completed: previousProgress?.profile_completed,
      agreements_completed: previousProgress?.agreements_completed,
      handbook_acknowledged: previousProgress?.handbook_acknowledged,
      documents_uploaded: previousProgress?.documents_uploaded,
      orientation_completed: true,
    });
    // Completion is sticky: a learner already marked completed is never
    // downgraded by a later step write (the rollup governs learners who
    // are still in progress).
    const wasCompleted = previousProgress?.status === 'completed';
    const isComplete = wasCompleted || rollup.isComplete;
    const { error: progressError } = await db.from('onboarding_progress').upsert({
      user_id: user.id, step: 'orientation',
      orientation_completed: true, orientation_completed_at: now,
      status: isComplete ? 'completed' : 'in_progress', is_complete: isComplete,
      current_step: rollup.currentStep, completed: isComplete,
      ...(rollup.isComplete && !wasCompleted ? { completed_at: now } : {}),
      updated_at: now,
    }, { onConflict: 'user_id' });
    if (progressError) throw new Error('Progress save failed');
    if (rollup.isComplete) {
      const { error: completeError } = await db.from('profiles')
        .update({ onboarding_completed: true, onboarding_completed_at: now, updated_at: now })
        .eq('id', user.id);
      if (completeError) throw new Error('Completion save failed');
    }
  } catch {
    return { error: 'Orientation could not be fully saved. Please retry or contact learner support.' };
  }
  // Other onboarding, document review, and course completion remain unchanged.
  revalidatePath('/lms/orientation');
  revalidatePath('/lms/onboarding');
  revalidatePath('/lms/dashboard');
  redirect('/lms/onboarding');
}
