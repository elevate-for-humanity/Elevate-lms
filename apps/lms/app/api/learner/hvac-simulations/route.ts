import { getHvacAccessMode } from '@/lib/lms/hvac-access-mode';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth/requireAuth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { assertLessonAccess, accessErrorResponse } from '@/lib/lms/access-control';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { HVAC_PRACTICAL_COURSE_ID } from '@/lib/lms/hvac-practical-plan';
import {
  getHvacSimulationDefinition,
  replayHvacSimulation,
  applyHvacSimulationAction,
  buildHvacSimulationView,
  type HvacSimulationState,
} from '@/lib/lms/hvac-course-simulations';
import {
  applyHvac3dAction as applyHvac3dLabAction,
  buildHvac3dLabView,
  getHvac3dLabDefinition,
  replayHvac3dLab,
  type Hvac3dLabDefinition,
  type Hvac3dLabState,
} from '@/lib/lms/hvac-3d-lab';
import {
  applyHvac3dAction,
  buildHvac3dTaskView,
  getHvac3dTaskDefinition,
  replayHvac3dActions,
  type Hvac3dTaskDefinition,
  type Hvac3dTaskState,
} from '@/lib/lms/hvac-3d-task-engine';
import type {
  Hvac3dAction,
  Hvac3dTaskView,
} from '@/lib/lms/hvac-3d-task-types';
import type {
  Hvac3dLabResponse,
  Hvac3dLabView,
  HvacSimulationAction,
  HvacSimulationProgress,
  HvacSimulationView,
} from '@/lib/lms/hvac-simulation-types';
import {
  callSchema,
  callView,
  advanceCall,
  parseCall,
  type CallCommand,
} from '@/lib/lms/hvac-service-call-engine';
import { systems, serviceLesson, titles, type Equipment } from '@/lib/lms/hvac-service-call';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SAVED_EVENTS = 10000;
const ActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('set-control'),
      controlId: z.string().min(1).max(100),
      value: z.union([z.string().max(100), z.number().finite()]),
    })
    .strict(),
  z.object({ type: z.literal('observe') }).strict(),
  z
    .object({
      type: z.literal('choose'),
      stageId: z.string().min(1).max(100),
      optionId: z.string().min(1).max(100),
    })
    .strict(),
  // Tier-2 3D lab actions (pilot condenser lab). They travel in the same
  // history envelope; the engine that replays them is chosen by definition,
  // and each engine rejects the other families' action types during replay.
  z
    .object({
      type: z.literal('hotspot'),
      hotspotId: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal('attach-gauge'),
      hoseId: z.string().min(1).max(100),
      valveId: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal('measure'),
      componentId: z.string().min(1).max(100),
      step: z.string().min(1).max(100),
      verdict: z.string().min(1).max(100).optional(),
    })
    .strict(),
  // Tier-2 (interactive 3D) task actions, same envelope and dispatch rule.
  z
    .object({
      type: z.literal('interact-part'),
      taskId: z.string().min(1).max(100),
      partId: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal('attach-tool'),
      taskId: z.string().min(1).max(100),
      toolId: z.string().min(1).max(100),
      partId: z.string().min(1).max(100),
    })
    .strict(),
  z
    .object({
      type: z.literal('set-part-state'),
      taskId: z.string().min(1).max(100),
      partId: z.string().min(1).max(100),
      value: z.union([z.string().max(100), z.number().finite()]),
    })
    .strict(),
  z
    .object({
      type: z.literal('submit-reading'),
      taskId: z.string().min(1).max(100),
      value: z.number().finite(),
    })
    .strict(),
  z.object({ type: z.literal('reset') }).strict(),
]);
const IdentitySchema = z
  .object({ courseId: z.string().uuid(), lessonId: z.string().uuid() })
  .strict();
const RequestSchema = IdentitySchema.extend({
  simulationId: z.string().min(1).max(240),
  expectedRevision: z.number().int().min(0).max(MAX_SAVED_EVENTS),
  requestId: z.string().uuid(),
  action: ActionSchema,
}).strict();
const EventSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedRevision: z.number().int().min(0),
    action: ActionSchema,
  })
  .strict();
const HistorySchema = z
  .object({
    schemaVersion: z.literal(1),
    simulationId: z.string(),
    contentVersion: z.string(),
    revision: z.number().int().min(1).max(MAX_SAVED_EVENTS),
    events: z.array(EventSchema).min(1).max(MAX_SAVED_EVENTS),
  })
  .strict();
