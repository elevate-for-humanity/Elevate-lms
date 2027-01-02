/**
 * lib/ai/agent-permissions.ts
 *
 * The runtime reader for the per-agent permission maps in
 * ai_agents.permissions (owner orders, Jan 1, 2027 — the column was
 * '{}' on every row and nothing read it; migration
 * 20270103090000 populates the maps).
 *
 * The map is the least-privilege contract for a lane:
 *
 *   { version, lane, tools[], capabilities[], surfaces[],
 *     self_grant: { mode: 'in_map_only',
 *                   outside_scope: 'named_setup_item_never_runtime_stall' },
 *     denied[] }
 *
 * Semantics, pinned by tests:
 *   - An empty or malformed map permits NOTHING. There is no
 *     permissive default and no blanket grant: a capability is
 *     permitted only when it is explicitly listed.
 *   - `denied` wins over every list (the human-only surfaces —
 *     payment changes, credential awards, record deletion, and the
 *     migrations.* family the tool registry grants to no agent —
 *     stay denied even if a future map edit lists them).
 *   - The self-grant regime (owner, Dec 24, 2026): a component may
 *     self-grant INSIDE its map's scope. Anything outside the map
 *     is a named setup item — surfaced as a recorded refusal, never
 *     a runtime stall and never a silent widening of the map.
 *
 * The lane engine (lib/ai/lizzy/engine.ts) consults this module
 * before claiming a task: a task whose required tool is outside
 * the lane's map is not executed by that lane. It stays waiting,
 * and the refusal is recorded in the lane's feed/heartbeat
 * metadata (see recordPermissionRefusal in
 * lib/ai/lane-recording.ts) — never a hard crash of the drain.
 */

export interface AgentPermissionMap {
  version: number;
  lane: string | null;
  tools: string[];
  capabilities: string[];
  surfaces: string[];
  selfGrantMode: string | null;
  outsideScope: string | null;
  denied: string[];
}

export const EMPTY_PERMISSION_MAP: AgentPermissionMap = {
  version: 0,
  lane: null,
  tools: [],
  capabilities: [],
  surfaces: [],
  selfGrantMode: null,
  outsideScope: null,
  denied: [],
};

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

/**
 * Parse a raw ai_agents.permissions value into a map. Anything
 * that is not a plain object with the expected list fields parses
 * to the empty map — nothing permitted — rather than throwing:
 * a malformed registry row must fail closed, not crash a drain.
 */
export function parsePermissionMap(raw: unknown): AgentPermissionMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_PERMISSION_MAP;
  const record = raw as Record<string, unknown>;
  const selfGrant =
    record.self_grant && typeof record.self_grant === 'object' && !Array.isArray(record.self_grant)
      ? (record.self_grant as Record<string, unknown>)
      : {};
  return {
    version: typeof record.version === 'number' ? record.version : 0,
    lane: typeof record.lane === 'string' ? record.lane : null,
    tools: stringList(record.tools),
    capabilities: stringList(record.capabilities),
    surfaces: stringList(record.surfaces),
    selfGrantMode: typeof selfGrant.mode === 'string' ? selfGrant.mode : null,
    outsideScope: typeof selfGrant.outside_scope === 'string' ? selfGrant.outside_scope : null,
    denied: stringList(record.denied),
  };
}

export function isPermissionMapEmpty(map: AgentPermissionMap): boolean {
  return map.tools.length === 0 && map.capabilities.length === 0 && map.surfaces.length === 0;
}

export interface PermissionDecision {
  permitted: boolean;
  /** Why a dispatch was refused; present exactly when permitted is false. */
  reason?: string;
}

/**
 * Answer one capability question against a map. `kind` selects the
 * list consulted ('tool' | 'capability' | 'surface'). Denied wins
 * over listed for every kind.
 */
export function checkPermission(
  map: AgentPermissionMap,
  kind: 'tool' | 'capability' | 'surface',
  name: string,
): PermissionDecision {
  if (map.denied.includes(name)) {
    return { permitted: false, reason: `PERMISSION_DENIED: ${name} is on the lane's denied list (human-only surface)` };
  }
  const list = kind === 'tool' ? map.tools : kind === 'capability' ? map.capabilities : map.surfaces;
  if (list.includes(name)) return { permitted: true };
  if (isPermissionMapEmpty(map)) {
    return {
      permitted: false,
      reason: `PERMISSION_MAP_EMPTY: the lane has no permission map on record, so nothing is permitted (setup item: populate ai_agents.permissions)`,
    };
  }
  return {
    permitted: false,
    reason: `PERMISSION_OUT_OF_SCOPE: ${kind} ${name} is outside the lane's permission map (setup item: widen the map by migration, never at runtime)`,
  };
}

export function isToolPermitted(map: AgentPermissionMap, toolName: string): boolean {
  return checkPermission(map, 'tool', toolName).permitted;
}

type PermissionDb = { from: (table: string) => any };

/**
 * Load one agent's permission map from the production registry by
 * slug. A missing registry row returns null (the caller decides
 * what absence means); a present row always parses — an empty or
 * malformed permissions value parses to the empty map.
 */
export async function loadAgentPermissionMap(
  db: PermissionDb,
  slug: string,
): Promise<AgentPermissionMap | null> {
  const { data, error } = await db
    .from('ai_agents')
    .select('permissions')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new Error(`PERMISSION_MAP_READ_FAILED: ${error.message}`);
  if (!data) return null;
  return parsePermissionMap(data.permissions);
}

/**
 * The lane-engine gate: may `agent` (an ai_tasks agent_type, e.g.
 * 'ELLIS') dispatch `toolName`? Reads the agent's own registry row
 * (slug = lowercased agent_type). A missing registry row permits
 * the dispatch — the registry's absence is already alarmed by the
 * feed-health watchdogs, and this gate must not invent a second,
 * contradictory failure mode for it; an existing row with an empty
 * or out-of-scope map refuses.
 */
export async function checkLaneToolPermission(
  db: PermissionDb,
  agent: string,
  toolName: string,
): Promise<PermissionDecision> {
  const map = await loadAgentPermissionMap(db, agent.toLowerCase());
  if (!map) return { permitted: true };
  return checkPermission(map, 'tool', toolName);
}
