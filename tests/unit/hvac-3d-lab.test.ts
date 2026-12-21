import { describe, expect, it } from 'vitest';
import { getHvacSimulationDefinition } from '@/lib/lms/hvac-course-simulations';
import {
  HVAC_3D_LAB_DEFINITIONS,
  HVAC_3D_PILOT_LESSON_ID,
  Hvac3dActionError,
  applyHvac3dAction,
  buildHvac3dLabView,
  getHvac3dLabDefinition,
  initialHvac3dLabState,
  replayHvac3dLab,
  type Hvac3dLabDefinition,
  type Hvac3dLabState,
} from '@/lib/lms/hvac-3d-lab';
import type { HvacSimulationAction } from '@/lib/lms/hvac-simulation-types';

function definition(): Hvac3dLabDefinition {
  const found = getHvac3dLabDefinition(HVAC_3D_PILOT_LESSON_ID);
  if (!found) throw new Error('Missing the 3D pilot lab definition');
  return found;
}

function run(actions: HvacSimulationAction[], def = definition()) {
  return buildHvac3dLabView(def, replayHvac3dLab(def, actions));
}

function identifyActions(def = definition()): HvacSimulationAction[] {
  return def.promptOrder.map((hotspotId) => ({ type: 'hotspot', hotspotId }) as HvacSimulationAction);
}

function gaugeActions(def = definition()): HvacSimulationAction[] {
  return def.hoses.map(
    (hose) =>
      ({ type: 'attach-gauge', hoseId: hose.hoseId, valveId: hose.correctValveId }) as HvacSimulationAction,
  );
}

function capacitorActions(def = definition()): HvacSimulationAction[] {
  return [
    ...def.capacitor.steps.map(
      (step) =>
        ({ type: 'measure', componentId: def.capacitor.componentId, step: step.id }) as HvacSimulationAction,
    ),
    {
      type: 'measure',
      componentId: def.capacitor.componentId,
      step: 'verdict',
      verdict: def.capacitor.correctVerdict,
    } as HvacSimulationAction,
  ];
}

function passingActions(def = definition()): HvacSimulationAction[] {
  return [...identifyActions(def), ...gaugeActions(def), ...capacitorActions(def)];
}

describe('Tier-2 3D condenser lab definition', () => {
  it('is configured for the pilot lesson only, leaving the chapter simulations untouched', () => {
    expect(HVAC_3D_LAB_DEFINITIONS).toHaveLength(1);
    const def = definition();
    expect(def.id).toBe('hvac-3d:condenser-lab:v1');
    expect(def.lessonId).toBe(HVAC_3D_PILOT_LESSON_ID);
    expect(def.promptOrder).toEqual([
      'compressor',
      'fan-motor',
      'capacitor',
      'contactor',
      'condenser-coil',
      'refrigerant-lines',
      'service-valves',
    ]);
    // The pilot lesson has no 2D chapter simulation; the 3D lab is additive.
    expect(getHvacSimulationDefinition(HVAC_3D_PILOT_LESSON_ID)).toBeUndefined();
    expect(getHvac3dLabDefinition('f1d32b7f-7cd4-44c4-9858-6b756ef21b89')).toBeUndefined();
    expect(getHvac3dLabDefinition('unrelated-lesson')).toBeUndefined();
  });

  it('keeps answer keys out of the learner view', () => {
    const view = run([]);
    expect(view.prompt).toEqual({ label: 'Compressor' });
    expect(view.hoses.every((hose) => !('correctValveId' in hose))).toBe(true);
    expect(view.capacitor.measuredMicrofarads).toBeNull();
    expect(view.capacitor.verdictOptions).toBeNull();
    expect(view.readings.every((reading) => reading.value === '—')).toBe(true);
  });
});

describe('component identification on the 3D unit', () => {
  it('advances one component at a time in the taught order', () => {
    const def = definition();
    let state: Hvac3dLabState = initialHvac3dLabState();
    state = applyHvac3dAction(def, state, { type: 'hotspot', hotspotId: 'compressor' });
    const view = buildHvac3dLabView(def, state);
    expect(view.phase).toBe('identify');
    expect(view.identifiedCount).toBe(1);
    expect(view.prompt).toEqual({ label: 'Fan Motor' });
    expect(view.hotspots.find((hotspot) => hotspot.id === 'compressor')?.identified).toBe(true);
  });

  it('counts a wrong pick as a mistake without identifying it', () => {
    const def = definition();
    const state = applyHvac3dAction(def, initialHvac3dLabState(), {
      type: 'hotspot',
      hotspotId: 'capacitor',
    });
    expect(state.mistakes).toBe(1);
    expect(state.identified).toEqual([]);
    expect(state.feedback?.kind).toBe('retry');
    expect(state.feedback?.message).toContain('Capacitor');
    expect(state.feedback?.message).toContain('Compressor');
  });

  it('treats re-selecting an identified component as review, not a mistake', () => {
    const def = definition();
    let state = applyHvac3dAction(def, initialHvac3dLabState(), {
      type: 'hotspot',
      hotspotId: 'compressor',
    });
    state = applyHvac3dAction(def, state, { type: 'hotspot', hotspotId: 'compressor' });
    expect(state.mistakes).toBe(0);
    expect(state.feedback?.kind).toBe('info');
  });

  it('rejects unknown markers and out-of-phase actions', () => {
    const def = definition();
    expect(() =>
      applyHvac3dAction(def, initialHvac3dLabState(), { type: 'hotspot', hotspotId: 'flux' }),
    ).toThrow(Hvac3dActionError);
    expect(() =>
      applyHvac3dAction(def, initialHvac3dLabState(), {
        type: 'attach-gauge',
        hoseId: 'low-side',
        valveId: 'suction-service-valve',
      }),
    ).toThrow(Hvac3dActionError);
    expect(() =>
      applyHvac3dAction(def, initialHvac3dLabState(), { type: 'observe' }),
    ).toThrow(Hvac3dActionError);
  });
});

