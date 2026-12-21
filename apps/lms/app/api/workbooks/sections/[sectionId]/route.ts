import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { isWorkbookStaffPreview } from '@/lib/lms/workbook-staff-preview';
import { validWorkbookSave } from '@/lib/lms/workbook-validation';
import { BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';
import { workbookWritingComplete } from '@/lib/lms/workbook-progression';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type WorkbookSaveSection = {
  prompts: unknown;
  workbook_id: string;
  digital_workbooks: { slug: string } | null;
};
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

/**
 * The caller's OWN saved response for one section. The save hook uses this
 * to recover from a version conflict: it re-reads the stored row, rebases
 * the learner's unsaved edits onto it field-by-field, and retries — instead
 * of leaving the editor latched on a conflict with the work unsaved.
 * Only the caller's own row is ever returned (responses are keyed by
 * user_id and RLS restricts reads to the owner).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ sectionId: string }> },
) {
  const { sectionId } = await params;
  if (!UUID.test(sectionId)) return reply({ error: 'Invalid section.' }, 400);
  try {
    const db = await createClient();
    const session = await getVerifiedUser(db);
    if (session.status !== 'authenticated' || !session.user) {
      return reply({ error: 'Please sign in to load your answers.' }, 401);
    }
    if (request.headers.get('x-workbook-owner') !== session.user.id)
      return reply({ error: 'Your sign-in changed.' }, 409);
    const { data, error } = await db
      .from('digital_workbook_responses')
      .select('section_id,answers,reviewed,version,updated_at')
      .eq('user_id', session.user.id)
      .eq('section_id', sectionId)
      .maybeSingle();
    if (error) return reply({ error: 'Saved answers could not be loaded.' }, 503);
    if (!data) return reply({ section_id: sectionId, answers: null, reviewed: false, version: 0, updated_at: null });
    return reply(data);
  } catch {
    return reply({ error: 'Saved answers could not be loaded.' }, 503);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sectionId: string }> },
) {
  const origin = request.headers.get('origin');
  // Google can forward the request on an internal service URL while the
  // browser retains the public LMS origin. Keep that deployed hostname valid
  // even when NEXT_PUBLIC_APP_URL still points to the legacy app alias.
  const lmsOrigin = new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://app.elevateforhumanity.org')
    .origin;
  if (
    origin &&
    origin !== request.nextUrl.origin &&
    origin !== lmsOrigin &&
    origin !== 'https://lms.elevateforhumanity.org'
  )
    return reply({ error: 'Invalid request origin.' }, 403);
  const { sectionId } = await params;
  if (!UUID.test(sectionId)) return reply({ error: 'Invalid section.' }, 400);
  if (Number(request.headers.get('content-length')) > 65000)
    return reply({ error: 'Response is too large.' }, 413);
  try {
    const db = await createClient();
    // Shared session resolution: a workbook left open past the access
    // token's lifetime still saves — the resolver recovers the session
    // from its refresh token instead of answering "Please sign in".
    const session = await getVerifiedUser(db);
    if (session.status === 'verification_unavailable') {
      const unavailable = reply(
        { error: 'Sign-in verification is temporarily unavailable. Keep your draft open and retry saving.' },
        503,
      );
      unavailable.headers.set('Retry-After', '30');
      return unavailable;
    }
    if (session.status !== 'authenticated' || !session.user) {
      return reply(
        session.status === 'session_expired'
          ? { error: 'Please sign in to save your answers.', code: 'SESSION_EXPIRED' }
          : { error: 'Please sign in to save your answers.' },
        401,
      );
    }
    const user = session.user;
    // Load the target section before the write path: the preview guard
    // below needs its workbook, and the save validation further down
    // reuses this row.
    const { data: targetSection, error: targetError } = await db
      .from('digital_workbook_sections')
      .select('prompts,workbook_id,digital_workbooks(slug)')
      .eq('id', sectionId)
      .maybeSingle()
      .overrideTypes<WorkbookSaveSection, { merge: false }>();
    if (targetError || !targetSection)
      return reply({ error: 'This workbook section is not available.' }, 403);
    // A signed staff preview (portal preview of a learner, or a signed
    // course preview covering this workbook's program) is a read-only
    // window. Refuse the write here, before the owner check and the save
    // RPC: a preview must never create or change saved answers, and must
    // not masquerade as a wrong-account conflict. If the preview lookup
    // itself fails, the ordinary learner checks below still run and the
    // database's own rules remain the backstop.
    let staffPreview = false;
    try {
      const admin = await requireAdminClient();
      staffPreview = await isWorkbookStaffPreview(admin, user.id, targetSection.workbook_id);
    } catch {
      staffPreview = false;
    }
    if (staffPreview)
      return reply(
        {
          error:
            'This workbook is open in a read-only staff preview. Answers cannot be saved from a preview.',
          code: 'WORKBOOK_PREVIEW_READ_ONLY',
        },
        403,
      );
    if (request.headers.get('x-workbook-owner') !== user.id)
      return reply(
        {
          error:
            'Your sign-in changed. Copy any unsaved answers, then reopen the workbook in the correct account.',
        },
        409,
      );
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > 65000)
      return reply({ error: 'Response is too large.' }, 413);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return reply({ error: 'Invalid answer format.' }, 400);
    }
    if (!validWorkbookSave(body))
      return reply(
        { error: 'Check your answers and try again (6,000 characters per field).' },
        400,
      );
    // Pacing is enforced on the server as well as in the dashboard. Do not
    // infer a workbook completion from approved workplace hours, old browser
    // position, or a purchased workbook entitlement. (The target section
    // row was loaded before the preview guard above.)
    if (
      body.reviewed &&
      !workbookWritingComplete(
        body.answers,
        Math.min(3, Array.isArray(targetSection.prompts) ? targetSection.prompts.length : 0),
      )
    )
      return reply({ error: 'Finish the writing activities before reviewing this section.' }, 400);
    const bookkeeping = targetSection.digital_workbooks?.slug === BOOKKEEPING_WORKBOOK_SLUG;
    if (body.answers.selfCheck !== undefined && !bookkeeping)
      return reply({ error: 'This section does not accept a self-check answer.' }, 400);
    let answers = body.answers;
    if (bookkeeping && body.answers.selfCheck === undefined && body.expectedVersion > 0) {
      // Older tabs submit only the five original fields. Preserve a self-check
      // from the same row version; the RPC still rejects a concurrent change.
      const previous = await db.from('digital_workbook_responses')
        .select('answers,version').eq('user_id', user.id).eq('section_id', sectionId).maybeSingle();
      if (previous.error)
        return reply({ error: 'Saved answers could not be checked. Keep your browser copy and retry.' }, 503);
      if (
        previous.data?.version === body.expectedVersion &&
        typeof previous.data.answers?.selfCheck === 'string'
      ) {
        answers = { ...body.answers, selfCheck: previous.data.answers.selfCheck };
        if (!validWorkbookSave({ ...body, answers }))
          return reply({ error: 'Combined answers are too large. Shorten an answer and try again.' }, 400);
      }
    }
    const { data, error } = await db.rpc('save_digital_workbook_section', {
      p_section_id: sectionId,
      p_answers: answers,
      p_reviewed: body.reviewed,
      p_expected_version: body.expectedVersion,
    });
    let saved = Array.isArray(data) ? data[0] : null;
    if (error?.code === '40001') {
      // A response can time out after the transaction commits. A retry must
      // acknowledge identical stored work without overwriting a newer draft.
      const existing = await db
        .from('digital_workbook_responses')
        .select('section_id,answers,reviewed,version,updated_at')
        .eq('user_id', user.id)
        .eq('section_id', sectionId)
        .maybeSingle();
      if (existing.error)
        return reply(
          { error: 'Saved answers could not be checked. Keep your browser copy and retry.' },
          503,
        );
      const row = existing.data;
      if (
        row &&
        row.version > body.expectedVersion &&
        row.reviewed === body.reviewed &&
        Object.entries(body.answers).every(([key, value]) => row.answers?.[key] === value)
      ) {
        saved = row;
      } else {
        // A version conflict must never be invisible server-side again:
        // on Dec 19, 2026 a learner's practice saves conflicted all
        // afternoon and left no trace in any log. Log the conflict shape
        // (ids and versions only — never answer content) so the next one
        // is diagnosable. The client hook rebases disjoint edits onto the
        // stored row and retries; only a same-field conflict reaches the
        // learner as an error.
        try {
          logger.warn('Workbook save version conflict', {
            sectionId,
            expectedVersion: body.expectedVersion,
            storedVersion: row?.version ?? null,
          });
        } catch {
          // Logging must never change the save outcome: the learner is
          // owed the 409 below whether or not the log sink is available.
          // (An unguarded warn here once threw under a partial logger
          // and the outer catch masked the conflict as a 503.)
        }
        return reply(
          {
            error:
              'Newer answers were saved in another tab or device. Copy your changes before reloading.',
            code: 'WORKBOOK_VERSION_CONFLICT',
          },
          409,
        );
      }
    }
    if (error?.code === '42501')
      return reply({ error: 'This workbook section is not available for your account.' }, 403);
    if (error && error.code !== '40001') {
      logger.error('Workbook save failed', error, { code: error.code });
      return reply({ error: 'Answers could not be saved. Please retry.' }, 503);
    }
    // The RPC must return the actual stored row, not merely an accepted version.
    // Never tell a learner their writing saved when the returned database copy
    // differs from what they submitted (a common cause of missing practice work).
    const submitted = answers;
    const matches = Boolean(
      saved &&
      saved.section_id === sectionId &&
      Number.isSafeInteger(saved.version) &&
      saved.version > body.expectedVersion &&
      saved.reviewed === body.reviewed &&
      saved.answers &&
      Object.entries(submitted).every(([key, value]) => saved.answers[key] === value),
    );
    if (!matches)
      return reply(
        { error: 'Saved answers could not be verified. Keep your browser copy and retry.' },
        503,
      );
    return reply({
      section_id: saved.section_id,
      version: saved.version,
      updated_at: saved.updated_at,
    });
  } catch {
    return reply({ error: 'Answers could not be saved. Please retry.' }, 503);
  }
}
