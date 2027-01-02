/**
 * POST /api/surveys/workone/submit
 * Submit survey answers
 *
 * Body: {
 *   token: string,       // Survey token (random secret issued by the send
 *                        // route; only its SHA-256 hash is stored, on the
 *                        // applicant's workone_survey_responses row as
 *                        // survey_token_hash)
 *   answers: {}          // Survey answers
 * }
 */

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { parseSurveyAnswers } from '@/lib/surveys/workone-survey';
import { WORKONE_SURVEY } from '@/lib/surveys/workone-survey';
import { isWorkOneInScope } from '@/lib/workone/access-scope';

export const runtime = 'nodejs';

function surveyTokenHash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Resolve a survey token to the applicant's survey row + application.
 * The previous token was base64url("applicationId:timestamp") — no
 * secret, no expiry — so anyone who learned an application UUID could
 * read the applicant's name and file survey answers for them. Tokens
 * are now random secrets whose hashes live on the row, exactly like
 * the WorkOne progress token (lib/workone/handoff.ts). WorkOne scope
 * is enforced here too: a token for a pre-January-2027 application
 * resolves to nothing.
 */
async function resolveSurveyToken(
  supabase: Awaited<ReturnType<typeof createClient>>,
  token: string,
) {
  if (!token || token.length < 32) return null;

  const { data: row } = await supabase
    .from('workone_survey_responses')
    .select(`${SURVEY_ANSWER_COLUMNS}, application_id`)
    .eq('survey_token_hash', surveyTokenHash(token))
    .maybeSingle();

  if (!row?.application_id) return null;

  const { data: application } = await supabase
    .from('applications')
    .select('id, first_name, last_name, email, created_at')
    .eq('id', row.application_id)
    .maybeSingle();

  if (!application || !isWorkOneInScope(application.created_at)) return null;

  return { row, application };
}

// Columns only the funding survey writes. The applicant's single
// workone_survey_responses row is shared with the WorkOne progress flow,
// which also stamps submitted_at — so submitted_at alone does not prove
// a survey submission. A survey submission is proven by one of these
// survey-only answer columns being filled.
const SURVEY_ANSWER_COLUMNS =
  'id, submitted_at, was_put_in_other_program, was_persuaded_away_from_elevate, other_program_details, preferred_contact_method';

type SurveyRow = {
  id: string;
  submitted_at: string | null;
  was_put_in_other_program: boolean | null;
  was_persuaded_away_from_elevate: boolean | null;
  other_program_details: string | null;
  preferred_contact_method: string | null;
};

function hasSurveySubmission(row: SurveyRow | null): boolean {
  return Boolean(
    row?.submitted_at &&
      (row.was_put_in_other_program !== null ||
        row.was_persuaded_away_from_elevate !== null ||
        row.other_program_details !== null ||
        row.preferred_contact_method !== null)
  );
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const body = await request.json();
    const { token, answers } = body;

    if (!token || !answers) {
      return NextResponse.json(
        { error: 'Missing token or answers' },
        { status: 400 }
      );
    }

    // Resolve the survey token (hash lookup + WorkOne scope check).
    const resolved = await resolveSurveyToken(supabase, token);
    if (!resolved) {
      return NextResponse.json(
        { error: 'Invalid survey token' },
        { status: 404 }
      );
    }
    const { row: existingRow, application } = resolved;

    // Parse answers into database fields
    const parsedAnswers = parseSurveyAnswers(answers);

    if (hasSurveySubmission(existingRow as SurveyRow | null)) {
      return NextResponse.json(
        { error: 'You have already submitted this survey' },
        { status: 400 }
      );
    }

    const responseFields = {
      applicant_email: application.email,
      applicant_name: `${application.first_name} ${application.last_name}`.trim(),
      submitted_at: new Date().toISOString(),
      went_to_workone: parsedAnswers.went_to_workone ?? false,
      signed_up_for_funding: parsedAnswers.signed_up_for_funding ?? false,
      still_needs_to_go: parsedAnswers.still_needs_to_go ?? false,
      was_put_in_other_program: parsedAnswers.was_put_in_other_program ?? false,
      was_persuaded_away_from_elevate: parsedAnswers.was_persuaded_away_from_elevate ?? false,
      other_program_details: parsedAnswers.other_program_details,
      feedback: parsedAnswers.feedback,
      wants_callback: parsedAnswers.wants_callback ?? false,
      preferred_contact_method: parsedAnswers.preferred_contact_method,
      best_phone: parsedAnswers.best_phone,
    };

    // The token only exists on the applicant's one row (minted by the
    // send route), so a resolved token always has a row to record on.
    // One row per applicant: workone_survey_responses has a unique index
    // on application_id ALONE (workone_survey_application_unique).
    const { error: updateError } = await supabase
      .from('workone_survey_responses')
      .update({ ...responseFields, updated_at: new Date().toISOString() })
      .eq('id', existingRow.id);

    if (updateError) {
      console.error('Error saving survey response:', updateError);
      return NextResponse.json(
        { error: 'Failed to save survey response' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Thank you for completing the survey!',
    });

  } catch (error) {
    console.error('Error submitting survey:', error);
    return NextResponse.json(
      { error: 'Failed to submit survey' },
      { status: 500 }
    );
  }
}

/**
 * GET /api/surveys/workone/submit?token=xxx
 * Verify survey token is valid
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');

  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  try {
    const supabase = await createClient();

    // Resolve the survey token (hash lookup + WorkOne scope check) —
    // the same resolution POST uses.
    const resolved = await resolveSurveyToken(supabase, token);

    if (!resolved) {
      return NextResponse.json({ error: 'Invalid survey link' }, { status: 404 });
    }

    const { row: existingRow, application } = resolved;

    return NextResponse.json({
      valid: true,
      applicant: {
        name: `${application.first_name} ${application.last_name}`.trim(),
      },
      alreadySubmitted: hasSurveySubmission(existingRow as SurveyRow | null),
      survey: WORKONE_SURVEY,
    });

  } catch {
    return NextResponse.json({ error: 'Invalid survey token' }, { status: 400 });
  }
}
