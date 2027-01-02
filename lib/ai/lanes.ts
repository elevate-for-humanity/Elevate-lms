/**
 * Honest lane registry: each AI lane is itself, status unverified until
 * live execution evidence exists. No fabricated ACTIVE/health, and no
 * endpoint is advertised that does not exist.
 * Lives outside the route file: Next route modules may only export handlers
 * and route config, so exporting this from route.ts fails build typecheck.
 */
export const AI_LANES = [
  { id: 'agent-paris', type: 'PARIS', name: 'PARIS', role: 'UNBLOCK_REPAIR', surface: 'admin POST /api/paris/execute; paris-code-repair cron', status: 'unverified' },
  { id: 'agent-ellie', type: 'ELLIE', name: 'ELLIE', role: 'CURRICULUM', surface: 'admin ai-assistant; LMS learner Ellie; ELLIE checks + ai_tasks drain', status: 'unverified' },
  { id: 'agent-ellis', type: 'ELLIS', name: 'ELLIS', role: 'INFRASTRUCTURE', surface: 'ai_tasks drain (admin /api/cron/ai-lanes-drain + /api/cron/agent-queue-drain, swept every 5 min by cron-scheduler queue-processors + ai_tasks insert trigger); infrastructure/database engineering: database census + service health reads', status: 'unverified' },
  { id: 'agent-lizzy', type: 'LIZZY', name: 'LIZZY', role: 'LOGISTICS', surface: 'ai_tasks drain (admin /api/cron/ai-lanes-drain + /api/cron/agent-queue-drain, swept every 5 min by cron-scheduler queue-processors + ai_tasks insert trigger)', status: 'unverified' },
  { id: 'agent-zora', type: 'ZORA', name: 'ZORA', role: 'COMPLIANCE', surface: 'signed verification verdicts recorded in compliance_events; producer-fed scoped findings, remediation, release holds and corrections via the same lane drains', status: 'unverified' },
] as const;

/**
 * Supporting lanes the registry knows but that are not named agents:
 * the authoring engine, the comms lane, the marketing lane, the Dev
 * Studio workshop itself, and the owned model underneath everything.
 * Their roster entries live here (the lane registry) so the AI Team
 * roster surface (lib/ai/agent-registry.ts getAgentRoster) composes
 * ONE roster from ONE source of truth — no product surface keeps its
 * own copy of what an agent means. Plain language on purpose: these
 * lines are written for the business owner, not an engineer.
 */
export interface SupportingLaneRosterEntry {
  key: string;
  name: string;
  /** What the name is / stands for, in plain words. */
  plainName: string;
  /** Its ONE job. */
  job: string;
  /** What it takes in. */
  takesIn: string;
  /** What finished work it puts out. */
  putsOut: string;
  /** Where its proof lives — the ledger/record that backs its claims. */
  proof: string;
}

export const AI_SUPPORTING_LANES: SupportingLaneRosterEntry[] = [
  {
    key: 'course-builder',
    name: 'Course Builder',
    plainName: 'Course Builder — the authoring engine ELLIE directs',
    job: 'Assembles complete courses — lessons, media, and quizzes — from an outline.',
    takesIn: 'A course outline and its source material.',
    putsOut: 'A built course, ready for ELLIE to check and publish.',
    proof: 'Its build job record (ultimate_build_jobs): every build it runs is written there.',
  },
  {
    key: 'comms',
    name: 'Comms',
    plainName: 'Comms — the phone and messaging lane',
    job: 'Handles phone calls and text messages.',
    takesIn: 'Incoming calls and messages, and follow-ups that are owed.',
    putsOut: 'Answered calls, returned messages, and follow-ups sent.',
    proof: 'The platform phone and message records: every call and message is logged there.',
  },
  {
    key: 'marketing',
    name: 'Marketing',
    plainName: 'Marketing — the content and drafting lane',
    job: 'Drafts the content — posts, pages, and campaign copy.',
    takesIn: 'A program or offer to promote.',
    putsOut: 'Finished drafts, ready for the owner\u2019s word. Nothing publishes itself.',
    proof: 'The content drafts and post records kept in the platform.',
  },
  {
    key: 'dev-studio',
    name: 'Dev Studio',
    plainName: 'Dev Studio — the workshop the team works in',
    job: 'Where building and repair jobs are started, watched, and finished.',
    takesIn: 'A job the owner or the team starts.',
    putsOut: 'Finished, shipped work.',
    proof: 'Its run record (studio_runs): every job\u2019s steps and outcome are written there.',
  },
  {
    key: 'owned-model',
    name: 'Owned Model',
    plainName: 'The Owned Model — Elevate\u2019s own AI engine, underneath the whole team',
    job: 'Does the thinking for every lane — it is the brain each agent calls on.',
    takesIn: 'A question or a piece of work from any lane.',
    putsOut: 'The answer, or the drafted work, the lane asked for.',
    proof: 'The runtime record (paris_runtime_events): every call it answers is logged there.',
  },
];
