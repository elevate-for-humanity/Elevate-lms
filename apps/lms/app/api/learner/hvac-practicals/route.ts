import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/requireAuth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { assertLessonAccess, accessErrorResponse } from '@/lib/lms/access-control';
import { getHvacAccessMode } from '@/lib/lms/hvac-access-mode';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import { isWorkbookStaffPreview } from '@/lib/lms/workbook-staff-preview';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import {
  checkHvacAnswers,
  hvacObservation,
  getHvacPracticalRubric,
  hvacPracticalChapter,
  type HvacPracticalAttempt,
} from '@/lib/lms/hvac-workbook-practicals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const Decision = z.enum(['approved', 'revision_required', 'rejected']);
const Responses = z.record(z.string().min(1).max(60), z.string().trim().min(1).max(2000));
const Results = z.record(z.string().min(1).max(100), z.boolean());
const Input = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('submit'),
      chapter: z.number().int(),
      answers: Responses,
      learnerAttestation: z.literal(true),
      previousAttemptId: z.string().uuid().nullable(),
    })
    .strict(),
  z
    .object({
      action: z.literal('review'),
      submissionId: z.string().uuid(),
      decision: Decision,
      comments: z.string().trim().min(3).max(4000),
      competencyResults: Results,
      observation: hvacObservation.optional(),
    })
    .strict(),
]);
const Stored = z.object({
  id: z.string().uuid(),
  learnerId: z.string().uuid(),
  learnerName: z.string().nullish(),
  lessonId: z.string().uuid(),
  submittedAt: z.string(),
  status: z.enum(['approved', 'revision_required', 'rejected', 'submitted']),
  answers: Responses,
  review: z
    .object({
      decision: Decision,
      comments: z.string(),
      competencyResults: Results,
      reviewedAt: z.string(),
      observation: hvacObservation.nullish(),
    })
    .nullable(),
});
function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
  });
}
class CaseError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
function fail(cause: unknown) {
  if (cause instanceof CaseError) return json({ error: cause.message }, cause.status);
  return json(
    {
      error:
        'The practical record could not be verified. Keep your work and reload before retrying.',
    },
    503,
  );
}
async function context(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.user || auth.error)
    throw new CaseError(
      auth.status?.includes('unavailable') ? 503 : 401,
      'Sign in to view your case.',
    );
  const id = auth.user.id;
  const limited = await applyRateLimit(request, 'api', {
    key: 'hvac-practicals:' + id,
  });
  if (limited) throw new CaseError(429, 'Please wait before retrying.');
  const db = await createClient();
  const ready = await db.rpc('hvac_simulation_session_ready');
  if (ready.error || ready.data !== true)
    throw new CaseError(ready.error ? 503 : 403, 'Session verification required.');
  const admin = await requireAdminClient();
  const book = await admin
    .from('digital_workbooks')
    .select('id')
    .eq('slug', HVAC_WORKBOOK_SLUG)
    .eq('is_active', true)
    .single();
  if (book.error || !book.data) throw new Error('Workbook unavailable');
  if (await isWorkbookStaffPreview(admin, id, book.data.id))
    throw new CaseError(403, 'Practical records are private in preview.');
  async function rpc(action: string, data: Record<string, unknown>) {
    const result = await admin.rpc('hvac_workbook_attempts', {
      p_actor: id,
      p_action: action,
      p_data: data,
    });
    if (result.error) {
      if (result.error.code === '42501')
        throw new CaseError(403, 'Access to this practical was denied.');
      if (['40001', '23505', '22023'].includes(result.error.code))
        throw new CaseError(
          409,
          'Check the current assignment and use a revised response before trying again.',
        );
      throw result.error;
    }
    if (action === 'submit' || action === 'review')
      z.object({ id: z.string().uuid() }).parse(result.data);
    return result.data;
  }
  async function educator() {
    const license = await getInstructorCurriculumLicenseStatus(admin, id, {
      courseId: HVAC_COURSE_ID,
    });
    if (!license.authorized || license.agreementVersion !== '2.0')
      throw new CaseError(403, 'An active licensed assignment is required.');
  }
  async function reader(chapter: number) {
    const rubric = getHvacPracticalRubric(chapter);
    if (!rubric) throw new CaseError(400, 'Select an assigned practical chapter.');
    const mode = await getHvacAccessMode(admin, id, HVAC_COURSE_ID);
    if (mode.mode === 'denied') throw new CaseError(403, 'Active enrollment required.');
    // Course access and an entitlement to write to the student book are separate.
    // A teacher can also hold a course enrollment for reading and demonstrations.
    const edit =
      mode.mode === 'learner'
        ? await db.rpc('can_edit_digital_workbook', {
            p_workbook_id: book.data.id,
          })
        : null;
    if (edit?.error) throw new CaseError(503, 'Workbook access could not be verified.');
    if (mode.mode === 'instructor' || edit?.data !== true) {
      await educator();
      // Require the same current signed receipt and active assignment as the
      // workbook's authenticated RLS read, including for a teaching preview.
      const read = await db
        .from('digital_workbooks')
        .select('id')
        .eq('id', book.data.id)
        .maybeSingle();
      if (read.error || !read.data)
        throw new CaseError(403, 'Teaching access could not be verified.');
      if ((await rpc('preview', {})) !== true)
        throw new CaseError(403, 'Teaching access could not be verified.');
      return { rubric, preview: true };
    }
    if (mode.mode !== 'learner') throw new CaseError(403, 'Active enrollment required.');
    try {
      await assertLessonAccess(id, rubric.lessonId);
    } catch (e) {
      const denied = accessErrorResponse(e);
      throw new CaseError(denied.status, denied.body.error);
    }
    return { rubric, preview: false };
  }
  return { id, rpc, reader, educator };
}
function attempts(raw: unknown): HvacPracticalAttempt[] {
  return z
    .array(Stored)
    .parse(raw)
    .map((row) => {
      const chapter = hvacPracticalChapter(row.lessonId);
      if (!chapter) throw new Error('Unknown lesson');
      const rubric = getHvacPracticalRubric(chapter);
      const checks = checkHvacAnswers(chapter, row.answers);
      if (!rubric || !checks) throw new Error('Invalid saved case');
      const review = row.review
        ? {
            decision: row.review.decision,
            comments: row.review.comments,
            reviewedAt: row.review.reviewedAt,
            observation: row.review.observation,
            competencyResults: Object.fromEntries(
              rubric.competencies.map((c) => [
                c.key,
                row.review!.competencyResults[c.key] === true,
              ]),
            ),
          }
        : null;
      return {
        id: row.id,
        learnerId: row.learnerId,
        learnerName: row.learnerName,
        chapter,
        rubric,
        checks,
        answers: row.answers,
        submittedAt: row.submittedAt,
        status: row.status,
        review,
      };
    });
}

