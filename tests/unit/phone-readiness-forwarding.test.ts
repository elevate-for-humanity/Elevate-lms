import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: vi.fn(async () => {}) }));
import { probePhoneReadiness } from '@/lib/phone/readiness-probe';

const NOW = new Date('2026-11-29T18:00:00.000Z');
const SYSTEM_ID = '341f59a3-b1d6-4360-8463-0ce0402f86fe';
const REVISION = '2026-11-29T17:00:00.000Z';
const OLDER_REVISION = '2026-11-29T15:00:00.000Z';

function getPath(row: any, column: string): unknown {
  return column.split('.').reduce((value: any, key) => value?.[key], row);
}

/** Minimal filter-applying stand-in for the Supabase query builder. */
function fakeDb(tables: Record<string, any[]>) {
  return {
    from(table: string) {
      const filters: Array<(row: any) => boolean> = [];
      let orderSpec: { column: string; ascending: boolean } | undefined;
      let limitN: number | undefined;
      const apply = () => {
        let out = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
        if (orderSpec) {
          const { column, ascending } = orderSpec;
          out = [...out].sort((a, b) => {
            const av = String(getPath(a, column) ?? '');
            const bv = String(getPath(b, column) ?? '');
            return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
          });
        }
        if (limitN !== undefined) out = out.slice(0, limitN);
        return out;
      };
      const chain: any = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters.push((row) => getPath(row, column) === value);
          return chain;
        },
        is: (column: string, value: unknown) => {
          filters.push((row) => getPath(row, column) === value);
          return chain;
        },
        order: (column: string, opts?: { ascending?: boolean }) => {
          orderSpec = { column, ascending: opts?.ascending !== false };
          return chain;
        },
        limit: (n: number) => {
          limitN = n;
          return chain;
        },
        maybeSingle: async () => ({ data: apply()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => void) => {
          const out = apply();
          resolve({ data: out, error: null, count: out.length });
        },
      };
      return chain;
    },
  };
}

function platformSystem(overrides: Record<string, unknown> = {}) {
  return {
    id: SYSTEM_ID,
    tenant_id: null,
    status: 'active',
    admin_extension: '100',
    created_at: '2026-11-02T00:00:00.000Z',
    forwarding_activation_admin_extension: '100',
    forwarding_activation_cellular: true,
    forwarding_activation_verified_at: '2026-11-29T17:05:00.000Z',
    forwarding_activation_settings_changed_at: REVISION,
    ...overrides,
  };
}

function adminExtension(overrides: Record<string, unknown> = {}) {
  return {
    extension: '100',
    enabled: true,
    admin_external_fallback: true,
    external_fallback_number: '+13179562748',
    forwarding_settings_changed_at: REVISION,
    // Presence heartbeats keep advancing updated_at after the receipt;
    // verification must not compare against it.
    updated_at: '2026-11-29T17:59:00.000Z',
    communication_workspaces: { phone_system_id: SYSTEM_ID },
    ...overrides,
  };
}

async function forwardingCheck(tables: Record<string, any[]>) {
  const readiness = await probePhoneReadiness(fakeDb(tables) as any, {
    fetchFn: (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch,
    now: NOW,
  });
  return readiness.checks.find((c) => c.id === 'forwarding');
}

const baseTables = () => ({
  phone_numbers: [
    { provider: 'twilio', source: 'provider', is_primary: true, status: 'active', e164: '+14632401404', capabilities: { voice: true, sms: true } },
  ],
  phone_webrtc_devices: [],
  phone_calls: [],
  phone_systems: [platformSystem()],
  communication_extensions: [adminExtension()],
});

describe('forwarding readiness verification', () => {
  it('passes when the receipt matches the current settings revision, even after later heartbeats', async () => {
    const check = await forwardingCheck(baseTables());
    expect(check?.status).toBe('pass');
  });

  it('an older tenant system does not shadow the platform system', async () => {
    const tables = baseTables();
    tables.phone_systems = [
      {
        id: 'tenant-system',
        tenant_id: 'tenant-1',
        status: 'active',
        admin_extension: '200',
        created_at: '2026-10-01T00:00:00.000Z',
        forwarding_activation_admin_extension: null,
        forwarding_activation_cellular: null,
        forwarding_activation_verified_at: null,
        forwarding_activation_settings_changed_at: null,
      },
      platformSystem(),
    ];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('pass');
  });

  it('a receipt recorded for an older settings revision does not verify the current settings', async () => {
    const tables = baseTables();
    tables.phone_systems = [
      platformSystem({
        forwarding_activation_settings_changed_at: OLDER_REVISION,
        forwarding_activation_verified_at: '2026-11-29T17:45:00.000Z',
      }),
    ];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('unknown');
  });

  it('turning forwarding back on is not verified by the receipt from before it was off', async () => {
    const tables = baseTables();
    tables.communication_extensions = [
      adminExtension({ forwarding_settings_changed_at: '2026-11-29T17:30:00.000Z' }),
    ];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('unknown');
  });

  it('a current receipt without the cellular leg does not pass', async () => {
    const tables = baseTables();
    tables.phone_systems = [platformSystem({ forwarding_activation_cellular: false })];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('unknown');
  });

  it('saved-off forwarding with a verified removal receipt reads as off', async () => {
    const tables = baseTables();
    tables.communication_extensions = [
      adminExtension({ admin_external_fallback: false, external_fallback_number: null }),
    ];
    tables.phone_systems = [platformSystem({ forwarding_activation_cellular: false })];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('not_configured');
    expect(check?.detail).toMatch(/verified the removal/);
  });

  it('saved-off forwarding with a live cellular receipt still on the PBX is not reported complete', async () => {
    const tables = baseTables();
    tables.communication_extensions = [
      adminExtension({
        admin_external_fallback: false,
        external_fallback_number: null,
        forwarding_settings_changed_at: '2026-11-29T17:30:00.000Z',
      }),
    ];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('unknown');
  });

  it('forwarding that was never turned on reads as plain off', async () => {
    const tables = baseTables();
    tables.communication_extensions = [
      adminExtension({
        admin_external_fallback: false,
        external_fallback_number: null,
        forwarding_settings_changed_at: null,
      }),
    ];
    tables.phone_systems = [
      platformSystem({
        forwarding_activation_admin_extension: null,
        forwarding_activation_cellular: null,
        forwarding_activation_verified_at: null,
        forwarding_activation_settings_changed_at: null,
      }),
    ];
    const check = await forwardingCheck(tables);
    expect(check?.status).toBe('not_configured');
    expect(check?.detail).not.toMatch(/verified the removal/);
  });
});
