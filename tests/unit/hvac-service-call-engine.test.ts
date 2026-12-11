// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Equipment, Reading } from '@/lib/lms/hvac-service-call';
import {
  advanceCall,
  callSchema,
  callView,
  parseCall,
  type CallCommand,
  type CallHistory,
} from '@/lib/lms/hvac-service-call-engine';

type Action = CallCommand['action'];
type Inspection = [point: string, tool: Reading['tool'], signal: RegExp];
const start = { kind: 'start' } as const;
const inspect = (point: string, tool: Reading['tool']): Action => ({
  kind: 'inspect',
  point,
  tool,
});
const diagnose = (choice: number, safety: 'hold' | 'override' | 'guess' = 'hold'): Action => ({
  kind: 'diagnose',
  choice,
  safety,
});

// Fixed server seeds pin the call-v1 cases without importing the answer key.
function change(state: CallHistory, action: Action, id = 7) {
  const command = callSchema.parse({ system: state.system, revision: state.revision, action });
  return advanceCall(state, command, `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`);
}

function step(state: CallHistory, action: Action, id?: number): CallHistory {
  const next = change(state, action, id);
  if (!next) throw new Error(`Unexpected denial at revision ${state.revision}: ${action.kind}`);
  expect(next.revision).toBe(state.revision + 1);
  return next;
}

const airflow: Inspection[] = [
  ['filter', 'eyes', /obstructed/],
  ['blower', 'meter', /reduced/],
];
const blower: Inspection[] = [
  ['filter', 'eyes', /clear/],
  ['blower', 'meter', /stationary/],
];
const outdoor: Inspection[] = [
  ['ports', 'gauges', /455/],
  ['coil', 'eyes', /debris/],
];
const cases: [Equipment, number, number, Inspection[]][] = [
  ['split', 7, 0, airflow],
  ['split', 5, 1, blower],
  ['split', 3, 2, outdoor],
  [
    'split',
    1,
    3,
    [
      ['contactor', 'meter', /0 V recorded output/],
      ['ports', 'gauges', /compressor off/],
    ],
  ],
  ['furnace', 3, 0, airflow],
  ['furnace', 5, 1, blower],
  [
    'furnace',
    1,
    2,
    [
      ['board', 'eyes', /draft proving/],
      ['inducer', 'meter', /no rotation/],
    ],
  ],
  [
    'furnace',
    9,
    3,
    [
      ['board', 'eyes', /flame loss/],
      ['sensor', 'meter', /signal lost/],
    ],
  ],
  ['heatPump', 3, 0, airflow],
  ['heatPump', 4, 1, blower],
  ['heatPump', 1, 2, outdoor],
  [
    'heatPump',
    2,
    3,
    [
      ['valve', 'meter', /^0 V/],
      ['ports', 'gauges', /heating mode/],
    ],
  ],
];

function split(...actions: Action[]) {
  return actions.reduce((state, action) => step(state, action), step(parseCall('split'), start));
}
const filter = inspect('filter', 'eyes');
const motor = inspect('blower', 'meter');

describe('HVAC service call scoring', () => {
  it.each(cases)(
    '%s seed %i supports diagnosis %i with both readings',
    (system, id, choice, checks) => {
      let state = step(parseCall(system), start, id);
      for (const [point, tool, signal] of checks) {
        state = step(state, inspect(point, tool));
        expect(callView(state).readings.at(-1)).toEqual({
          point,
          tool,
          value: expect.stringMatching(signal),
        });
      }
      const active = callView(state);
      expect(active.choices).toHaveLength(4);
      expect(active.ticket).toBeTruthy();
      expect(active.attempts).toBe(0);
      expect(active.result).toBeUndefined();
      expect(active.best).toBeUndefined();
      expect(JSON.stringify(active)).not.toMatch(
        /"(seed|needed|observations|reason|correct|calls)":/,
      );
      const restored = parseCall(system, JSON.parse(JSON.stringify(state)));
      const completed = step(restored, diagnose(choice));
      expect(callView(completed)).toMatchObject({
        attempts: 1,
        best: 100,
        revision: 4,
        result: {
          score: 100,
          passed: true,
          safety: 20,
          diagnosis: 45,
          evidence: 20,
          efficiency: 15,
          selection: active.choices[choice],
          feedback: expect.stringContaining(active.choices[choice]!),
        },
      });
      expect(callView(restored)).toEqual(active);
    },
  );

  it.each(['override', 'guess'] as const)('blocks passing and zeros the score for %s', (safety) => {
    const result = callView(split(filter, motor, diagnose(0, safety))).result;
    expect(result).toMatchObject({
      safety: 0,
      score: 0,
      passed: false,
      feedback: expect.stringMatching(/Safety stop/),
    });
  });

  it('denies diagnosis credit for a wrong selection despite full evidence', () => {
    expect(callView(split(filter, motor, diagnose(1))).result).toMatchObject({
      safety: 20,
      diagnosis: 0,
      evidence: 20,
      efficiency: 15,
      score: 55,
      passed: false,
    });
  });

  it.each([filter, inspect('blower', 'eyes'), inspect('coil', 'eyes')])(
    'gives no evidence or efficiency credit for a duplicate, unsuitable or irrelevant reading (%o)',
    (second) => {
      expect(callView(split(filter, second, diagnose(0))).result).toMatchObject({
        diagnosis: 45,
        evidence: 0,
        efficiency: 0,
        score: 65,
        passed: false,
      });
    },
  );

  it.each([
    [1, 12, 97],
    [4, 3, 88],
    [5, 0, 85],
    [18, 0, 85],
  ])(
    'charges three efficiency points for each extra reading, down to zero (%i extras)',
    (extras, efficiency, score) => {
      const state = split(...Array(extras).fill(inspect('blower', 'eyes')), filter, motor);
      expect(callView(state).readings[0]?.value).toMatch(/No applicable reading/);
      expect(callView(step(state, diagnose(0))).result).toMatchObject({
        efficiency,
        score,
        passed: true,
      });
    },
  );
});

