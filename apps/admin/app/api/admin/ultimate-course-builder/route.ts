import { startCanonicalCourse } from '@/lib/ultimate-course-builder/core/start-course';
import { prepareCanonicalCourse } from '@/lib/ultimate-course-builder/core/prepare-course';
import { inheritCourseProductionPolicy } from '@/lib/ultimate-course-builder/core/production-policy.mjs';
import {loadCheckpointPage} from '@/lib/ultimate-course-builder/queries/checkpoint-page.mjs';
import { loadUltimateBuildPage, parseBuildListPage } from '@/lib/ultimate-course-builder/queries/build-list-page';
import { logger } from '@/lib/logger';
import { ULTIMATE_LESSON_CONTRACT_VERSION } from '@/lib/ultimate-course-builder/core/lesson-contract';
import { validateLessonBlueprint } from '@/lib/ultimate-course-builder/instructional/lesson-blueprint';
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeInternalError } from '@/lib/api/safe-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function databaseFailure(error: unknown, status = 500) {
  logger.error('Ultimate Course Builder database operation failed', error);
  return NextResponse.json(
    { error: 'Course Builder operation failed. Check the server audit log.' },
    { status },
  );
}

export async function GET(req: NextRequest) {
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;
  const db = await requireAdminClient();
  const acquisitionRunId = req.nextUrl.searchParams.get('acquisitionRunId')?.trim();
  if (acquisitionRunId) {
    const { data: run, error } = await db
      .from('studio_runs')
      .select('id,command,context,course_id')
      .eq('id', acquisitionRunId)
      .eq('user_id', auth.id)
      .eq('context->>acquisition_mode', 'envato-workspace-batch')
      .single();
    if (error || !run)
      return NextResponse.json({ error: 'Media acquisition request not found' }, { status: 404 });
    return NextResponse.json({ acquisition: run });
  }
  const buildId = req.nextUrl.searchParams.get('buildId')?.trim();
  const courseId = req.nextUrl.searchParams.get('courseId')?.trim();

  if (buildId) {
    if(req.nextUrl.searchParams.get('view')==='checkpoints'){
      try{return NextResponse.json({build:await loadCheckpointPage(db,buildId,req.nextUrl.searchParams.get('lessonId')??'')});}
      catch(error){return databaseFailure(error);}
    }
    const {data,error}=await db.from('ultimate_course_builds')
      .select('id,course_id,status,current_step,created_at,updated_at,owner_paused:profile->ownerPaused,ultimate_lesson_builds(id,lesson_key,competency_id,status,ultimate_lesson_steps(step,state,completed_at))')
      .eq('id',buildId).single();
    return error?databaseFailure(error):NextResponse.json({build:data});
  }

  const page = parseBuildListPage(req.nextUrl.searchParams.get('page'));
  if (page === null) return NextResponse.json({ error: 'page must be an integer from 1 to 10000' }, { status: 400 });
  const { data, error, pagination } = await loadUltimateBuildPage(db, courseId, page);
  if (error) return databaseFailure(error);
  let acquisitions: Array<{ id: string; goal: string | null }> = [];
  // Only the first page can establish which draft currently owns acquisition.
  // Historical requests stay in Studio but cannot launch work for a retired build.
  const latest = data?.[0];
  if (courseId && page === 1 && latest && !latest.owner_paused &&
      ['blocked', 'queued'].includes(latest.status)) {
    const requests = await db
      .from('studio_runs')
      .select('id,goal')
      .eq('course_id', courseId)
      .eq('user_id', auth.id)
      .contains('context', { acquisition_mode: 'envato-workspace-batch' })
      .in('status', ['planning', 'running'])
      .order('updated_at', { ascending: false });
    if (requests.error) return databaseFailure(requests.error);
    acquisitions = requests.data ?? [];
  }
  return NextResponse.json({ builds: data ?? [], acquisitions, pagination });
}

