import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => {
  const extension: Record<string, any> = {};
  const system: Record<string, any> = {};
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
  const actor = {
    user: { id: 'owner-1' },
    roles: ['admin'],
    previewing: false,
    db: {
      from(table: string) {
        let patch: Record<string, unknown> | undefined;
        const query: any = {
          select: () => query,
          eq: () => query,
          update(value: Record<string, unknown>) {
            patch = value;
            updates.push({ table, patch: value });
            return query;
          },
          async maybeSingle() {
            return {
              data: table === 'communication_extensions'
                ? extension
                : table === 'phone_systems'
                  ? system
                  : table === 'phone_numbers'
                    ? { e164: '+14632401404' }
                    : null,
              error: null,
            };
          },
          then(resolve: (value: unknown) => unknown) {
            if (table === 'communication_extensions' && patch) Object.assign(extension, patch);
            return Promise.resolve({ data: null, error: null }).then(resolve);
          },
        };
        return query;
      },
    },
  };
  return { actor, extension, system, updates };
});

vi.mock('@/lib/phone/actor-response', () => ({
  phoneActorResponse: async () => ({ actor: state.actor }),
}));
vi.mock('@/lib/phone/asterisk', () => ({
  asteriskDeviceStatus: vi.fn(),
  asteriskDeviceId: (id: string) => id,
}));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));

import { PATCH } from '@/apps/lms/app/api/program-holder/phone/route';
import { ADMIN_FORWARDING_NUMBER } from '@/lib/phone/forwarding-policy';

function settingsRequest(fields: Record<string, unknown> = {}) {
  return new Request('https://admin.example/api/program-holder/phone', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ringMode: 'ring',
      availabilitySource: 'manual',
      schedule: {},
      ringSeconds: 25,
      voicemailGreeting: 'Leave a message.',
      ...fields,
    }),
  });
}

beforeEach(() => {
  state.updates.length = 0;
  for (const key of Object.keys(state.extension)) delete state.extension[key];
  for (const key of Object.keys(state.system)) delete state.system[key];
  Object.assign(state.extension, {
    id: 'extension-1',
    profile_id: 'owner-1',
    extension: '100',
    enabled: true,
    ring_mode: 'ring',
    admin_external_fallback: true,
    external_fallback_number: ADMIN_FORWARDING_NUMBER,
    communication_workspaces: { id: 'workspace-1', phone_system_id: 'system-1' },
  });
  Object.assign(state.system, { id: 'system-1', tenant_id: null, admin_extension: '100' });
  state.actor.roles = ['admin'];
  state.actor.previewing = false;
});

