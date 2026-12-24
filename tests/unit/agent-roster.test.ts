import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AgentRegistry, getAgentRoster, type AgentRosterEntry } from '@/lib/ai/agent-registry';
import { AIAgent } from '@/lib/ai/types';
import {
  readAgentRosterLedger,
  type AgentRosterDb,
} from '@/lib/ai/agent-roster-ledger';

const EXPECTED_KEYS = [
  'paris',
  'ellie',
  'lizzy',
  'zora',
  'course-builder',
  'comms',
  'marketing',
  'dev-studio',
  'owned-model',
];

describe('AI Team roster — canonical content', () => {
  it('renders every registered agent and supporting lane with all fields present', () => {
    const roster = getAgentRoster();
    expect(roster.map((entry) => entry.key)).toEqual(EXPECTED_KEYS);
    for (const entry of roster) {
      const fields: (keyof AgentRosterEntry)[] = [
        'key',
        'name',
        'plainName',
        'job',
        'takesIn',
        'putsOut',
        'proof',
      ];
      for (const field of fields) {
        expect(typeof entry[field], `${entry.key}.${field}`).toBe('string');
        expect((entry[field] as string).trim().length, `${entry.key}.${field}`).toBeGreaterThan(0);
      }
    }
  });

  it('reflects a registry edit with no second edit (single source of truth)', () => {
    const registry = new AgentRegistry();
    const paris = registry.getAgent(AIAgent.PARIS);
    expect(paris).not.toBeNull();
    registry.register({
      ...paris!,
      metadata: {
        ...paris!.metadata,
        roster: {
          ...(paris!.metadata!.roster as AgentRosterEntry),
          job: 'A CHANGED JOB LINE FOR THE SINGLE-SOURCE TEST',
        },
      },
    });
    const roster = registry.getRoster();
    expect(roster.find((entry) => entry.key === 'paris')?.job).toBe(
      'A CHANGED JOB LINE FOR THE SINGLE-SOURCE TEST',
    );
    // The module-level roster (default registry) is untouched by the instance edit.
    expect(getAgentRoster().find((entry) => entry.key === 'paris')?.job).not.toBe(
      'A CHANGED JOB LINE FOR THE SINGLE-SOURCE TEST',
    );
  });
});

// Fixture Supabase-shaped client: counts keyed by table + sorted filters.
function fixtureDb(counts: Record<string, number>, failOn?: string): AgentRosterDb {
  return {
    from(table: string) {
      const filters: [string, string][] = [];
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: string) => {
          filters.push([column, value]);
          return builder;
        },
        then: (resolve: (value: unknown) => unknown) => {
          if (failOn === table) {
            return resolve({ data: null, count: null, error: new Error('read failed') });
          }
          const key =
            table + '|' + filters.map(([c, v]) => `${c}=${v}`).sort().join('&');
          return resolve({ data: null, count: counts[key] ?? 0, error: null });
        },
      };
      return builder;
    },
  };
}

describe('AI Team roster — live ledger state', () => {
  it('returns counts read from each agent\u2019s own record, nothing invented', async () => {
    const db = fixtureDb({
      'paris_code_repairs|status=verified': 7,
      'paris_code_repairs|': 12,
      'paris_execution_runs|': 3,
      'ai_tasks|agent_type=ELLIE&status=completed': 5,
      'ai_tasks|agent_type=ELLIE': 9,
      'ai_tasks|agent_type=LIZZY&status=completed': 324,
      'ai_tasks|agent_type=LIZZY': 337,
      'ai_tasks|agent_type=ZORA&status=completed': 1,
      'ai_tasks|agent_type=ZORA': 2,
      'compliance_events|': 4,
      'ultimate_build_jobs|status=completed': 23,
      'ultimate_build_jobs|': 30,
      'studio_runs|': 362,
      'paris_runtime_events|provider=elevate': 556,
    });
    const state = await readAgentRosterLedger(db);
    expect(state.paris).toEqual([
      { label: 'Repairs finished & verified', count: 7 },
      { label: 'Repairs on record', count: 12 },
      { label: 'Execution runs recorded', count: 3 },
    ]);
    expect(state.lizzy).toEqual([
      { label: 'Jobs finished', count: 324 },
      { label: 'Jobs on record', count: 337 },
    ]);
    expect(state.zora[0]).toEqual({
      label: 'Verdicts written to the compliance ledger',
      count: 4,
    });
    expect(state.ellie).toContainEqual({ label: 'Course builds finished', count: 23 });
    expect(state['owned-model']).toEqual([{ label: 'Calls answered on record', count: 556 }]);
    expect(state.comms).toEqual([]);
    expect(state.marketing).toEqual([]);
  });

  it('fails loud on a ledger read error instead of returning a guessed number', async () => {
    const db = fixtureDb({}, 'compliance_events');
    await expect(readAgentRosterLedger(db)).rejects.toThrow('AGENT_ROSTER_LEDGER_READ_FAILED');
  });
});

describe('AI Team roster — surface wiring', () => {
  it('the Dev Studio surface renders the registry roster and holds no copy of its own', () => {
    const panel = readFileSync(
      path.join(process.cwd(), 'components/studio/AgentRosterPanel.tsx'),
      'utf8',
    );
    expect(panel).toContain('getAgentRoster');
    expect(panel).toContain('readAgentRosterLedger');
    expect(panel).not.toContain('Fixes what is broken');
    expect(panel).not.toContain('Zero-Override Regulatory Advisor');
    const page = readFileSync(
      path.join(process.cwd(), 'apps/admin/app/studio/agents/page.tsx'),
      'utf8',
    );
    expect(page).toContain('AgentRosterPanel');
  });
});