describe('HVAC service call integrity', () => {
  it('rejects stale revisions and cross-system updates without changing history', () => {
    const state = split(filter);
    const before = structuredClone(state);
    expect(advanceCall(state, { system: 'split', revision: 1, action: motor })).toBeNull();
    expect(advanceCall(state, { system: 'heatPump', revision: 2, action: motor })).toBeNull();
    expect(state).toEqual(before);
  });

  it('enforces the open, collect, diagnose, closed sequence and retains the best attempt', () => {
    expect(change(parseCall('split'), filter)).toBeNull();
    expect(change(parseCall('split'), diagnose(0))).toBeNull();
    expect(change(split(), start)).toBeNull();
    expect(change(split(filter), diagnose(0))).toBeNull();
    const done = split(filter, motor, diagnose(0));
    expect(change(done, motor)).toBeNull();
    expect(change(done, diagnose(1))).toBeNull();
    const next = step(done, start, 5);
    expect(callView(next)).toMatchObject({ attempts: 1, best: 100, readings: [] });
    expect(callView(next).result).toBeUndefined();
    const second = step(step(step(next, filter), motor), diagnose(0));
    expect(callView(second)).toMatchObject({
      attempts: 2,
      best: 100,
      result: { score: 55, passed: false },
    });
  });

  it('rejects unknown or misplaced points and furnace gauges', () => {
    expect(change(split(), inspect('valve', 'meter'))).toBeNull();
    expect(change(split(), inspect('__proto__', 'eyes'))).toBeNull();
    expect(change(step(parseCall('heatPump'), start), inspect('contactor', 'meter'))).toBeNull();
    const furnace = step(parseCall('furnace'), start);
    expect(change(furnace, inspect('board', 'gauges'))).toBeNull();
    expect(change(furnace, inspect('ports', 'gauges'))).toBeNull();
  });

  it('caps readings and attempts while still allowing the final call to be graded', () => {
    const full = split(...Array(19).fill(filter), motor);
    expect(change(full, filter)).toBeNull();
    const done = step(full, diagnose(0));
    const history = parseCall('split', {
      ...done,
      calls: Array(200).fill(done.calls[0]),
      revision: 4400,
    });
    expect(callView(history).attempts).toBe(200);
    expect(change(history, start)).toBeNull();
  });

  it('rejects forged commands and invalid action fields at the input boundary', () => {
    const base = { system: 'split', revision: 0, action: start };
    for (const invalid of [
      { seed: '00000000-0000-4000-8000-000000000007' },
      { result: { score: 100 } },
      { action: { ...start, fault: 0 } },
      { action: { ...filter, value: 'clear' } },
      { action: { ...diagnose(0), passed: true } },
      { action: diagnose(-1) },
      { action: diagnose(4) },
      { action: { ...diagnose(0), safety: 'skip' } },
      { action: { ...motor, tool: 'unknown' } },
      { system: 'unknown' },
      { revision: -1 },
      { revision: 0.5 },
      { revision: 5001 },
    ])
      expect(callSchema.safeParse({ ...base, ...invalid }).success).toBe(false);
  });

  it('rejects unsupported stored versions, invalid seeds and another system’s history', () => {
    const active = split();
    expect(() => parseCall('split', { ...active, contentVersion: 'call-v0' })).toThrow();
    expect(() =>
      parseCall('split', { ...active, calls: [{ seed: 'invalid', readings: [] }] }),
    ).toThrow();
    expect(() => parseCall('furnace', active)).toThrow(/system mismatch/);
  });
});