const ProgressRowSchema = z.object({
  id: z.string().uuid(),
  answers: z.unknown(),
  updated_at: z.string(),
  completed_at: z.string().nullable(),
});

type Definition = NonNullable<ReturnType<typeof getHvacSimulationDefinition>>;
type Database = Awaited<ReturnType<typeof createClient>>;
type SavedHistory = z.infer<typeof HistorySchema>;
type ProgressRow = z.infer<typeof ProgressRowSchema>;
type SimulatorRequest = z.infer<typeof RequestSchema>;

/**
 * A lesson's exercise resolves to exactly one engine: the original 2D stage
 * engine, or a Tier-2 task definition when the lesson carries one (or when
 * the request names the Tier-2 definition id explicitly). Persistence,
 * revision handling and scoring summaries are shared across both.
 */
type EngineBinding =
  | { kind: 'stages'; definition: Definition }
  | { kind: 'tasks3d'; definition: Hvac3dTaskDefinition }
  | { kind: 'lab'; definition: Hvac3dLabDefinition };
type AnyState = HvacSimulationState | Hvac3dTaskState | Hvac3dLabState;
type AnyView = HvacSimulationView | Hvac3dTaskView | Hvac3dLabView;
type AnyAction = HvacSimulationAction | Hvac3dAction;

const engineId = (engine: EngineBinding) => engine.definition.id;
const engineVersion = (engine: EngineBinding) => engine.definition.version;

type SimulatorContext = {
  db: Database;
  userId: string;
  courseId: string;
  lessonId: string;
  lessonSlug: string;
  engine: EngineBinding;
  learner: boolean;
};

function engineAction(
  action: Exclude<z.infer<typeof ActionSchema>, { type: 'reset' }>,
): AnyAction {
  // With this repository's strictNullChecks=false, Zod's union field type
  // admits an optional value on the two value-carrying actions. Narrow it
  // explicitly at the engine boundary.
  if (action.type === 'set-control') {
    if (typeof action.value !== 'string' && typeof action.value !== 'number') {
      throw new Error('A simulation control value is required');
    }
    return { type: action.type, controlId: action.controlId, value: action.value };
  }
  if (action.type === 'set-part-state') {
    if (typeof action.value !== 'string' && typeof action.value !== 'number') {
      throw new Error('A part state value is required');
    }
    return {
      type: action.type,
      taskId: action.taskId,
      partId: action.partId,
      value: action.value,
    };
  }
  return action as AnyAction;
}

function replayEngine(engine: EngineBinding, actions: AnyAction[]): AnyState {
  if (engine.kind === 'stages')
    return replayHvacSimulation(engine.definition, actions as HvacSimulationAction[]);
  if (engine.kind === 'lab')
    return replayHvac3dLab(engine.definition, actions as HvacSimulationAction[]);
  return replayHvac3dActions(engine.definition, actions as Hvac3dAction[]);
}

function buildEngineView(engine: EngineBinding, state: AnyState): AnyView {
  if (engine.kind === 'stages')
    return buildHvacSimulationView(engine.definition, state as HvacSimulationState);
  if (engine.kind === 'lab')
    return buildHvac3dLabView(engine.definition, state as Hvac3dLabState);
  return buildHvac3dTaskView(engine.definition, state as Hvac3dTaskState);
}

function applyEngineAction(engine: EngineBinding, state: AnyState, action: AnyAction): void {
  if (engine.kind === 'stages') {
    applyHvacSimulationAction(
      engine.definition,
      state as HvacSimulationState,
      action as HvacSimulationAction,
    );
  } else if (engine.kind === 'lab') {
    applyHvac3dLabAction(
      engine.definition,
      state as Hvac3dLabState,
      action as HvacSimulationAction,
    );
  } else {
    applyHvac3dAction(engine.definition, state as Hvac3dTaskState, action as Hvac3dAction);
  }
}

class SimulatorError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Cookie',
    },
  });
}

function failure(error: unknown) {
  if (error instanceof SimulatorError)
    return privateJson({ error: error.message, code: error.code }, error.status);
  logger.error(
    'HVAC simulation persistence failed',
    error instanceof Error ? error : new Error('Database operation failed'),
  );
  return privateJson(
    {
      error:
        'Simulator progress could not be confirmed. Retry the same action to check its save status.',
      code: 'PERSISTENCE_ERROR',
    },
    500,
  );
}

