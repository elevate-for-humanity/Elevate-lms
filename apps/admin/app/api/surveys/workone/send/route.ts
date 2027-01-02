/**
 * POST /api/surveys/workone/send
 * Send WorkOne survey emails to applicants
 * 
 * Body: {
 *   applicationIds?: string[]  // Send to specific applications
 *   sendToAll?: boolean       // Send to all applicants with status in review/enrolled
 * }
 */

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendWorkOneSurveyEmail, sendWorkOneSurveyBatch } from '@/lib/notifications/workone-survey-email';
import { WORKONE_ACCESS_START_ISO } from '@/lib/workone/access-scope';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    
    // Verify admin/staff access
    const verifiedSession2 = await getVerifiedUser(supabase);
    if (verifiedSession2.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession2.user;
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (!profile?.role || !['admin', 'super_admin', 'staff'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await request.json();
    const { applicationIds, sendToAll } = body;

    // WorkOne scope applies to EVERY send path (lib/workone/access-scope.ts):
    // NEW applicants only — never email the pre-access backlog from this
    // dashboard, whether the caller named explicit application IDs or
    // asked to send to all.
    let query = supabase
      .from('applications')
      .select(`
        id,
        first_name,
        last_name,
        email,
        status,
        program_interest
      `)
      .gte('created_at', WORKONE_ACCESS_START_ISO);

    // Filter by specific application IDs
    if (applicationIds?.length > 0) {
      query = query.in('id', applicationIds);
    }

    // Or send to all eligible applicants
    if (sendToAll) {
      // Send to all applicants who have submitted (not drafts).
      query = query.not('submitted_at', 'is', null);
    }

    const { data: applications, error } = await query;

    if (error) {
      console.error('Error fetching applications:', error);
      return NextResponse.json({ error: 'Failed to fetch applications' }, { status: 500 });
    }

    if (!applications?.length) {
      return NextResponse.json({ 
        message: 'No applications found to send survey',
        sent: 0,
      });
    }

    // Record the send against each applicant's WorkOne row BEFORE emailing.
    //
    // workone_survey_responses has a unique index on application_id ALONE
    // (workone_survey_application_unique): there is exactly one row per
    // applicant, normally created earlier by the WorkOne handoff
    // (lib/workone/handoff.ts). The old code inserted a fresh row per
    // applicant, so every send to an applicant with a handoff row died on
    // that unique index — and the insert error was never checked, so the
    // send silently no-opped while the emails went out anyway.
    //
    // Now the send marks the applicant's existing row (sent_at); a row is
    // created only for an applicant who has none. Any recording failure
    // aborts the whole send with a 500 the dashboard surfaces — never
    // email a survey whose send was not recorded.
    const sentAt = new Date().toISOString();
    const recipients = [];

    for (const app of applications) {
      const applicantName = `${app.first_name} ${app.last_name}`.trim();

      // Mint a real survey token: a random secret. Only its SHA-256 hash
      // is stored (survey_token_hash on the applicant's row); the raw
      // token travels only in the emailed link. The previous token was
      // base64url("applicationId:timestamp") — forgeable by anyone who
      // learned an application UUID, and it was never stored anywhere,
      // so the submit route could not verify anything.
      const surveyToken = crypto.randomBytes(32).toString('base64url');
      const surveyTokenHash = crypto.createHash('sha256').update(surveyToken).digest('hex');

      const { data: existingRow, error: lookupError } = await supabase
        .from('workone_survey_responses')
        .select('id')
        .eq('application_id', app.id)
        .maybeSingle();

      if (lookupError) {
        console.error('Error looking up WorkOne survey row:', lookupError);
        return NextResponse.json(
          { error: 'Failed to record survey sends' },
          { status: 500 }
        );
      }

      if (existingRow) {
        const { error: updateError } = await supabase
          .from('workone_survey_responses')
          .update({
            applicant_email: app.email,
            applicant_name: applicantName,
            survey_token_hash: surveyTokenHash,
            sent_at: sentAt,
            updated_at: sentAt,
          })
          .eq('id', existingRow.id);

        if (updateError) {
          console.error('Error recording survey send:', updateError);
          return NextResponse.json(
            { error: 'Failed to record survey sends' },
            { status: 500 }
          );
        }
      } else {
        // No handoff row yet (e.g. the applicant never went through the
        // WorkOne handoff). Create the applicant's one row with the
        // canonical label the responses dashboard reads
        // ('workone-funding-progress' — see /api/surveys/workone/responses).
        // submitted_at stays NULL until the applicant actually submits.
        const { error: insertError } = await supabase
          .from('workone_survey_responses')
          .insert({
            application_id: app.id,
            applicant_email: app.email,
            applicant_name: applicantName,
            survey_label: 'workone-funding-progress',
            survey_token_hash: surveyTokenHash,
            sent_at: sentAt,
            submitted_at: null,
          });

        if (insertError) {
          console.error('Error recording survey send:', insertError);
          return NextResponse.json(
            { error: 'Failed to record survey sends' },
            { status: 500 }
          );
        }
      }

      recipients.push({
        email: app.email,
        name: applicantName,
        applicationId: app.id,
        surveyToken,
      });
    }

    // Send emails in batches of 10 to avoid rate limits
    const BATCH_SIZE = 10;
    const results = { total: 0, successful: 0, failed: 0 };
    
    for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
      const batch = recipients.slice(i, i + BATCH_SIZE);
      const batchResults = await sendWorkOneSurveyBatch(batch);
      
      results.total += batchResults.total;
      results.successful += batchResults.successful;
      results.failed += batchResults.failed;

      // Small delay between batches to avoid rate limits
      if (i + BATCH_SIZE < recipients.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    return NextResponse.json({
      message: `Survey sent to ${results.successful} applicants`,
      total: results.total,
      successful: results.successful,
      failed: results.failed,
    });

  } catch (error) {
    console.error('Error sending WorkOne survey:', error);
    return NextResponse.json(
      { error: 'Failed to send survey' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/surveys/workone/send
 * Check how many surveys have been sent
 */
export async function GET() {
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

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();

    if (!profile?.role || !['admin', 'super_admin', 'staff'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Count surveys sent and responded. These figures must match the
    // responses dashboard (/api/surveys/workone/responses), so they use
    // the same canonical label and the same WorkOne scope — previously
    // this endpoint counted every row in the table (all labels, all
    // dates), so the two Admin surfaces reported different totals for
    // the same data.
    const { count: sent } = await supabase
      .from('workone_survey_responses')
      .select('*', { count: 'exact', head: true })
      .eq('survey_label', 'workone-funding-progress')
      .gte('created_at', WORKONE_ACCESS_START_ISO)
      .not('sent_at', 'is', null);

    const { count: responded } = await supabase
      .from('workone_survey_responses')
      .select('*', { count: 'exact', head: true })
      .eq('survey_label', 'workone-funding-progress')
      .gte('created_at', WORKONE_ACCESS_START_ISO)
      .not('submitted_at', 'is', null);

    const { data: recent } = await supabase
      .from('workone_survey_responses')
      .select(`
        applicant_email,
        applicant_name,
        sent_at,
        submitted_at
      `)
      .eq('survey_label', 'workone-funding-progress')
      .gte('created_at', WORKONE_ACCESS_START_ISO)
      .not('sent_at', 'is', null)
      .order('sent_at', { ascending: false })
      .limit(10);

    return NextResponse.json({
      stats: {
        sent: sent || 0,
        responded: responded || 0,
        responseRate: sent ? Math.round(((responded || 0) / sent) * 100) : 0,
      },
      recent,
    });

  } catch (error) {
    console.error('Error fetching survey stats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch stats' },
      { status: 500 }
    );
  }
}
