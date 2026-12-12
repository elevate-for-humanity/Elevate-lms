import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendEmail } from '@/lib/email';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const ADMIN_EMAIL = 'elevate4humanityedu@gmail.com';
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;

const STEP_LABELS: Record<string, string> = {
  profile: 'Profile Completed',
  agreements: 'Agreements Signed',
  handbook: 'Handbook Acknowledged',
  documents: 'Documents Uploaded',
  orientation: 'Orientation Completed',
};

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  try {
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

    const { step } = await request.json();

    if (!step || !STEP_LABELS[step]) {
      return NextResponse.json({ error: 'Invalid step' }, { status: 400 });
    }

    // Get student info from application
    const { data: app } = await supabase
      .from('applications')
      .select('first_name, last_name, email, program_interest')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!app) {
      return NextResponse.json({ error: 'No application found' }, { status: 404 });
    }

    const programLabel = (app.program_interest || 'Unknown Program').replace(/-/g, ' ');
    const stepLabel = STEP_LABELS[step];

    // Check remaining steps from the single onboarding_progress flag row
    // (one row per learner). This route previously read per-step rows via
    // (step, completed) columns — a second row model the step writers do
    // not produce, so the checklist in this email almost always showed
    // every step incomplete.
    const REQUIRED_STEPS = ['profile', 'agreements', 'handbook', 'documents', 'orientation'];
    const { data: progressRow } = await supabase
      .from('onboarding_progress')
      .select('profile_completed, agreements_completed, handbook_acknowledged, documents_uploaded, orientation_completed')
      .eq('user_id', user.id)
      .maybeSingle();

    const completedSet = new Set<string>();
    if (progressRow?.profile_completed) completedSet.add('profile');
    if (progressRow?.agreements_completed) completedSet.add('agreements');
    if (progressRow?.handbook_acknowledged) completedSet.add('handbook');
    if (progressRow?.documents_uploaded) completedSet.add('documents');
    if (progressRow?.orientation_completed) completedSet.add('orientation');
    const completedCount = completedSet.size;
    const totalRequired = REQUIRED_STEPS.length;
    const remaining = totalRequired - completedCount;

    await sendEmail({
      to: ADMIN_EMAIL,
      subject: `[ONBOARDING] ${app.first_name} ${app.last_name} — ${stepLabel} (${completedCount}/${totalRequired})`,
      html: [
        `<h3>Onboarding Step Completed</h3>`,
        `<p><strong>${app.first_name} ${app.last_name}</strong> completed: <strong>${stepLabel}</strong></p>`,
        `<table style="border-collapse:collapse;width:100%;max-width:500px">`,
        `<tr><td style="padding:6px;font-weight:bold">Student</td><td style="padding:6px">${app.first_name} ${app.last_name}</td></tr>`,
        `<tr><td style="padding:6px;font-weight:bold">Email</td><td style="padding:6px"><a href="mailto:${app.email}">${app.email}</a></td></tr>`,
        `<tr><td style="padding:6px;font-weight:bold">Program</td><td style="padding:6px">${programLabel}</td></tr>`,
        `<tr><td style="padding:6px;font-weight:bold">Step Completed</td><td style="padding:6px;color:#16a34a;font-weight:bold">${stepLabel}</td></tr>`,
        `<tr><td style="padding:6px;font-weight:bold">Progress</td><td style="padding:6px">${completedCount} of ${totalRequired} steps complete</td></tr>`,
        `</table>`,
        `<h4>Onboarding Checklist</h4>`,
        `<ul>`,
        `<li>${completedSet.has('profile') ? '✅' : '⬜'} Profile Completed</li>`,
        `<li>${completedSet.has('agreements') ? '✅' : '⬜'} Agreements Signed</li>`,
        `<li>${completedSet.has('handbook') ? '✅' : '⬜'} Handbook Acknowledged</li>`,
        `<li>${completedSet.has('documents') ? '✅' : '⬜'} Documents Uploaded</li>`,
        `<li>${completedSet.has('orientation') ? '✅' : '⬜'} Orientation Completed</li>`,
        `</ul>`,
        remaining === 0
          ? `<p style="color:#16a34a;font-weight:bold">All steps complete — enrollment approval will be triggered automatically.</p>`
          : `<p>${remaining} step${remaining > 1 ? 's' : ''} remaining before enrollment can be approved.</p>`,
        `<p><a href="${SITE_URL}/admin/applications">View in Admin Dashboard</a></p>`,
      ].join(''),
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('Onboarding step notification failed', normalizeError(error, 'Step notification failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Failed to send notification' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/onboarding/step-complete', _POST);