async function authenticate(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error || !user)
    throw new SimulatorError(401, 'UNAUTHORIZED', 'Sign in to use your course simulations.');
  const limited = await applyRateLimit(request, 'api', {
    key: `hvac-simulations:${user.id}`,
  });
  if (limited) {
    limited.headers.set('Cache-Control', 'private, no-store');
    limited.headers.set('Referrer-Policy', 'no-referrer');
    return limited;
  }
  return user.id;
}

async function authorizedContext(
  userId: string,
  identity: z.infer<typeof IdentitySchema>,
  requestedSimulationId?: string,
): Promise<SimulatorContext> {
  if (identity.courseId !== HVAC_PRACTICAL_COURSE_ID)
    throw new SimulatorError(
      404,
      'COURSE_NOT_FOUND',
      'This course does not have this HVAC simulation.',
    );
  const adminDb = await requireAdminClient();
  if (!adminDb) throw new SimulatorError(503, 'LESSON_ACCESS_DENIED', 'Access is unavailable.');
  const capacity = await getHvacAccessMode(adminDb, userId, identity.courseId);
  if (capacity.mode === 'denied')
    throw new SimulatorError(
      403,
      'LESSON_ACCESS_DENIED',
      'Enrollment or instructor license required.',
    );
  if (capacity.mode === 'learner') {
    try {
      await assertLessonAccess(userId, identity.lessonId);
    } catch (error) {
      const denied = accessErrorResponse(error);
      throw new SimulatorError(denied.status, 'LESSON_ACCESS_DENIED', denied.body.error);
    }
  }
  const db = await createClient();
  // This authenticated, SECURITY INVOKER RPC preserves the existing restrictive
  // MFA policy before any service-role write. It also fails closed until the
  // namespace-protection migration has been installed.
  const session = await db.rpc('hvac_simulation_session_ready');
  if (session.error)
    throw new SimulatorError(
      503,
      'SIMULATION_STORAGE_NOT_READY',
      'Simulation saving is not available yet. Please contact your instructor.',
    );
  if (session.data !== true)
    throw new SimulatorError(
      403,
      'SESSION_RESTRICTED',
      'Your session does not meet the course security requirements.',
    );
  const lesson = await db
    .from('course_lessons')
    .select('id,course_id,slug,is_published')
    .eq('id', identity.lessonId)
    .eq('course_id', identity.courseId)
    .maybeSingle();
  if (lesson.error) throw lesson.error;
  if (!lesson.data || lesson.data.is_published !== true || typeof lesson.data.slug !== 'string') {
    throw new SimulatorError(
      404,
      'LESSON_NOT_FOUND',
      'The published lesson was not found in this course.',
    );
  }
  // Engine resolution is by lesson: a Tier-2 lesson page names its task
  // definition id to select the 3D engine on a lesson that carries both;
  // any other id falls back to the lesson's own default engine so the
  // caller's simulation-mismatch check rejects it (400) instead of
  // re-routing the request to a different lesson's exercise. The Tier-2
  // pilot lab is the fallback for a lesson that carries neither a stage
  // simulation nor a task definition (the pilot lesson is lab-only).
  const stageDefinition = getHvacSimulationDefinition(identity.lessonId);
  const taskDefinition = getHvac3dTaskDefinition(identity.lessonId);
  const labDefinition = getHvac3dLabDefinition(identity.lessonId);
  let engine: EngineBinding | undefined;
  if (taskDefinition && requestedSimulationId === taskDefinition.id)
    engine = { kind: 'tasks3d', definition: taskDefinition };
  else if (stageDefinition) engine = { kind: 'stages', definition: stageDefinition };
  else if (taskDefinition) engine = { kind: 'tasks3d', definition: taskDefinition };
  else if (labDefinition) engine = { kind: 'lab', definition: labDefinition };
  if (!engine)
    throw new SimulatorError(
      404,
      'SIMULATION_NOT_CONFIGURED',
      'This lesson uses its existing assessment instead of a visual simulation.',
    );
  return {
    db,
    userId,
    ...identity,
    lessonSlug: lesson.data.slug,
    engine,
    learner: capacity.mode === 'learner',
  };
}

