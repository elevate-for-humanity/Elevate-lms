/**
 * ZORA producer (Dec 23, 2026): before this module nothing in the
 * codebase inserted an ai_tasks row for ZORA — 0 tasks, ever. These
 * tests pin the four real sources, the correlation dedupe, and the
 * producer -> drain path: a produced ZORA task is claimed by her
 * lane engine and completes.
 */
import { describe, expect, it, vi } from 'vitest';
import { produceZoraComplianceTasks } from '@/lib/ai/zora-producer';
import {
  drainLaneQueue,
  type LizzyExecutor,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from '@/lib/ai/lizzy/engine';

const NOW = new Date('2026-12-23T15:00:00.000Z');

type Row = Record<string, any>;

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private mode: 'select' | 'insert' = 'select';
  private payload: Row | null = null;
  constructor(private rows: Row[]) {}
  select() { return this; }
  insert(payload: Row) { this.mode = 'insert'; this.payload = payload; return this; }
  eq(col: string, val: unknown) { this.filters.push((r) => r[col] === val); return this; }
  in(col: string, vals: unknown[]) { this.filters.push((r) => vals.includes(r[col])); return this; }
  lte(col: string, val: unknown) { this.filters.push((r) => String(r[col]) <= String(val)); return this; }
  order() { return this; }
  limit() { return this; }
  async maybeSingle() {
    const matched = this.rows.filter((r) => this.filters.every((f) => f(r)));
    return { data: matched[0] ?? null, error: null };
  }
  then(onFulfilled: any, onRejected: any) {
    if (this.mode === 'insert') {
      const row = { id: `task-${this.rows.length + 1}`, ...this.payload };
      this.rows.push(row);
      return Promise.resolve({ data: row, error: null }).then(onFulfilled, onRejected);
    }
    const matched = this.rows.filter((r) => this.filters.every((f) => f(r)));
    return Promise.resolve({ data: matched, error: null }).then(onFulfilled, onRejected);
  }
}

function fakeDb(seed: Record<string, Row[]>) {
  const tables = new Map(Object.entries(seed).map(([k, v]) => [k, [...v]]));
  const db = { from: (name: string) => new FakeQuery(tables.get(name) ?? (tables.set(name, []), tables.get(name)!)) };
  return { db: db as never, tables };
}

const seed = () => ({
  provider_compliance_artifacts: [
    { id: 'art-soon', tenant_id: 'tenant-1', label: 'CPR Certification', artifact_type: 'certificate', expires_at: '2027-01-10' },
    { id: 'art-expired', tenant_id: 'tenant-1', label: 'Liability Insurance', artifact_type: 'insurance', expires_at: '2026-12-01' },
    { id: 'art-far', tenant_id: 'tenant-1', label: 'Long Term License', artifact_type: 'license', expires_at: '2027-06-01' },
  ],
  compliance_items: [
    { id: 'item-bad', title: 'Missing W-9', category: 'General', status: 'non_compliant', description: 'No W-9 on file.' },
    { id: 'item-hold', title: 'Existing hold', category: 'zora_release_hold', status: 'non_compliant', description: 'Hold.' },
    { id: 'item-zora', title: 'ZORA finding: evidence gap', category: 'zora_finding', status: 'pending', description: 'Gap.' },
  ],
  compliance_evidence: [
    { id: 'ev-1', item_id: 'item-zora', file_name: 'evidence.pdf', created_at: '2026-12-23T10:00:00.000Z' },
  ],
  ai_tasks: [] as Row[],
});

describe('produceZoraComplianceTasks', () => {
  it('creates one ZORA task per real source item, with the right tools', async () => {
    const { db, tables } = fakeDb(seed());
    const summary = await produceZoraComplianceTasks(db, { now: NOW });
    const tasks = tables.get('ai_tasks')!;
    expect(summary.created).toBe(4);
    expect(summary.byKind).toEqual({ finding: 1, release_hold: 1, remediation: 1, correction: 1 });
    expect(tasks.every((t) => t.agent_type === 'ZORA' && t.status === 'queued')).toBe(true);
    const byTool = Object.fromEntries(tasks.map((t) => [t.tool_name, t]));
    expect(byTool['compliance.findings.create'].correlation_id).toBe('zora:artifact:art-soon:finding');
    expect(byTool['compliance.release-hold.create'].correlation_id).toBe('zora:artifact:art-expired:release_hold');
    expect(byTool['compliance.remediation.create'].correlation_id).toBe('zora:item-remediation:item-bad');
    expect(byTool['compliance.items.correct'].correlation_id).toBe('zora:evidence-correction:ev-1');
    expect(byTool['compliance.items.correct'].tool_input).toMatchObject({ id: 'item-zora', status: 'compliant' });
    // The far-future artifact and the existing release hold produced nothing.
    expect(tasks.some((t) => String(t.correlation_id).includes('art-far'))).toBe(false);
    expect(tasks.some((t) => String(t.correlation_id).includes('item-hold'))).toBe(false);
  });

  it('never duplicates a source: a second scan creates nothing', async () => {
    const { db, tables } = fakeDb(seed());
    await produceZoraComplianceTasks(db, { now: NOW });
    const second = await produceZoraComplianceTasks(db, { now: NOW });
    expect(second.created).toBe(0);
    expect(second.existing).toBe(4);
    expect(tables.get('ai_tasks')).toHaveLength(4);
  });

  it('a produced ZORA task flows producer -> drain -> completed', async () => {
    const { db, tables } = fakeDb(seed());
    await produceZoraComplianceTasks(db, { now: NOW });
    const produced = tables.get('ai_tasks')!.find((t) => t.tool_name === 'compliance.findings.create')!;

    const rows: LizzyTaskRow[] = [{
      id: produced.id, agent_type: 'ZORA', status: 'queued',
      title: produced.title, command: produced.command,
      tool_name: produced.tool_name, tool_input: produced.tool_input,
      attempts: 0, created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
    }];
    const store: LizzyTaskStore = {
      agentType: 'ZORA',
      async fetchTasks(statuses) { return rows.filter((r) => statuses.includes(r.status)); },
      async updateTask(id, patch, guard) {
        const row = rows.find((r) => r.id === id);
        if (!row || row.status !== guard.expectedStatus) return false;
        Object.assign(row, patch);
        return true;
      },
    };
    const execute: LizzyExecutor = vi.fn(async () => ({
      ok: true, executed: true, status: 'completed' as const,
      message: 'finding recorded', tool: 'compliance.findings.create',
      payload: { success: true, item: { id: 'item-new' } }, traceId: 'trace-1',
    }));
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ZORA');
    expect(summary.completed).toBe(1);
    expect(rows[0].status).toBe('completed');
    expect(rows[0].result_json).toMatchObject({ agent: 'ZORA', role: 'COMPLIANCE', engine: 'zora-engine-v1' });
  });
});
