import { expect, it, vi } from 'vitest';
import {
  evaluateCredentialHealth,
  recordCredentialHealth,
} from '@/lib/ai/paris/credential-health';

vi.mock('server-only', () => ({}));

const NOW = new Date('2026-12-24T12:00:00.000Z');

it('evaluator: a passing self-test resets the failure count and stays silent', () => {
  const h = evaluateCredentialHealth({
    now: NOW, ok: true, priorConsecutiveFailures: 3, priorLastOkAt: null,
  });
  expect(h).toMatchObject({ ok: true, consecutiveFailures: 0, alarm: false, lastOkAt: NOW.toISOString() });
});

it('evaluator: one failure is recorded but does not alarm', () => {
  const h = evaluateCredentialHealth({
    now: NOW, ok: false, error: 'boom', priorConsecutiveFailures: 0, priorLastOkAt: '2026-12-24T11:00:00.000Z',
  });
  expect(h).toMatchObject({ ok: false, consecutiveFailures: 1, alarm: false });
});

it('evaluator: a second consecutive failure is the un-healed case and alarms', () => {
  const h = evaluateCredentialHealth({
    now: NOW, ok: false, error: 'boom', priorConsecutiveFailures: 1, priorLastOkAt: null,
  });
  expect(h).toMatchObject({ ok: false, consecutiveFailures: 2, alarm: true });
});

function fixtureDb(priorHealth?: Record<string, unknown> | null) {
  const agent: any = { id: 'agent-paris', metadata: priorHealth ? { credential_health: priorHealth } : {} };
  const notifications: any[] = [];
  const db = {
    from(table: string) {
      const q: any = {
        _mode: 'select',
        select() { return q; },
        eq() { return q; },
        maybeSingle: async () => ({ data: table === 'ai_agents' ? agent : null, error: null }),
        update(values: any) { q._mode = 'update'; q._values = values; return q; },
        upsert(values: any) { notifications.push(values); return Promise.resolve({ error: null }); },
        then(resolve: any) {
          if (q._mode === 'update') {
            Object.assign(agent, q._values);
            return Promise.resolve(resolve({ data: null, error: null }));
          }
          return Promise.resolve(resolve({ data: [], error: null }));
        },
      };
      return q;
    },
  };
  return { db, agent, notifications };
}

it('record: a healed failure writes only the ledger heartbeat', async () => {
  const { db, agent, notifications } = fixtureDb({ consecutive_failures: 1, last_ok_at: null });
  const h = await recordCredentialHealth(db as any, NOW, { mintAndRead: async () => {} });
  expect(h.ok).toBe(true);
  expect(h.recorded).toBe(true);
  expect(agent.metadata.credential_health).toMatchObject({ ok: true, consecutive_failures: 0 });
  expect(notifications).toHaveLength(0);
});

it('record: two dead cycles raise exactly one named defect', async () => {
  const { db, notifications } = fixtureDb({ consecutive_failures: 1, last_ok_at: null });
  const h = await recordCredentialHealth(db as any, NOW, {
    mintAndRead: async () => { throw new Error('GHAPP_TOKEN_MINT_HTTP_401'); },
  });
  expect(h.ok).toBe(false);
  expect(h.alarm).toBe(true);
  expect(notifications).toHaveLength(1);
  expect(notifications[0]).toMatchObject({
    type: 'credential_health_failed',
    idempotency_key: 'credential-health-failed:2026-12-24',
  });
});
