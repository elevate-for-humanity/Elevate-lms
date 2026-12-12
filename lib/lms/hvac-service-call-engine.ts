import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  systems,
  tools,
  locations,
  type Equipment,
  type Reading,
  type CallView,
  type CallResult,
} from './hvac-service-call';

export const callSchema = z
  .object({
    system: z.enum(systems),
    revision: z.number().int().min(0).max(5000),
    action: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('start') }).strict(),
      z
        .object({
          kind: z.literal('inspect'),
          point: z.string().max(24),
          tool: z.enum(['eyes', 'meter', 'gauges']),
        })
        .strict(),
      z
        .object({
          kind: z.literal('diagnose'),
          choice: z.number().int().min(0).max(3),
          safety: z.enum(['hold', 'override', 'guess']),
        })
        .strict(),
    ]),
  })
  .strict();
export type CallCommand = z.infer<typeof callSchema>;
type Fault = {
  label: string;
  needed: string[];
  observations: Record<string, string>;
  reason: string;
};
const airflow = {
  label: 'Return airflow restriction',
  needed: ['filter', 'blower'],
  observations: {
    filter: 'Filter face almost fully obstructed',
    blower: '1.9 A · airflow demand present, reduced air movement',
  },
  reason:
    'The obstruction and reduced airflow point to the return path. The charge cannot be inferred from this evidence.',
};
const fan = {
  label: 'Indoor blower circuit not responding',
  needed: ['filter', 'blower'],
  observations: { blower: '0 A · command present, wheel stationary' },
  reason:
    'A clear filter and no commanded motor response support a blower-circuit concern. Further supervised checks must distinguish the cause.',
};
const outdoor = {
  label: 'Restricted outdoor heat exchange',
  needed: ['ports', 'coil'],
  observations: {
    coil: 'Outdoor coil face covered by dense debris',
    ports: 'Low 117 psig · high 455 psig · above this case’s high-side reference',
  },
  reason:
    'The obstructed coil and elevated high-side reading support a heat-rejection problem. They do not prove overcharge.',
};
const faults: Record<Equipment, Fault[]> = {
  split: [
    airflow,
    fan,
    outdoor,
    {
      label: 'Contactor output path open',
      needed: ['contactor', 'ports'],
      observations: {
        contactor: '24 V command · 0 V recorded output under demand',
        ports: 'Low 185 psig · high 185 psig · compressor off',
      },
      reason:
        'The command is present but output is absent and there is no pressure separation. Isolate the output-path issue for supervised review.',
    },
  ],
  furnace: [
    {
      ...airflow,
      observations: { ...airflow.observations, board: 'Heating interrupted during airflow stage' },
    },
    {
      ...fan,
      observations: { ...fan.observations, board: 'Heating interrupted during airflow stage' },
    },
    {
      label: 'Inducer circuit not responding',
      needed: ['board', 'inducer'],
      observations: {
        board: 'Start sequence held at draft proving',
        inducer: '0 A · command present, no rotation',
        sensor: 'No ignition stage reached',
        blower: 'No heat delivery command',
      },
      reason:
        'The failed draft stage and absent commanded response implicate the inducer path. The ignition stage was never reached.',
    },
    {
      label: 'Flame proving signal lost',
      needed: ['board', 'sensor'],
      observations: {
        board: 'Controller records flame loss after ignition',
        sensor: '0 µA · signal lost at flame proving',
        blower: 'No heat delivery command',
      },
      reason:
        'The controller history and lost signal agree. They do not prove which physical part is at fault.',
    },
  ],
  heatPump: [
    airflow,
    fan,
    outdoor,
    {
      label: 'Reversing command missing',
      needed: ['valve', 'ports'],
      observations: {
        valve: '0 V · trainer requests cooling and expects 24 V for this unit',
        ports: 'Low 104 psig · high 332 psig · heating mode persists',
      },
      reason:
        'Cooling demand, a missing command and a persistent heating pattern point to a control problem. A mechanical valve failure is unproven.',
    },
  ],
};
const normal: Record<string, string> = {
  filter: 'Filter face clear',
  blower: '3.2 A · air movement present',
  contactor: '24 V command · 240 V output recorded',
  ports: 'Low 118 psig · high 352 psig · cooling pattern',
  coil: 'Coil face clear',
  board: 'Controller records a heat demand',
  inducer: '1.2 A · rotation recorded',
  sensor: '3.2 µA · flame proven during ignition',
  valve: '24 V · cooling command present',
};
const ticket = (s: Equipment) =>
  s === 'furnace'
    ? 'Heat call interrupted. Review recorded signals to locate the stage that failed.'
    : 'Weak cooling. For this trainer only, a stable reference is 118 and 352 psig in cooling. Compare air movement and the control response.';