async function readProgress(context: SimulatorContext): Promise<ProgressRow | null> {
  const result = await context.db
    .from('interaction_progress')
    .select('id,answers,updated_at,completed_at')
    .eq('learner_id', context.userId)
    .eq('course_id', context.courseId)
    .eq('lesson_id', context.lessonId)
    .eq('interaction_id', engineId(context.engine))
    .eq('interaction_type', 'simulation')
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return null;
  const parsed = ProgressRowSchema.safeParse(result.data);
  if (!parsed.success)
    throw new SimulatorError(
      409,
      'INVALID_SAVED_STATE',
      'Saved simulation progress needs review. No progress was changed.',
    );
  return parsed.data;
}

function parseHistory(engine: EngineBinding, row: ProgressRow | null): SavedHistory | null {
  if (!row) return null;
  const parsed = HistorySchema.safeParse(row.answers);
  if (!parsed.success)
    throw new SimulatorError(
      409,
      'INVALID_SAVED_STATE',
      'Saved simulation progress needs review. No progress was changed.',
    );
  const history = parsed.data;
  if (history.simulationId !== engineId(engine) || history.contentVersion !== engineVersion(engine)) {
    throw new SimulatorError(
      409,
      'CONTENT_VERSION_MISMATCH',
      'The saved attempt uses a different simulation version. Ask your instructor to review it.',
    );
  }
  if (
    history.revision !== history.events.length ||
    new Set(history.events.map((event) => event.requestId)).size !== history.events.length ||
    history.events.some((event, index) => event.expectedRevision !== index)
  ) {
    throw new SimulatorError(
      409,
      'INVALID_SAVED_STATE',
      'Saved simulation history could not be verified. No progress was changed.',
    );
  }
  return history;
}

function restore(engine: EngineBinding, history: SavedHistory | null) {
  let currentActions: AnyAction[] = [];
  let attemptCount = history ? 1 : 0;
  let bestScore: number | null = null;
  let mastered = false;
  const includeResult = (view: AnyView) => {
    if (view.score !== null)
      bestScore = bestScore === null ? view.score : Math.max(bestScore, view.score);
    mastered ||= view.passed;
  };
  try {
    for (const event of history?.events ?? []) {
      if (event.action.type === 'reset') {
        if (!currentActions.length) throw new Error('Empty attempt reset');
        includeResult(buildEngineView(engine, replayEngine(engine, currentActions)));
        currentActions = [];
        attemptCount++;
      } else {
        currentActions.push(engineAction(event.action));
      }
    }
    const state = replayEngine(engine, currentActions);
    const view = buildEngineView(engine, state);
    includeResult(view);
    return { state, view, currentActions, attemptCount, mastered, bestScore };
  } catch {
    throw new SimulatorError(
      409,
      'INVALID_SAVED_STATE',
      'Saved simulation actions could not be replayed. No progress was changed.',
    );
  }
}

function responseFor(
  engine: EngineBinding,
  row: ProgressRow | null,
): { success: true; simulation: AnyView; progress: HvacSimulationProgress } {
  const history = parseHistory(engine, row);
  const restored = restore(engine, history);
  return {
    success: true,
    simulation: restored.view,
    progress: {
      revision: history?.revision ?? 0,
      attemptCount: restored.attemptCount,
      mastered: restored.mastered,
      bestScore: restored.bestScore,
      lastSavedAt: row?.updated_at ?? null,
    },
  };
}

function duplicateResponse(
  context: SimulatorContext,
  row: ProgressRow | null,
  input: SimulatorRequest,
) {
  const history = parseHistory(context.engine, row);
  const previous = history?.events.find((event) => event.requestId === input.requestId);
  if (!previous) return null;
  if (
    previous.expectedRevision !== input.expectedRevision ||
    JSON.stringify(previous.action) !== JSON.stringify(input.action)
  ) {
    throw new SimulatorError(
      409,
      'REQUEST_ID_REUSED',
      'This request ID was already used for a different action. Reload the simulation.',
    );
  }
  return responseFor(context.engine, row);
}

async function concurrentResult(context: SimulatorContext, input: SimulatorRequest) {
  const latest = await readProgress(context);
  const duplicate = duplicateResponse(context, latest, input);
  if (duplicate) return privateJson(duplicate);
  throw new SimulatorError(
    409,
    'REVISION_CONFLICT',
    'Progress changed in another request or tab. Reload the saved simulation before continuing.',
  );
}