describe('phone settings forwarding writes', () => {
  it.each([
    ['configured administrator', ['admin'], '100'],
    ['actor whose forwarding fields are masked', ['staff'], '100'],
    ['legacy operator extension', ['admin'], '0'],
  ])('preserves enabled forwarding on an unrelated save by %s', async (_label, roles, extension) => {
    state.actor.roles = roles as string[];
    state.extension.extension = extension;
    const response = await PATCH(settingsRequest());
    expect(response.status).toBe(200);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].patch).not.toHaveProperty('admin_external_fallback');
    expect(state.updates[0].patch).not.toHaveProperty('external_fallback_number');
    expect(state.extension.admin_external_fallback).toBe(true);
    expect(state.extension.external_fallback_number).toBe(ADMIN_FORWARDING_NUMBER);
    expect(state.extension.voicemail_greeting).toBe('Leave a message.');
    expect(await response.json()).not.toHaveProperty('forwardingActivation');
  });

  it.each(['admin', 'staff'])('preserves enabled forwarding when a cached %s form sends masked legacy fields', async role => {
    state.actor.roles = [role];
    const response = await PATCH(settingsRequest({
      externalFallbackEnabled: false,
      externalFallbackNumber: '',
    }));
    expect(response.status).toBe(200);
    expect(state.updates[0].patch).not.toHaveProperty('admin_external_fallback');
    expect(state.updates[0].patch).not.toHaveProperty('external_fallback_number');
    expect(state.extension.admin_external_fallback).toBe(true);
    expect(state.extension.external_fallback_number).toBe(ADMIN_FORWARDING_NUMBER);
    expect(await response.json()).not.toHaveProperty('forwardingActivation');
  });

  it.each([
    ['staff', ['staff'], '100', null, '100'],
    ['tenant administrator', ['admin'], '100', 'tenant-1', '100'],
    ['legacy operator alias', ['admin'], '0', null, '100'],
    ['unconfigured administrator', ['admin'], '100', null, null],
  ])('rejects both enable and disable attempts by %s', async (_label, roles, extension, tenant, admin) => {
    state.actor.roles = roles as string[];
    state.extension.extension = extension;
    state.system.tenant_id = tenant;
    state.system.admin_extension = admin;
    for (const enabled of [true, false]) {
      const response = await PATCH(settingsRequest({
        forwardingChanged: true,
        externalFallbackEnabled: enabled,
        externalFallbackNumber: ADMIN_FORWARDING_NUMBER,
      }));
      expect(response.status).toBe(403);
      expect(state.updates).toHaveLength(0);
      expect(state.extension.admin_external_fallback).toBe(true);
      expect(state.extension.external_fallback_number).toBe(ADMIN_FORWARDING_NUMBER);
    }
  });

  it.each(['admin', 'super_admin'])('allows configured administrator 100 to enable and disable as %s', async role => {
    state.actor.roles = [role];
    for (const enabled of [false, true]) {
      const response = await PATCH(settingsRequest({
        forwardingChanged: true,
        externalFallbackEnabled: enabled,
        externalFallbackNumber: '(317) 956-2748',
      }));
      expect(response.status).toBe(200);
      expect(state.extension.admin_external_fallback).toBe(enabled);
      expect(state.extension.external_fallback_number).toBe(enabled ? ADMIN_FORWARDING_NUMBER : null);
      expect(await response.json()).toEqual({ ok: true, forwardingActivation: 'pending_pbx_verification' });
    }
  });

  it('allows an explicitly configured administrator 0 without treating every operator alias as the owner', async () => {
    state.system.admin_extension = '0';
    state.extension.extension = '0';
    const response = await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackEnabled: false }));
    expect(response.status).toBe(200);
    expect(state.extension.admin_external_fallback).toBe(false);
    expect(state.extension.external_fallback_number).toBeNull();
  });

  it('authorizes number-only attempts before rejecting an incomplete forwarding update', async () => {
    state.actor.roles = ['staff'];
    expect((await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackNumber: '' }))).status).toBe(403);
    state.actor.roles = ['admin'];
    expect((await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackNumber: ADMIN_FORWARDING_NUMBER }))).status).toBe(400);
    expect(state.updates).toHaveLength(0);
    expect(state.extension.admin_external_fallback).toBe(true);
  });

  it.each([null, 'false', 0])('does not coerce malformed enabled value %s into disabling forwarding', async enabled => {
    const response = await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackEnabled: enabled }));
    expect(response.status).toBe(400);
    expect(state.updates).toHaveLength(0);
    expect(state.extension.admin_external_fallback).toBe(true);
  });

  it.each([null, 'true', 1])('rejects malformed forwarding intent %s without changing the route', async intent => {
    const response = await PATCH(settingsRequest({ forwardingChanged: intent, externalFallbackEnabled: false }));
    expect(response.status).toBe(400);
    expect(state.updates).toHaveLength(0);
    expect(state.extension.admin_external_fallback).toBe(true);
  });

  it('rejects an unapproved forwarding number without disturbing the existing route', async () => {
    const response = await PATCH(settingsRequest({
      forwardingChanged: true,
      externalFallbackEnabled: true,
      externalFallbackNumber: '+12125550199',
    }));
    expect(response.status).toBe(400);
    expect(state.updates).toHaveLength(0);
    expect(state.extension.external_fallback_number).toBe(ADMIN_FORWARDING_NUMBER);
  });

  it('rejects enabling without a forwarding destination', async () => {
    const response = await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackEnabled: true }));
    expect(response.status).toBe(400);
    expect(state.updates).toHaveLength(0);
    expect(state.extension.external_fallback_number).toBe(ADMIN_FORWARDING_NUMBER);
  });

  it('keeps portal previews read-only even for a configured administrator', async () => {
    state.actor.previewing = true;
    expect((await PATCH(settingsRequest({ forwardingChanged: true, externalFallbackEnabled: false }))).status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });
});