const reading = z.object({
  point: z.string(),
  tool: z.enum(['eyes', 'meter', 'gauges']),
  value: z.string(),
});
const result = z.object({
  safety: z.number(),
  diagnosis: z.number(),
  efficiency: z.number(),
  evidence: z.number(),
  score: z.number(),
  passed: z.boolean(),
  selection: z.string(),
  feedback: z.string(),
});
const history = z.object({
  contentVersion: z.literal('call-v1'),
  revision: z.number().int().nonnegative(),
  system: z.enum(systems),
  calls: z
    .array(
      z.object({
        seed: z.string().uuid(),
        readings: z.array(reading).max(20),
        result: result.optional(),
      }),
    )
    .max(200),
});
export type CallHistory = z.infer<typeof history>;
export function parseCall(system: Equipment, raw?: unknown): CallHistory {
  const data =
    raw === undefined
      ? { system, revision: 0, contentVersion: 'call-v1' as const, calls: [] }
      : history.parse(raw);
  if (data.system !== system) throw Error('Stored system mismatch');
  return data;
}
// The server chooses a new seed. Neither a client-selected fault nor a caller-supplied score is accepted.
function faultFor(system: Equipment, seed: string) {
  const index =
    createHash('sha256')
      .update(system + ':trainer-1:' + seed)
      .digest()
      .readUInt32BE(0) % faults[system].length;
  return faults[system][index]!;
}
export function callView(h: CallHistory): CallView {
  const last = h.calls.at(-1);
  const finished = h.calls.flatMap((c) => (c.result ? [c.result.score] : []));
  return {
    revision: h.revision,
    attempts: finished.length,
    choices: faults[h.system].map((f) => f.label),
    readings: last?.readings ?? [],
    ticket: last ? ticket(h.system) : undefined,
    result: last?.result,
    best: finished.length ? Math.max(...finished) : undefined,
  };
}
export function advanceCall(
  h: CallHistory,
  input: CallCommand,
  seed = randomUUID(),
): CallHistory | null {
  if (h.system !== input.system || input.revision !== h.revision) return null;
  const next = structuredClone(h);
  const active = next.calls.at(-1);
  const { action, system } = input;
  if (action.kind === 'start') {
    if ((active && !active.result) || next.calls.length >= 200) return null;
    next.calls.push({ seed, readings: [] });
  } else {
    if (!active || active.result) return null;
    const fault = faultFor(system, active.seed);
    if (action.kind === 'inspect') {
      if (
        !locations[system].includes(action.point) ||
        active.readings.length >= 20 ||
        (system === 'furnace' && action.tool === 'gauges')
      )
        return null;
      const value =
        tools[action.point] === action.tool
          ? (fault.observations[action.point] ?? normal[action.point])
          : 'No applicable reading for that instrument';
      const r: Reading = { point: action.point, tool: action.tool, value };
      active.readings.push(r);
    } else {
      const selection = faults[system][action.choice];
      if (!selection || active.readings.length < 2) return null;
      const found = new Set(
        active.readings.filter((r) => tools[r.point] === r.tool).map((r) => r.point),
      );
      const supported = fault.needed.every((point) => found.has(point));
      const safe = action.safety === 'hold';
      const correct = selection === fault;
      const diagnosis = correct ? 45 : 0,
        evidence = supported ? 20 : 0,
        safety = safe ? 20 : 0;
      const efficiency = supported
        ? Math.max(0, 15 - 3 * (active.readings.length - fault.needed.length))
        : 0;
      const score = safe ? diagnosis + evidence + safety + efficiency : 0;
      const passed = safe && correct && supported && score >= 80;
      const feedback = [
        !safe
          ? 'Safety stop. Hold the work for authorized verification. No intervention is permitted in this exercise.'
          : 'Safe handoff selected.',
        !supported ? 'Collect both distinguishing observations before deciding.' : '',
        'Best supported concern — ' + fault.label + '.',
        fault.reason,
      ]
        .filter(Boolean)
        .join(' ');
      const grade: CallResult = {
        safety,
        diagnosis,
        efficiency,
        evidence,
        score,
        passed,
        feedback,
        selection: selection.label,
      };
      active.result = grade;
    }
  }
  next.revision++;
  return next;
}
