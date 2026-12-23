/**
 * lib/ai/zora-producer.ts
 *
 * ZORA's task producer (ZORA wiring, Dec 23, 2026).
 *
 * Before this module, NOTHING in the codebase inserted an ai_tasks
 * row for ZORA — she had an engine (lib/ai/lizzy/engine.ts lane
 * drain), tools, and a registry entry, but no producer, so her queue
 * was empty by construction: 0 ZORA tasks, ever. This producer is
 * the missing half. It scans the platform's real compliance sources
 * and enqueues one ZORA task per source item, as a matter of course:
 *
 *   provider_compliance_artifacts expiring within 30 days
 *     -> compliance.findings.create (a finding for ZORA to record)
 *   provider_compliance_artifacts already expired
 *     -> compliance.release-hold.create (protective hold)
 *   compliance_items in status 'non_compliant'
 *     -> compliance.remediation.create (a remediation task)
 *   compliance_evidence newly filed on an open ZORA-authored item
 *     -> compliance.items.correct (approval-gated: the drain parks
 *        it at awaiting_approval for a human decision, by design)
 *
 * Idempotency: every task carries a deterministic correlation_id
 * derived from its source row (`zora:<source>:<id>[:<kind>]`). The
 * producer checks for an existing ZORA row with that correlation
 * before inserting and never duplicates a source — a source gets
 * exactly one ZORA task, whatever its outcome was.
 *
 * Callers: the ai-lanes-drain cron route (every 5 minutes, before
 * the lane drains run, so produced work is consumed in the same
 * tick) and the compliance-expiration cron route.
 */

export const ZORA_PRODUCER_ID = 'zora-producer-v1';

export type ZoraTaskKind = 'finding' | 'release_hold' | 'remediation' | 'correction';

export interface ZoraProducerSummary {
  created: number;
  existing: number;
  byKind: Record<ZoraTaskKind, number>;
}

type ProducerDb = { from: (table: string) => any };

interface ZoraTaskSpec {
  kind: ZoraTaskKind;
  correlationId: string;
  title: string;
  description: string;
  command: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  tenantId?: string | null;
}

async function enqueueZoraTask(
  db: ProducerDb,
  spec: ZoraTaskSpec,
  now: Date,
): Promise<'created' | 'existing'> {
  const { data: prior, error: lookupError } = await db
    .from('ai_tasks')
    .select('id,status')
    .eq('agent_type', 'ZORA')
    .eq('correlation_id', spec.correlationId)
    .maybeSingle();
  if (lookupError) throw new Error(`ZORA_PRODUCER_LOOKUP_FAILED: ${lookupError.message}`);
  if (prior) return 'existing';

  const stamp = now.toISOString();
  const { error: insertError } = await db.from('ai_tasks').insert({
    agent_type: 'ZORA',
    status: 'queued',
    title: spec.title.slice(0, 500),
    description: spec.description.slice(0, 5000),
    command: spec.command.slice(0, 5000),
    tool_name: spec.toolName,
    tool_input: spec.toolInput,
    tenant_id: spec.tenantId ?? null,
    correlation_id: spec.correlationId,
    trace_id: spec.correlationId,
    attempts: 0,
    created_at: stamp,
    updated_at: stamp,
  });
  if (insertError) throw new Error(`ZORA_PRODUCER_INSERT_FAILED: ${insertError.message}`);
  return 'created';
}