describe('manifold gauge connection in the scene', () => {
  it('requires the low-side hose on the suction valve and the high-side hose on the liquid valve', () => {
    const def = definition();
    const identified = replayHvac3dLab(def, identifyActions(def));
    const wrong = applyHvac3dAction(def, identified, {
      type: 'attach-gauge',
      hoseId: 'low-side',
      valveId: 'liquid-service-valve',
    });
    expect(wrong.mistakes).toBe(1);
    expect(wrong.gauges).toEqual({});
    const right = applyHvac3dAction(def, wrong, {
      type: 'attach-gauge',
      hoseId: 'low-side',
      valveId: 'suction-service-valve',
    });
    expect(right.gauges).toEqual({ 'low-side': 'suction-service-valve' });
  });

  it('responds with live manifold readings once both hoses are connected', () => {
    const view = run([...identifyActions(), ...gaugeActions()]);
    expect(view.phase).toBe('capacitor');
    const byId = new Map(view.readings.map((reading) => [reading.id, reading.value]));
    expect(byId.get('suction-pressure')).toBe(118);
    expect(byId.get('head-pressure')).toBe(365);
    // Superheat 54 − 40 and subcooling 105 − 95 from the shared system model.
    expect(byId.get('superheat')).toBe(14);
    expect(byId.get('subcooling')).toBe(10);
  });
});

describe('capacitor test at the unit', () => {
  const throughGauges = () => [...identifyActions(), ...gaugeActions()];

  it('flags probing before discharge as a safety mistake', () => {
    const def = definition();
    const state = replayHvac3dLab(def, [
      ...throughGauges(),
      { type: 'measure', componentId: 'capacitor', step: 'probe' },
    ]);
    expect(state.mistakes).toBe(1);
    expect(state.capacitorStepIndex).toBe(0);
    expect(state.feedback?.kind).toBe('safety');
  });

  it('reveals the measured value only after the probes touch the terminals', () => {
    const def = definition();
    const beforeProbe = run([
      ...throughGauges(),
      { type: 'measure', componentId: 'capacitor', step: 'discharge' },
      { type: 'measure', componentId: 'capacitor', step: 'set-meter' },
    ]);
    expect(beforeProbe.capacitor.measuredMicrofarads).toBeNull();
    expect(beforeProbe.capacitor.verdictOptions).toBeNull();
    const afterProbe = run([
      ...throughGauges(),
      { type: 'measure', componentId: 'capacitor', step: 'discharge' },
      { type: 'measure', componentId: 'capacitor', step: 'set-meter' },
      { type: 'measure', componentId: 'capacitor', step: 'probe' },
    ]);
    expect(afterProbe.capacitor.measuredMicrofarads).toBe(29.4);
    expect(afterProbe.capacitor.verdictOptions?.map((option) => option.id)).toEqual([
      'within-tolerance',
      'replace',
    ]);
  });

  it('scores the verdict against the nameplate tolerance', () => {
    const def = definition();
    const measured = [
      ...throughGauges(),
      { type: 'measure', componentId: 'capacitor', step: 'discharge' },
      { type: 'measure', componentId: 'capacitor', step: 'set-meter' },
      { type: 'measure', componentId: 'capacitor', step: 'probe' },
    ] as HvacSimulationAction[];
    const wrongVerdict = applyHvac3dAction(def, replayHvac3dLab(def, measured), {
      type: 'measure',
      componentId: 'capacitor',
      step: 'verdict',
      verdict: 'within-tolerance',
    });
    expect(wrongVerdict.mistakes).toBe(1);
    expect(wrongVerdict.capacitorVerdict).toBeNull();
    expect(wrongVerdict.feedback?.message).toContain('16%');
  });
});

describe('scoring the full lab attempt', () => {
  it('passes a clean run at 100 and records mastery in the view', () => {
    const view = run(passingActions());
    expect(view.finished).toBe(true);
    expect(view.phase).toBe('finished');
    expect(view.score).toBe(100);
    expect(view.passed).toBe(true);
  });

  it('deducts ten points per mistake and fails a run with three mistakes', () => {
    const def = definition();
    const sloppy: HvacSimulationAction[] = [
      { type: 'hotspot', hotspotId: 'capacitor' },
      { type: 'hotspot', hotspotId: 'contactor' },
      ...identifyActions(def),
      { type: 'attach-gauge', hoseId: 'low-side', valveId: 'liquid-service-valve' },
      ...gaugeActions(def),
      ...capacitorActions(def),
    ];
    const view = run(sloppy, def);
    expect(view.finished).toBe(true);
    expect(view.score).toBe(70);
    expect(view.passed).toBe(false);
  });

  it('replays deterministically and refuses actions after the attempt finishes', () => {
    const def = definition();
    const first = replayHvac3dLab(def, passingActions(def));
    const second = replayHvac3dLab(def, passingActions(def));
    expect(second).toEqual(first);
    expect(() =>
      applyHvac3dAction(def, first, { type: 'hotspot', hotspotId: 'compressor' }),
    ).toThrow(Hvac3dActionError);
  });

  it('rejects malformed actions with unexpected fields', () => {
    const def = definition();
    expect(() =>
      applyHvac3dAction(
        def,
        initialHvac3dLabState(),
        { type: 'hotspot', hotspotId: 'compressor', score: 100 } as HvacSimulationAction,
      ),
    ).toThrow(Hvac3dActionError);
  });
});