function restoreLab(definition: Hvac3dLabDefinition, history: SavedHistory | null) {
  let currentActions: HvacSimulationAction[] = [];
  let attemptCount = history ? 1 : 0;
  let bestScore: number | null = null;
  let mastered = false;
  const includeResult = (view: ReturnType<typeof buildHvac3dLabView>) => {
    if (view.score !== null)
      bestScore = bestScore === null ? view.score : Math.max(bestScore, view.score);
    mastered ||= view.passed;
  };
  try {
    for (const event of history?.events ?? []) {
      if (event.action.type === 'reset') {
        if (!currentActions.length) throw new Error('Empty attempt reset');
        includeResult(buildHvac3dLabView(definition, replayHvac3dLab(definition, currentActions)));
        currentActions = [];
        attemptCount++;
      } else {
        currentActions.push(engineAction(event.action) as HvacSimulationAction);
      }
    }
    const state = replayHvac3dLab(definition, currentActions);
    const view = buildHvac3dLabView(definition, state);
    includeResult(view);
    return { state, view, currentActions, attemptCount, mastered, bestScore };
  } catch {
    throw new SimulatorError(
      409,
      'INVALID_SAVED_STATE',
      'Saved 3D lab actions could not be replayed. No progress was changed.',
    );
  }
}

function responseForLab(
  engine: Extract<EngineBinding, { kind: 'lab' }>,
  row: ProgressRow | null,
): Hvac3dLabResponse {
  const history = parseHistory(engine, row);
  const restored = restoreLab(engine.definition, history);
  return {
    success: true,
    lab: restored.view,
    progress: {
      revision: history?.revision ?? 0,
      attemptCount: restored.attemptCount,
      mastered: restored.mastered,
      bestScore: restored.bestScore,
      lastSavedAt: row?.updated_at ?? null,
    },
  };
}

function duplicateLabResponse(
  context: SimulatorContext,
  row: ProgressRow | null,
  input: SimulatorRequest,
) {
  const engine = context.engine;
  if (engine.kind !== 'lab') return null;
  const history = parseHistory(engine, row);
  const previous = history?.events.find((event) => event.requestId === input.requestId);
  if (!previous) return null;
  if (
    previous.expectedRevision !== input.expectedRevision ||
    JSON.stringify(previous.action) !== JSON.stringify(input.action)
  ) {
    throw new SimulatorError(
      409,
      'REQUEST_ID_REUSED',
      'This request ID was already used for a different action. Reload the 3D lab.',
    );
  }
  return responseForLab(engine, row);
}

async function concurrentLabResult(context: SimulatorContext, input: SimulatorRequest) {
  const latest = await readProgress(context);
  const duplicate = duplicateLabResponse(context, latest, input);
  if (duplicate) return privateJson(duplicate);
  throw new SimulatorError(
    409,
    'REVISION_CONFLICT',
    'Progress changed in another request or tab. Reload the saved 3D lab before continuing.',
  );
}