export async function produceZoraComplianceTasks(
  db: ProducerDb,
  options: { now?: Date; limit?: number } = {},
): Promise<ZoraProducerSummary> {
  const now = options.now ?? new Date();
  const limit = Math.max(1, options.limit ?? 25);
  const summary: ZoraProducerSummary = {
    created: 0,
    existing: 0,
    byKind: { finding: 0, release_hold: 0, remediation: 0, correction: 0 },
  };
  const record = async (spec: ZoraTaskSpec) => {
    const outcome = await enqueueZoraTask(db, spec, now);
    if (outcome === 'created') {
      summary.created += 1;
      summary.byKind[spec.kind] += 1;
    } else {
      summary.existing += 1;
    }
  };

  // ── Source 1: provider compliance artifacts expiring / expired ──
  const in30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const { data: artifacts, error: artifactError } = await db
    .from('provider_compliance_artifacts')
    .select('id, tenant_id, label, artifact_type, expires_at')
    .lte('expires_at', in30)
    .order('expires_at', { ascending: true })
    .limit(limit);
  if (artifactError) throw new Error(`ZORA_PRODUCER_ARTIFACT_SCAN_FAILED: ${artifactError.message}`);
  for (const artifact of artifacts ?? []) {
    const expired = String(artifact.expires_at) < now.toISOString().split('T')[0];
    const kind: ZoraTaskKind = expired ? 'release_hold' : 'finding';
    const toolName = expired ? 'compliance.release-hold.create' : 'compliance.findings.create';
    const title = expired
      ? `Release hold: expired compliance artifact "${artifact.label}"`
      : `Compliance finding: "${artifact.label}" expires ${artifact.expires_at}`;
    const description = expired
      ? `Provider compliance artifact "${artifact.label}" (${artifact.artifact_type}) expired on ${artifact.expires_at}. Record a protective release hold pending independent compliance verification.`
      : `Provider compliance artifact "${artifact.label}" (${artifact.artifact_type}) expires on ${artifact.expires_at}, within 30 days. Record a compliance finding so the expiry is tracked to resolution.`;
    await record({
      kind,
      correlationId: `zora:artifact:${artifact.id}:${kind}`,
      title,
      description,
      command: description,
      toolName,
      toolInput: {
        title,
        description,
        source: { type: 'provider_compliance_artifact', id: artifact.id, tenant_id: artifact.tenant_id ?? null },
      },
      tenantId: artifact.tenant_id ?? null,
    });
  }

  // ── Source 2: non-compliant checklist items need remediation ──
  const { data: items, error: itemError } = await db
    .from('compliance_items')
    .select('id,title,category,status,description')
    .eq('status', 'non_compliant')
    .order('created_at', { ascending: true })
    .limit(limit);
  if (itemError) throw new Error(`ZORA_PRODUCER_ITEM_SCAN_FAILED: ${itemError.message}`);
  for (const item of items ?? []) {
    // A release hold is a protective state, not a defect to remediate;
    // ZORA-authored findings and general items get remediation tasks.
    if (item.category === 'zora_release_hold') continue;
    const title = `Remediation: ${item.title ?? item.id}`;
    const description = `Compliance item "${item.title ?? item.id}" (category ${item.category ?? 'General'}) is non_compliant. Create a remediation task describing the corrective work required. ${item.description ?? ''}`.trim();
    await record({
      kind: 'remediation',
      correlationId: `zora:item-remediation:${item.id}`,
      title,
      description,
      command: description,
      toolName: 'compliance.remediation.create',
      toolInput: {
        title,
        description,
        source: { type: 'compliance_item', id: item.id },
      },
    });
  }

  // ── Source 3: new evidence on an open ZORA item -> correction ──
  const { data: evidence, error: evidenceError } = await db
    .from('compliance_evidence')
    .select('id,item_id,file_name,created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (evidenceError) throw new Error(`ZORA_PRODUCER_EVIDENCE_SCAN_FAILED: ${evidenceError.message}`);
  const itemIds = [...new Set((evidence ?? []).map((row: any) => row.item_id).filter(Boolean))];
  if (itemIds.length > 0) {
    const { data: evidenceItems, error: evidenceItemError } = await db
      .from('compliance_items')
      .select('id,title,category,status')
      .in('id', itemIds);
    if (evidenceItemError) throw new Error(`ZORA_PRODUCER_EVIDENCE_ITEM_SCAN_FAILED: ${evidenceItemError.message}`);
    const itemById = new Map<string, any>((evidenceItems ?? []).map((item: any) => [item.id as string, item]));
    for (const row of (evidence ?? []) as any[]) {
      const item = itemById.get(row.item_id);
      if (!item || typeof item.category !== 'string' || !item.category.startsWith('zora_')) continue;
      if (item.status === 'compliant') continue;
      const title = `Verify correction: ${item.title ?? item.id}`;
      const description = `Evidence "${row.file_name ?? row.id}" was filed on ZORA compliance item "${item.title ?? item.id}" (status ${item.status}). Verify the correction and, with human approval, mark the item compliant.`;
      await record({
        kind: 'correction',
        correlationId: `zora:evidence-correction:${row.id}`,
        title,
        description,
        command: description,
        toolName: 'compliance.items.correct',
        toolInput: {
          id: item.id,
          status: 'compliant',
          source: { type: 'compliance_evidence', id: row.id, item_id: item.id },
        },
      });
    }
  }

  return summary;
}
