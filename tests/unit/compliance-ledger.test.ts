/**
 * Compliance ledger writer (Dec 23, 2026): compliance_events had
 * zero writers in code and zero rows. These tests pin the writer's
 * attribution, its tool-event mapping, and its fail-loud contract.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  complianceItemIdFromPayload,
  recordComplianceEvent,
  recordZoraToolEvent,
  ZORA_TOOL_LEDGER_ACTIONS,
} from '@/lib/ai/compliance-ledger';

function fakeDb(fail = false) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const db = {
    from: vi.fn((table: string) => ({
      insert: (row: Record<string, unknown>) => {
        inserts.push({ table, row });
        return {
          select: () => ({
            single: async () => fail
              ? { data: null, error: { message: 'ledger unavailable' } }
              : { data: { id: 'event-1', ...row }, error: null },
          }),
        };
      },
    })),
  };
  return { db, inserts };
}

describe('recordComplianceEvent', () => {
  it('writes an attributed event with item, task, verdict and signature', async () => {
    const { db, inserts } = fakeDb();
    const event = await recordComplianceEvent(db as never, {
      agentType: 'ZORA',
      action: 'zora.verdict_signed',
      userId: 'user-1',
      complianceItemId: 'item-1',
      taskId: 'task-1',
      verdict: 'verified',
      signature: 'sig-abc',
      details: { goal: 'check the thing' },
    });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe('compliance_events');
    expect(inserts[0].row).toMatchObject({
      agent_type: 'ZORA',
      action: 'zora.verdict_signed',
      user_id: 'user-1',
      compliance_item_id: 'item-1',
      task_id: 'task-1',
      verdict: 'verified',
      signature: 'sig-abc',
    });
    expect((inserts[0].row.details as Record<string, unknown>).agent_type).toBe('ZORA');
    expect(event.id).toBe('event-1');
  });

  it('fails loud when the ledger insert fails — never reports a phantom record', async () => {
    const { db } = fakeDb(true);
    await expect(recordComplianceEvent(db as never, {
      agentType: 'ZORA', action: 'zora.finding_created',
    })).rejects.toThrow('COMPLIANCE_LEDGER_WRITE_FAILED');
  });
});

describe('recordZoraToolEvent', () => {
  it.each(Object.entries(ZORA_TOOL_LEDGER_ACTIONS))('maps %s to its ledger action', async (tool, mapping) => {
    const { db, inserts } = fakeDb();
    await recordZoraToolEvent(db as never, {
      toolName: tool,
      toolInput: { title: 'A finding', id: 'item-9' },
      payload: { success: true, item: { id: 'item-9' } },
      taskId: 'task-7',
    });
    expect(inserts[0].row).toMatchObject({
      agent_type: 'ZORA',
      action: mapping.action,
      verdict: mapping.verdict,
      compliance_item_id: 'item-9',
      task_id: 'task-7',
    });
  });

  it('refuses to write a vague event for an unmapped tool', async () => {
    const { db, inserts } = fakeDb();
    await expect(recordZoraToolEvent(db as never, { toolName: 'courses.generate' }))
      .rejects.toThrow('COMPLIANCE_LEDGER_TOOL_UNMAPPED');
    expect(inserts).toHaveLength(0);
  });

  it('extracts item ids from both payload shapes', () => {
    expect(complianceItemIdFromPayload({ item: { id: 'a' } })).toBe('a');
    expect(complianceItemIdFromPayload({ id: 'b' })).toBe('b');
    expect(complianceItemIdFromPayload({ success: true })).toBeNull();
    expect(complianceItemIdFromPayload(null)).toBeNull();
  });
});