async function labPost(context: SimulatorContext, input: SimulatorRequest) {
  const engine = context.engine;
  if (engine.kind !== 'lab')
    throw new SimulatorError(404, 'SIMULATION_NOT_CONFIGURED', 'This lesson has no 3D lab.');
  const definition = engine.definition;
  if (input.simulationId !== definition.id)
    throw new SimulatorError(
      400,
      'SIMULATION_MISMATCH',
      'The 3D lab does not belong to this lesson.',
    );
  const current = await readProgress(context);
  const duplicate = duplicateLabResponse(context, current, input);
  if (duplicate) return privateJson(duplicate);
  const history = parseHistory(engine, current);
  if (input.expectedRevision !== (history?.revision ?? 0)) {
    throw new SimulatorError(
      409,
      'REVISION_CONFLICT',
      'Progress changed in another request or tab. Reload the saved 3D lab before continuing.',
    );
  }
  if ((history?.revision ?? 0) >= MAX_SAVED_EVENTS) {
    throw new SimulatorError(
      409,
      'HISTORY_LIMIT',
      'This 3D lab has reached its saved practice-history limit. Ask your instructor to review the retained attempts.',
    );
  }
  const restored = restoreLab(definition, history);
  try {
    if (input.action.type === 'reset') {
      if (!restored.currentActions.length)
        throw new Error('There is no practice attempt to restart.');
    } else {
      applyHvac3dLabAction(
        definition,
        restored.state,
        engineAction(input.action) as HvacSimulationAction,
      );
    }
  } catch {
    throw new SimulatorError(
      400,
      'INVALID_ACTION',
      'This action is not valid for the current state of the 3D lab. Check the current task and try again.',
    );
  }
  const nextHistory: SavedHistory = {
    schemaVersion: 1,
    simulationId: definition.id,
    contentVersion: definition.version,
    revision: (history?.revision ?? 0) + 1,
    events: [
      ...(history?.events ?? []),
      {
        requestId: input.requestId,
        expectedRevision: input.expectedRevision,
        action: input.action,
      },
    ],
  };
  const nextState = restoreLab(definition, nextHistory);
  const now = new Date().toISOString();
  const values = {
    learner_id: context.userId,
    course_id: context.courseId,
    lesson_id: context.lessonId,
    lesson_slug: context.lessonSlug,
    interaction_id: definition.id,
    interaction_type: 'simulation',
    answers: nextHistory,
    score: nextState.bestScore,
    completed: nextState.mastered,
    attempts: nextState.attemptCount,
    weak_objectives:
      nextState.view.finished && !nextState.view.passed ? [nextState.view.objective] : [],
    feedback: nextState.view.feedback ?? {},
    completed_at: nextState.mastered ? (current?.completed_at ?? now) : null,
    updated_at: now,
  };
  // Only this narrowly scoped, server-scored row is written with privilege.
  // Enrollment, lesson completion, exam scores and hours are never mutated.
  const writer = await requireAdminClient();
  if (!writer)
    throw new SimulatorError(503, 'PERSISTENCE_ERROR', 'Simulation saving is not available yet.');
  const save = current
    ? await writer
        .from('interaction_progress')
        .update(values)
        .eq('id', current.id)
        .eq('learner_id', context.userId)
        .eq('course_id', context.courseId)
        .eq('lesson_id', context.lessonId)
        .eq('interaction_id', definition.id)
        .eq('interaction_type', 'simulation')
        .eq('answers->>revision', String(input.expectedRevision))
        .eq('answers->>contentVersion', definition.version)
        .select('id,answers,updated_at,completed_at')
        .maybeSingle()
    : await writer
        .from('interaction_progress')
        .insert(values)
        .select('id,answers,updated_at,completed_at')
        .maybeSingle();
  if (save.error?.code === '23505') return await concurrentLabResult(context, input);
  if (save.error) throw save.error;
  if (!save.data) return await concurrentLabResult(context, input);
  const saved = ProgressRowSchema.safeParse(save.data);
  if (!saved.success) throw new Error('Saved 3D lab response could not be verified');
  return privateJson(responseForLab(engine, saved.data));
}

const callBody = IdentitySchema.extend({ serviceCall: callSchema }).strict();
async function serviceStore(ctx: SimulatorContext) {
  if (ctx.lessonId !== serviceLesson || !ctx.learner)
    throw new SimulatorError(
      403,
      'SERVICE_CALL_DENIED',
      'Independent assessment requires learner access to Chapter 14.',
    );
  // This invoker check binds the authenticated database session to the verified
  // learner and refuses to proceed without the restrictive seed-read policy.
  const owner = await ctx.db.rpc('hvac_service_call_owner');
  if (owner.error || owner.data !== ctx.userId)
    throw new SimulatorError(
      403,
      'SERVICE_CALL_DENIED',
      'Your assessment session could not be verified.',
    );
  return requireAdminClient();
}

const callId = (system: Equipment) => 'hvac-sim:service-call:v1:' + system;

async function serviceSummary(ctx: SimulatorContext) {
  const store = await serviceStore(ctx);
  const rows = await store
    .from('interaction_progress')
    .select('interaction_id,score,attempts,completed,updated_at')
    .eq('learner_id', ctx.userId)
    .eq('course_id', ctx.courseId)
    .eq('lesson_id', ctx.lessonId)
    .eq('interaction_type', 'simulation')
    .in('interaction_id', systems.map(callId));
  if (rows.error || !rows.data) throw Error('Service assessment summary unavailable');
  return privateJson({
    accountId: ctx.userId,
    scores: systems.map((system) => {
      const row = rows.data.find((item) => item.interaction_id === callId(system));
      return {
        system,
        attempts: row?.attempts ?? 0,
        best: row?.score ?? null,
        mastered: row?.completed === true,
        updatedAt: row?.updated_at ?? null,
      };
    }),
  });
}

