/**
 * lib/ai/compliance-ledger.ts
 *
 * The compliance ledger writer (ZORA wiring, Dec 23, 2026).
 *
 * `public.compliance_events` existed since the baseline migration as
 * ZORA's verdict home, but NO code anywhere wrote to it — the table
 * had zero writers and zero rows, so ZORA's findings and signed
 * verdicts left no ledger proof. This module is that writer. Every
 * ZORA compliance action (finding, remediation, release hold,
 * correction, signed verdict) records one attributed event here:
 * `agent_type` carries the author, `compliance_item_id` the checklist
 * item, `task_id` the ai_tasks row that produced the action, and
 * `verdict`/`signature` the signed-verdict fields when the event is a
 * verdict.
 *
 * Writers fail loud: a failed insert throws
 * COMPLIANCE_LEDGER_WRITE_FAILED and the caller must not report the
 * action as recorded. Callers that mutate another table first (the
 * compliance items route) compensate on this failure so a success
 * response always means the ledger row exists.
 */

export type ComplianceLedgerAgent = 'PARIS' | 'ELLIE' | 'LIZZY' | 'ZORA' | 'HUMAN' | 'SYSTEM';

export interface ComplianceLedgerEventInput {
  agentType: ComplianceLedgerAgent;
  /** Machine-readable action, e.g. 'zora.finding_created'. */
  action: string;
  /** Auth user the action is attributed to, when one exists. */
  userId?: string | null;
  complianceItemId?: string | null;
  taskId?: string | null;
  verdict?: string | null;
  signature?: string | null;
  details?: Record<string, unknown>;
}

export interface ComplianceLedgerEvent {
  id: string;
  agent_type: string;
  action: string;
  compliance_item_id: string | null;
  task_id: string | null;
  verdict: string | null;
  signature: string | null;
}

type LedgerDb = {
  from: (table: string) => any;
};

export async function recordComplianceEvent(
  db: LedgerDb,
  input: ComplianceLedgerEventInput,
): Promise<ComplianceLedgerEvent> {
  const { data, error } = await db
    .from('compliance_events')
    .insert({
      user_id: input.userId ?? null,
      action: input.action,
      agent_type: input.agentType,
      compliance_item_id: input.complianceItemId ?? null,
      task_id: input.taskId ?? null,
      verdict: input.verdict ?? null,
      signature: input.signature ?? null,
      details: {
        ...(input.details ?? {}),
        agent_type: input.agentType,
        action: input.action,
      },
    })
    .select('id,agent_type,action,compliance_item_id,task_id,verdict,signature')
    .single();
  if (error || !data) {
    throw new Error(`COMPLIANCE_LEDGER_WRITE_FAILED: ${error?.message ?? 'insert returned no row'}`);
  }
  return data as ComplianceLedgerEvent;
}

/** The four ZORA compliance tools and the ledger action/verdict each records. */
export const ZORA_TOOL_LEDGER_ACTIONS: Readonly<Record<string, { action: string; verdict: string }>> = {
  'compliance.findings.create': { action: 'zora.finding_created', verdict: 'finding' },
  'compliance.remediation.create': { action: 'zora.remediation_created', verdict: 'remediation' },
  'compliance.release-hold.create': { action: 'zora.release_hold_created', verdict: 'release_hold' },
  'compliance.items.correct': { action: 'zora.correction_applied', verdict: 'correction' },
};

/** Extract the compliance item id from a compliance tool's payload, in
 * the shapes the items route returns ({ item: { id } }, { id }). */
export function complianceItemIdFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const item = record.item;
  if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string') {
    return (item as Record<string, unknown>).id as string;
  }
  return typeof record.id === 'string' ? record.id : null;
}

/**
 * Record one executed ZORA compliance tool in the ledger. Only the
 * four registered ZORA tools produce ledger events; anything else is
 * a programming error and throws rather than writing a vague row.
 * The stored details keep the tool's own identifying inputs (title /
 * status / source) — never verification receipts or secrets.
 */
export async function recordZoraToolEvent(
  db: LedgerDb,
  input: {
    toolName: string;
    toolInput?: Record<string, unknown> | null;
    payload?: unknown;
    taskId?: string | null;
    userId?: string | null;
  },
): Promise<ComplianceLedgerEvent> {
  const mapping = ZORA_TOOL_LEDGER_ACTIONS[input.toolName];
  if (!mapping) throw new Error(`COMPLIANCE_LEDGER_TOOL_UNMAPPED: ${input.toolName}`);
  const toolInput = input.toolInput ?? {};
  const details: Record<string, unknown> = { tool: input.toolName };
  if (typeof toolInput.title === 'string') details.title = toolInput.title;
  if (typeof toolInput.status === 'string') details.status = toolInput.status;
  if (toolInput.source && typeof toolInput.source === 'object' && !Array.isArray(toolInput.source)) {
    details.source = toolInput.source;
  }
  return recordComplianceEvent(db, {
    agentType: 'ZORA',
    action: mapping.action,
    userId: input.userId ?? null,
    complianceItemId: complianceItemIdFromPayload(input.payload)
      ?? (typeof toolInput.id === 'string' ? toolInput.id : null),
    taskId: input.taskId ?? null,
    verdict: mapping.verdict,
    details,
  });
}