export async function GET(request: NextRequest) {
  try {
    const ctx = await context(request);
    const params = request.nextUrl.searchParams;
    if (params.get('queue') === '1') {
      await ctx.educator();
      const reviewed = params.get('reviewed') === '1';
      const all = attempts(await ctx.rpc('queue', reviewed ? { reviewed: true } : {}));
      // The RPC orders attempts newest first. Keep prior work beside the right
      // student and assignment, including after an approval leaves the queue.
      const records = new Map<string, HvacPracticalAttempt[]>();
      for (const row of all) {
        if (reviewed && (!row.review || row.status === 'submitted')) continue;
        const key = row.learnerId + ':' + row.chapter;
        const group = records.get(key);
        if (group) group.push(row);
        else records.set(key, [row]);
      }
      return json({
        submissions: Array.from(records.values())
          .filter(([row]) => reviewed || row.status === 'submitted')
          .map(([row, ...history]) => ({ ...row, history })),
      });
    }
    const { rubric, preview } = await ctx.reader(Number(params.get('chapter')));
    const history = preview ? [] : attempts(await ctx.rpc('read', { lessonId: rubric.lessonId }));
    if (history.some((a) => a.learnerId !== ctx.id || a.chapter !== rubric.chapter))
      throw new Error('Unexpected record');
    return json({ accountId: ctx.id, rubric, preview, attempts: history });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get('origin');
    if (
      (origin &&
        origin !== request.nextUrl.origin &&
        !['https://lms.elevateforhumanity.org', 'https://app.elevateforhumanity.org'].includes(
          origin,
        )) ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    )
      throw new CaseError(403, 'Cross-site writes denied.');
    if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new CaseError(415, 'JSON required.');
    const ctx = await context(request);
    const text = await request.text();
    if (text.length > 32000) throw new CaseError(413, 'Response too large.');
    const input = Input.safeParse(
      await Promise.resolve()
        .then(() => JSON.parse(text))
        .catch(() => null),
    );
    if (!input.success)
      throw new CaseError(400, 'Check your answers, attestation or instructor comments.');
    const data = input.data;
    if (data.action === 'submit') {
      if (request.headers.get('x-workbook-owner') !== ctx.id)
        throw new CaseError(409, 'Sign-in changed. Reopen your workbook.');
      const { rubric, preview } = await ctx.reader(data.chapter);
      if (preview) throw new CaseError(403, 'Preview cannot submit.');
      const checks = checkHvacAnswers(data.chapter, data.answers);
      if (!checks)
        throw new CaseError(
          400,
          'Complete each calculation and write 20 to 2,000 characters per explanation.',
        );
      await ctx.rpc('submit', {
        lessonId: rubric.lessonId,
        previousAttemptId: data.previousAttemptId,
        answers: data.answers,
        learnerAttestation: true,
        checks,
      });
    } else {
      await ctx.educator();
      const row = attempts(await ctx.rpc('queue', { submissionId: data.submissionId })).find(
        (a) => a.id === data.submissionId && a.status === 'submitted',
      );
      if (!row || row.learnerId === ctx.id) throw new CaseError(403, 'Review unavailable.');
      const keys = row.rubric.competencies.map((c) => c.key);
      if (Object.keys(data.competencyResults).some((k) => !keys.includes(k)))
        throw new CaseError(400, 'Use only the assigned rubric.');
      const results = Object.fromEntries(keys.map((k) => [k, data.competencyResults[k] === true]));
      if (
        data.decision === 'approved' &&
        (!Object.values(row.checks).every(Boolean) || !Object.values(results).every(Boolean))
      )
        throw new CaseError(
          409,
          'Every calculation and rubric criterion must pass before approval.',
        );
      const needsObservation = row.chapter === 8 && data.decision === 'approved';
      if (needsObservation && !data.observation)
        throw new CaseError(409, 'A separate observed trainer checkoff is required for Chapter 8.');
      if (!needsObservation && data.observation)
        throw new CaseError(400, 'Observed checkoffs apply only to Chapter 8 approval.');
      await ctx.rpc('review', {
        submissionId: row.id,
        decision: data.decision,
        comments: data.comments,
        competencyResults: results,
        ...(data.observation ? { observation: data.observation } : {}),
      });
    }
    return json({ success: true }, 201);
  } catch (e) {
    return fail(e);
  }
}
