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
  { id: 'agent-lizzy', type: 'LIZZY', name: 'LIZZY', role: 'LOGISTICS', surface: 'ai_tasks drain (admin /api/cron/ai-lanes-drain + /api/cron/agent-queue-drain, swept every 5 min by cron-scheduler queue-processors + ai_tasks insert trigger)', status: 'unverified' },
  { id: 'agent-zora', type: 'ZORA', name: 'ZORA', role: 'COMPLIANCE', surface: 'signed verification verdicts recorded in compliance_events; producer-fed scoped findings, remediation, release holds and corrections via the same lane drains', status: 'unverified' },
] as const;
