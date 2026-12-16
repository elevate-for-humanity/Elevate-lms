import { NextResponse } from 'next/server';

/**
 * Honest lane registry: each AI lane is itself, status unverified until
 * live execution evidence exists. No fabricated ACTIVE/health, and no
 * endpoint is advertised that does not exist.
 */
export const AI_LANES = [
  { id: 'agent-paris', type: 'PARIS', name: 'PARIS', role: 'UNBLOCK_REPAIR', surface: 'admin POST /api/paris/execute; paris-code-repair cron', status: 'unverified' },
  { id: 'agent-ellie', type: 'ELLIE', name: 'ELLIE', role: 'CURRICULUM', surface: 'admin ai-assistant; LMS learner Ellie; ELLIE checks + ai_tasks drain', status: 'unverified' },
  { id: 'agent-lizzy', type: 'LIZZY', name: 'LIZZY', role: 'LOGISTICS', surface: 'ai_tasks drain (admin /api/cron/ai-lanes-drain, every 5 min)', status: 'unverified' },
  { id: 'agent-zora', type: 'ZORA', name: 'ZORA', role: 'COMPLIANCE', surface: 'signed verification verdicts; read-only ai_tasks drain', status: 'unverified' },
] as const;

export async function GET() {
  return NextResponse.json({
    agents: AI_LANES,
    summary: { total: AI_LANES.length, health: 'Requires live execution evidence' },
  });
}
