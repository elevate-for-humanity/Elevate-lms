/**
 * Permission maps (owner orders, Jan 1, 2027): ai_agents.permissions
 * was '{}' on every row and nothing read it. These tests pin the
 * runtime reader's contract (lib/ai/agent-permissions.ts):
 *   - an empty or malformed map permits NOTHING (fail closed);
 *   - an in-scope tool/capability/surface is permitted;
 *   - an out-of-scope ask is refused with a named setup-item reason;
 *   - the denied list wins over every grant (human-only surfaces);
 *   - the registry loader reads the agent's own row by slug, and a
 *     missing row is reported as absence, not as an empty map.
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_PERMISSION_MAP,
  checkLaneToolPermission,
  checkPermission,
  isPermissionMapEmpty,
  isToolPermitted,
  loadAgentPermissionMap,
  parsePermissionMap,
} from '@/lib/ai/agent-permissions';

const ELLIS_MAP = {
  version: 1,
  lane: 'ELLIS',
  tools: ['ellis.database.census', 'system.health', 'devstudio.health', 'workflows.inspect', 'studio.repository.status'],
  capabilities: ['supabase', 'schema_validation'],
  surfaces: ['ai_tasks:ELLIS'],
  self_grant: { mode: 'in_map_only', outside_scope: 'named_setup_item_never_runtime_stall' },
  denied: ['migrations.run', 'payment_changes'],
};

describe('parsePermissionMap', () => {
  it('parses a populated map', () => {
    const map = parsePermissionMap(ELLIS_MAP);
    expect(map.lane).toBe('ELLIS');
    expect(map.tools).toContain('ellis.database.census');
    expect(map.selfGrantMode).toBe('in_map_only');
    expect(map.outsideScope).toBe('named_setup_item_never_runtime_stall');
    expect(isPermissionMapEmpty(map)).toBe(false);
  });

  it('parses empty, null, and malformed values to the empty map', () => {
    for (const raw of [{}, null, undefined, 'nope', 42, [], { tools: 'system.health' }]) {
      const map = parsePermissionMap(raw);
      expect(isPermissionMapEmpty(map)).toBe(true);
      expect(map).toEqual(EMPTY_PERMISSION_MAP);
    }
  });
});

describe('checkPermission', () => {
  it('empty map permits nothing', () => {
    const decision = checkPermission(EMPTY_PERMISSION_MAP, 'tool', 'system.health');
    expect(decision.permitted).toBe(false);
    if (!decision.permitted) expect(decision.reason).toContain('PERMISSION_MAP_EMPTY');
    expect(isToolPermitted(EMPTY_PERMISSION_MAP, 'system.health')).toBe(false);
  });

  it('in-scope tool is permitted', () => {
    const map = parsePermissionMap(ELLIS_MAP);
    expect(checkPermission(map, 'tool', 'system.health')).toEqual({ permitted: true });
    expect(checkPermission(map, 'capability', 'schema_validation')).toEqual({ permitted: true });
    expect(checkPermission(map, 'surface', 'ai_tasks:ELLIS')).toEqual({ permitted: true });
  });

  it('out-of-scope tool is refused with the setup-item reason', () => {
    const map = parsePermissionMap(ELLIS_MAP);
    const decision = checkPermission(map, 'tool', 'courses.generate');
    expect(decision.permitted).toBe(false);
    if (!decision.permitted) {
      expect(decision.reason).toContain('PERMISSION_OUT_OF_SCOPE');
      expect(decision.reason).toContain('courses.generate');
    }
  });

  it('denied wins even when the tool is also listed', () => {
    const map = parsePermissionMap({ ...ELLIS_MAP, tools: [...ELLIS_MAP.tools, 'migrations.run'] });
    const decision = checkPermission(map, 'tool', 'migrations.run');
    expect(decision.permitted).toBe(false);
    if (!decision.permitted) expect(decision.reason).toContain('PERMISSION_DENIED');
  });
});

function fakeDb(rows: Record<string, unknown>) {
  return {
    from: () => ({
      select: () => ({
        eq: (_column: string, slug: string) => ({
          maybeSingle: async () => ({ data: rows[slug] ?? null, error: null }),
        }),
      }),
    }),
  } as never;
}

describe('registry loading', () => {
  it('loads the agent row by slug and parses its map', async () => {
    const map = await loadAgentPermissionMap(fakeDb({ ellis: { permissions: ELLIS_MAP } }), 'ellis');
    expect(map?.lane).toBe('ELLIS');
    expect(map && isToolPermitted(map, 'ellis.database.census')).toBe(true);
  });

  it('a present row with {} permissions is the empty map — nothing permitted', async () => {
    const decision = await checkLaneToolPermission(fakeDb({ zora: { permissions: {} } }), 'ZORA', 'system.health');
    expect(decision.permitted).toBe(false);
  });

  it('a missing registry row is absence (permitted), never a fabricated refusal', async () => {
    expect(await loadAgentPermissionMap(fakeDb({}), 'ghost')).toBeNull();
    const decision = await checkLaneToolPermission(fakeDb({}), 'GHOST', 'system.health');
    expect(decision.permitted).toBe(true);
  });
});