async function serviceCall(ctx: SimulatorContext, system: Equipment, input?: CallCommand) {
  // Raw rows are server-only for learners. Never return seeds or other learners' history.
  const writer = await serviceStore(ctx);
  const id = callId(system);
  const current = await writer
    .from('interaction_progress')
    .select('id,answers,completed_at')
    .eq('learner_id', ctx.userId)
    .eq('course_id', ctx.courseId)
    .eq('lesson_id', ctx.lessonId)
    .eq('interaction_type', 'simulation')
    .eq('interaction_id', id)
    .maybeSingle();
  if (current.error) throw current.error;
  const stored = parseCall(system, current.data?.answers);
  if (!input) return privateJson({ accountId: ctx.userId, ...callView(stored) });
  const conflict = new SimulatorError(
    409,
    'REVISION_CONFLICT',
    'Reload the saved service call before continuing.',
  );
  if (stored.revision !== input.revision) throw conflict;
  const next = advanceCall(stored, input);
  if (!next)
    throw new SimulatorError(
      400,
      'INVALID_ACTION',
      'Choose an available action in the current service call.',
    );
  const view = callView(next);
  const mastered = next.calls.some((call) => call.result?.passed === true);
  const now = new Date().toISOString();
  const values = {
    learner_id: ctx.userId,
    course_id: ctx.courseId,
    lesson_id: ctx.lessonId,
    lesson_slug: ctx.lessonSlug,
    interaction_id: id,
    interaction_type: 'simulation',
    answers: next,
    attempts: view.attempts,
    score: view.best ?? null,
    completed: mastered,
    completed_at: mastered ? (current.data?.completed_at ?? now) : null,
    updated_at: now,
    weak_objectives:
      view.result && !view.result.passed ? [titles[system] + ' diagnosis and safe handoff'] : [],
    feedback: view.result ?? {},
  };
  const table = writer.from('interaction_progress');
  const mutation = current.data
    ? table
        .update(values)
        .eq('id', current.data.id)
        .eq('learner_id', ctx.userId)
        .eq('course_id', ctx.courseId)
        .eq('lesson_id', ctx.lessonId)
        .eq('interaction_type', 'simulation')
        .eq('interaction_id', id)
        .eq('answers->>revision', String(input.revision))
        .eq('answers->>contentVersion', 'call-v1')
    : table.insert(values);
  const saved = await mutation.select('id,answers').maybeSingle();
  if (saved.error?.code === '23505' || (!saved.error && !saved.data)) throw conflict;
  if (saved.error) throw saved.error;
  const confirmed = parseCall(system, saved.data.answers);
  if (confirmed.revision !== next.revision) throw conflict;
  return privateJson({ accountId: ctx.userId, ...callView(confirmed) });
}