export async function POST(req: NextRequest) {
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const db = await requireAdminClient();

  if (body.action === 'configure-contract') {
    const { data: build, error } = await db
      .from('ultimate_course_builds')
      .select('id,profile,status')
      .eq('id', body.buildId)
      .single();
    if (error || !build) return NextResponse.json({ error: 'Build not found' }, { status: 404 });
    if (build.status === 'running')
      return NextResponse.json(
        { error: 'Stop the active job before changing its locked contract inputs' },
        { status: 409 },
      );
    const profile: any = { ...build.profile };
    if (body.lessonBlueprints) {
      if (typeof body.lessonBlueprints !== 'object' || Array.isArray(body.lessonBlueprints))
        return NextResponse.json(
          { error: 'lessonBlueprints must be keyed by competency ID' },
          { status: 400 },
        );
      for (const [id, blueprint] of Object.entries(body.lessonBlueprints)) {
        const competency = profile.competencies?.find((c: any) => c.id === id);
        if (!competency)
          return NextResponse.json({ error: `Unknown competency: ${id}` }, { status: 400 });
        try {
          validateLessonBlueprint(blueprint as any, competency);
        } catch (e) {
          logger.error('Ultimate lesson blueprint validation failed', e);
          return NextResponse.json(
            { error: 'Lesson blueprint does not satisfy the lesson contract' },
            { status: 400 },
          );
        }
      }
      profile.lessonBlueprints = { ...profile.lessonBlueprints, ...body.lessonBlueprints };
    }
    if (body.instructionalSources) {
      if (
        !Array.isArray(body.instructionalSources) ||
        !body.instructionalSources.length ||
        body.instructionalSources.some(
          (s: any) =>
            typeof s.id !== 'string' ||
            !s.id.trim() ||
            typeof s.text !== 'string' ||
            !s.text.trim(),
        )
      )
        return NextResponse.json(
          { error: 'Each instructional source needs its source ID and complete authorized text' },
          { status: 400 },
        );
      profile.instructionalSources = [...new Map([...(profile.instructionalSources ?? []), ...body.instructionalSources].map(source => [source.id, source])).values()];
    }
    profile.lessonContractVersion = ULTIMATE_LESSON_CONTRACT_VERSION;
    const saved = await db
      .from('ultimate_course_builds')
      .update({ profile, updated_at: new Date().toISOString() })
      .eq('id', build.id)
      .eq('status', build.status)
      .eq('profile', JSON.stringify(build.profile))
      .select('id')
      .single();
    if (saved.error) return databaseFailure(saved.error, 409);
    return NextResponse.json({
      ok: true,
      buildId: build.id,
      contractVersion: ULTIMATE_LESSON_CONTRACT_VERSION,
    });
  }

  if (body.action === 'create') {
    if (body.profile === undefined) {
      try {
        return await prepareCanonicalCourse(db, body, auth.id);
      } catch (error) {
        return databaseFailure(error);
      }
    }
    if (!body.courseId || !body.profile) {
      return NextResponse.json({ error: 'courseId and profile are required' }, { status: 400 });
    }
    const { data, error } = await db
      .from('ultimate_course_builds')
      .insert({
        course_id: body.courseId,
        profile: inheritCourseProductionPolicy({ ...body.profile, mediaAcquisitionOwnerId: auth.id }),
        status: 'initializing',
        current_step: 'standards_lock',
        findings: [],
      })
      .select('*')
      .single();
    return error ? databaseFailure(error) : NextResponse.json({ ok: true, build: data });
  }

  if (body.action === 'status') {
    const { data, error } = await db
      .from('ultimate_course_builds')
      .select('*')
      .eq('id', body.buildId)
      .single();
    return error ? databaseFailure(error) : NextResponse.json({ ok: true, build: data });
  }

  if (body.action === 'start-course' || body.action === 'queue-course') {
    return startCanonicalCourse(db, body, auth.id);
  }

  return NextResponse.json({ error: 'Unsupported Ultimate action' }, { status: 400 });
}
