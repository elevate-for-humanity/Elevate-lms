import { describe, expect, it, vi } from 'vitest';
import { derivePushScope, appsForAlertKind } from '@/lib/notifications/push-scope';
import { workflowsForKind, configRevision, enqueuePbxApply } from '@/lib/phone/pbx-apply';
import { decideDeploymentOutcome } from '@/lib/devstudio/deployment-lifecycle';

vi.mock('@/lib/devstudio/github-token', () => ({
  getGitHubTokenCandidates: async () => ['test-token'],
}));

describe('push subscription scoping (P3/M1)', () => {
  it('derives the app from origin + referer path against the registry', () => {
    expect(
      derivePushScope('https://admin.elevateforhumanity.org', 'https://admin.elevateforhumanity.org/mail'),
    ).toMatchObject({ app: 'mail', scope: '/mail/' });
    expect(
      derivePushScope('https://phone.elevateforhumanity.org', 'https://phone.elevateforhumanity.org/phone/dial-pad'),
    ).toMatchObject({ app: 'phone', scope: '/phone/' });
    expect(
      derivePushScope('https://admin.elevateforhumanity.org', 'https://admin.elevateforhumanity.org/students'),
    ).toMatchObject({ app: 'admin', scope: '/' });
    expect(derivePushScope('https://evil.example', 'https://evil.example/mail').app).toBe('unknown');
    expect(derivePushScope(null, null).app).toBe('unknown');
  });

  it('routes alert kinds only to their apps, never unknown', () => {
    expect(appsForAlertKind('incoming_call')).toEqual(['phone']);
    expect(appsForAlertKind('voicemail')).toEqual(['phone']);
    expect(appsForAlertKind('email')).toContain('mail');
    expect(appsForAlertKind('email')).not.toContain('phone');
    expect(appsForAlertKind('sign_in')).toEqual(['admin', 'lms']);
  });
});

describe('PBX apply pipeline (P1/P4)', () => {
  it('maps save kinds to the reviewed applier workflows', () => {
    expect(workflowsForKind('settings')).toEqual(['repair-paris-saved-settings.yml']);
    expect(workflowsForKind('menu')).toEqual(['repair-paris-saved-settings.yml']);
    expect(workflowsForKind('voicemail_greeting')).toEqual(['apply-voicemail-greetings.yml']);
  });

  it('revision is stable regardless of key order', () => {
    expect(configRevision({ a: 1, b: 2 })).toBe(configRevision({ b: 2, a: 1 }));
    expect(configRevision({ a: 1 })).not.toBe(configRevision({ a: 2 }));
  });

  function fakeDb() {
    const updates: Array<{ table: string; values: any }> = [];
    const db = {
      from(table: string) {
        return {
          insert: () => ({
            select: () => ({ single: async () => ({ data: { id: 'job-1' }, error: null }) }),
          }),
          update: (values: any) => {
            updates.push({ table, values });
            return { eq: async () => ({ error: null }) };
          },
        };
      },
    };
    return { db, updates };
  }

  it('dispatches the applier and records dispatched state', async () => {
    const { db, updates } = fakeDb();
    const request = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await enqueuePbxApply(
      db,
      { phoneSystemId: 'sys-1', kind: 'settings' },
      { request: request as any, tokens: async () => ['t'] },
    );
    expect(result.status).toBe('dispatched');
    expect(request).toHaveBeenCalledWith(
      expect.stringContaining('repair-paris-saved-settings.yml/dispatches'),
      expect.anything(),
    );
    expect(updates.some((u) => u.values.apply_status === 'dispatched')).toBe(true);
  });

  it('records failure instead of claiming applied when dispatch is refused', async () => {
    const { db, updates } = fakeDb();
    const request = vi.fn(async () => new Response(null, { status: 422 }));
    const result = await enqueuePbxApply(
      db,
      { phoneSystemId: 'sys-1', kind: 'voicemail_greeting' },
      { request: request as any, tokens: async () => ['t'] },
    );
    expect(result.status).toBe('failed');
    expect(result.message).toContain('unchanged');
    expect(updates.some((u) => u.values.apply_status === 'failed')).toBe(true);
  });
});

describe('deployment lifecycle completion (S3)', () => {
  const row = {
    id: 'd1',
    service: 'admin',
    status: 'deploying',
    target_sha: 'a'.repeat(40),
    started_at: new Date().toISOString(),
  };
  it('succeeds only when the live version serves the target SHA', () => {
    expect(
      decideDeploymentOutcome({ row, run: { status: 'completed', conclusion: 'success' }, liveSha: 'a'.repeat(40) }).action,
    ).toBe('success');
    expect(
      decideDeploymentOutcome({ row, run: { status: 'completed', conclusion: 'success' }, liveSha: 'b'.repeat(40) }).action,
    ).toBe('wait');
  });
  it('fails on a failed workflow run', () => {
    expect(
      decideDeploymentOutcome({ row, run: { status: 'completed', conclusion: 'failure' }, liveSha: null }).action,
    ).toBe('failed');
  });
  it('fails instead of pending forever past the verify deadline', () => {
    const old = { ...row, started_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() };
    expect(decideDeploymentOutcome({ row: old, run: null, liveSha: 'b'.repeat(40) }).action).toBe('failed');
  });
});