export async function GET(request: NextRequest) {
  try {
    const identity = await authenticate(request);
    if (typeof identity !== 'string') return identity;
    const parsed = IdentitySchema.safeParse({
      courseId: request.nextUrl.searchParams.get('courseId'),
      lessonId: request.nextUrl.searchParams.get('lessonId'),
    });
    if (!parsed.success)
      throw new SimulatorError(400, 'INVALID_REQUEST', 'A valid course and lesson are required.');
    const requested = request.nextUrl.searchParams.get('serviceCall');
    if (requested !== null && request.headers.get('x-workbook-owner') !== identity)
      throw new SimulatorError(409, 'OWNER_CHANGED', 'Sign-in changed. Reopen the workbook.');
    const context = await authorizedContext(
      identity,
      parsed.data,
      request.nextUrl.searchParams.get('simulationId') ?? undefined,
    );
    if (requested !== null) {
      if (requested === 'summary') return await serviceSummary(context);
      const system = z.enum(systems).safeParse(requested);
      if (!system.success) throw new SimulatorError(400, 'INVALID_REQUEST', 'Unknown equipment.');
      return await serviceCall(context, system.data);
    }
    if (context.engine.kind === 'lab')
      return privateJson(responseForLab(context.engine, await readProgress(context)));
    return privateJson(responseFor(context.engine, await readProgress(context)));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const identity = await authenticate(request);
    if (typeof identity !== 'string') return identity;
    if (
      !request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    ) {
      throw new SimulatorError(400, 'INVALID_REQUEST', 'Send a same-site JSON simulation request.');
    }
    const raw = await request.text();
    if (raw.length > 16384)
      throw new SimulatorError(413, 'REQUEST_TOO_LARGE', 'The simulation action is too large.');
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new SimulatorError(400, 'INVALID_REQUEST', 'The simulation request is not valid JSON.');
    }
    const call = callBody.safeParse(body);
    if (call.success) {
      if (request.headers.get('x-workbook-owner') !== identity)
        throw new SimulatorError(409, 'OWNER_CHANGED', 'Sign-in changed. Reopen the workbook.');
      const { courseId, lessonId, serviceCall: command } = call.data;
      const context = await authorizedContext(identity, { courseId, lessonId });
      return await serviceCall(context, command.system, command);
    }
    const parsed = RequestSchema.safeParse(body);
    if (!parsed.success)
      throw new SimulatorError(
        400,
        'INVALID_REQUEST',
        'The simulation action is invalid. Scores and learner identity are determined by the server.',
      );
    const input = parsed.data;
    const context = await authorizedContext(
      identity,
      {
        courseId: input.courseId,
        lessonId: input.lessonId,
      },
      input.simulationId,
    );
    if (context.engine.kind === 'lab') return await labPost(context, input);
    if (input.simulationId !== engineId(context.engine))
      throw new SimulatorError(
        400,
        'SIMULATION_MISMATCH',
        'The simulation does not belong to this lesson.',
      );
    const current = await readProgress(context);
    const duplicate = duplicateResponse(context, current, input);
    if (duplicate) return privateJson(duplicate);
    const history = parseHistory(context.engine, current);
    if (input.expectedRevision !== (history?.revision ?? 0)) {
      throw new SimulatorError(
        409,
        'REVISION_CONFLICT',
        'Progress changed in another request or tab. Reload the saved simulation before continuing.',
      );
    }
    if ((history?.revision ?? 0) >= MAX_SAVED_EVENTS) {
      throw new SimulatorError(
        409,
        'HISTORY_LIMIT',
        'This simulation has reached its saved practice-history limit. Ask your instructor to review the retained attempts.',
      );
    }
    const restored = restore(context.engine, history);
    try {
      if (input.action.type === 'reset') {
        if (!restored.currentActions.length)
          throw new Error('There is no practice attempt to restart.');
      } else {
        applyEngineAction(context.engine, restored.state, engineAction(input.action));
      }
    } catch {
      throw new SimulatorError(
        400,
        'INVALID_ACTION',
        'This action is not valid for the current simulation state. Check the controls and current step.',
      );
    }
    const nextHistory: SavedHistory = {
      schemaVersion: 1,
      simulationId: engineId(context.engine),
      contentVersion: engineVersion(context.engine),
      revision: (history?.revision ?? 0) + 1,
      events: [
        ...(history?.events ?? []),
        {
          requestId: input.requestId,
          expectedRevision: input.expectedRevision,
          action: input.action,
        },
      ],
    };
    const nextState = restore(context.engine, nextHistory);
    const now = new Date().toISOString();
    const values = {
      learner_id: context.userId,
      course_id: context.courseId,
      lesson_id: context.lessonId,
      lesson_slug: context.lessonSlug,
      interaction_id: engineId(context.engine),
      interaction_type: 'simulation',
      answers: nextHistory,
      score: nextState.bestScore,
      completed: nextState.mastered,
      attempts: nextState.attemptCount,
      weak_objectives:
        nextState.view.finished && !nextState.view.passed ? [nextState.view.objective] : [],
      feedback: nextState.view.feedback ?? {},
      completed_at: nextState.mastered ? (current?.completed_at ?? now) : null,
      updated_at: now,
    };
    // Only this narrowly scoped, server-scored row is written with privilege.
    // Enrollment, lesson completion, exam scores and hours are never mutated.
    const writer = await requireAdminClient();
    const save = current
      ? await writer
          .from('interaction_progress')
          .update(values)
          .eq('id', current.id)
          .eq('learner_id', context.userId)
          .eq('course_id', context.courseId)
          .eq('lesson_id', context.lessonId)
          .eq('interaction_id', engineId(context.engine))
          .eq('interaction_type', 'simulation')
          .eq('answers->>revision', String(input.expectedRevision))
          .eq('answers->>contentVersion', engineVersion(context.engine))
          .select('id,answers,updated_at,completed_at')
          .maybeSingle()
      : await writer
          .from('interaction_progress')
          .insert(values)
          .select('id,answers,updated_at,completed_at')
          .maybeSingle();
    if (save.error?.code === '23505') return await concurrentResult(context, input);
    if (save.error) throw save.error;
    if (!save.data) return await concurrentResult(context, input);
    const saved = ProgressRowSchema.safeParse(save.data);
    if (!saved.success) throw new Error('Saved simulation response could not be verified');
    return privateJson(responseFor(context.engine, saved.data));
  } catch (error) {
    return failure(error);
  }
}
