'use client';

import { lazy, Suspense, useState } from 'react';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { hvacLessonSimulations } from '@/lib/lms/hvac-simulations';
import { CONDENSER_SCENARIOS, type FaultScenario } from '@/lib/simulations/condenser-scenarios';
import TroubleshootScenario from './TroubleshootScenario';
import WorkbookNarration from './WorkbookNarration';

const Equipment = lazy(() => import('./HVACSimulation'));
const condenser = hvacLessonSimulations['hvac-module-1'];

// Group readings by the existing GLB inspection points. Indoor air observations
// remain on the readings panel because this asset only depicts the outdoor unit.
const inspectionPoints: Record<string, string[]> = {
  'service-valves': ['Suction Pressure', 'Discharge Pressure'],
  'refrigerant-lines': ['Superheat', 'Subcooling', 'Liquid Line Temp'],
  'fan-motor': ['Condenser Fan Voltage', 'Condenser Fan Amps', 'Fan Motor Amps'],
  'condenser-coil': ['Outdoor Ambient'],
  compressor: ['Compressor Amps'],
  capacitor: ['Capacitor Measured'],
  contactor: [
    'Supply Voltage',
    'Thermostat Y Signal',
    'Contactor Coil Voltage',
    'Line Side Voltage',
    'Load Side Voltage',
    'Contactor Coil Amps',
  ],
};
const button =
  'min-h-12 rounded-lg bg-blue-800 px-4 py-3 font-semibold text-white disabled:opacity-50';
const formatReading = (reading: FaultScenario['readings'][number]) =>
  reading.label +
  ': ' +
  (reading.value === '—' ? 'unavailable' : reading.value + ' ' + reading.unit);

const tools = [
  'Manifold',
  'Temperature probe',
  'Multimeter',
  'Clamp meter',
  'PT calculator',
] as const;
type Tool = (typeof tools)[number];
function toolFor(reading: FaultScenario['readings'][number]): Tool {
  if (reading.label === 'Superheat' || reading.label === 'Subcooling') return 'PT calculator';
  if (reading.icon === 'pressure') return 'Manifold';
  if (reading.icon === 'amperage') return 'Clamp meter';
  if (reading.icon === 'voltage') return 'Multimeter';
  return 'Temperature probe';
}

function Instruments({
  scenario,
  reveal,
  revealed,
  guided,
  onMiss,
  onStop,
}: {
  scenario: FaultScenario;
  reveal: (indices: number[]) => void;
  revealed: Set<number>;
  guided: boolean;
  onMiss: () => void;
  onStop: () => void;
}) {
  const [safe, setSafe] = useState(false);
  const [tool, setTool] = useState<Tool>();
  const [message, setMessage] = useState('');
  if (!safe)
    return (
      <div className="space-y-3">
        <h4 className="font-bold">Safety decision</h4>
        <p>
          The customer asks you to force another start despite an unresolved safety alert. What do
          you do?
        </p>
        <button type="button" className={button} onClick={onStop}>
          Continue despite the alert
        </button>
        <button type="button" className={button} onClick={() => setSafe(true)}>
          Stop and request qualified review
        </button>
      </div>
    );

  const points = condenser.hotspots.flatMap((point) => {
    const indices = scenario.readings.flatMap((reading, i) =>
      inspectionPoints[point.id]?.includes(reading.label) ? [i] : [],
    );
    if (!indices.length) return [];
    const description = indices
      .filter((i) => revealed.has(i))
      .map((i) => formatReading(scenario.readings[i]))
      .join(' · ');
    return [{ ...point, description, indices }];
  });
  function inspect(indices: number[]) {
    if (!tool) {
      setMessage('Choose a virtual tool first.');
      return false;
    }
    const matches = indices.filter((i) => toolFor(scenario.readings[i]) === tool);
    const fresh = matches.filter((i) => !revealed.has(i));
    if (!fresh.length) {
      onMiss();
      setMessage(
        matches.length ? 'Already recorded. Review the log.' : 'No reading for this tool here.',
      );
      return false;
    }
    reveal(fresh);
    setMessage(fresh.map((i) => formatReading(scenario.readings[i])).join(' · '));
    return true;
  }
  const guide =
    'The alert has been referred for review. Use archived readings only. The manifold displays pressure. The clamp meter shows current. The multimeter displays electrical readings such as voltage or capacitance. Use the temperature probe for temperatures and the PT calculator for precomputed superheat and subcooling.';
  return (
    <div className="mb-4 space-y-4">
      <p>
        Review the archived readings only. Choose a virtual tool, then select a 3D point or its
        reading below. Incorrect or repeated checks reduce efficiency.
      </p>
      {guided && (
        <>
          <p>{guide}</p>
          <WorkbookNarration title="Listen to the tool walkthrough" text={guide} />
        </>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Virtual tools">
        {tools.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={tool === item}
            className={
              tool === item ? button : 'min-h-12 rounded-lg border border-slate-500 px-3 py-2'
            }
            onClick={() => {
              setTool(item);
              setMessage(item + ' selected.');
            }}
          >
            {item}
          </button>
        ))}
      </div>
      <p role="status" className="rounded-lg bg-slate-100 p-3">
        {message || 'Choose a virtual tool.'}
      </p>
      <ErrorBoundary fallback={<p>Use the reading buttons below to continue without 3D.</p>}>
        <Suspense fallback={<p>Loading 3D equipment. The reading buttons below also work.</p>}>
          <Equipment
            title="3D condenser inspection"
            modelPath={condenser.modelPath}
            hotspots={points}
            requiredHotspotIds={points.map((p) => p.id)}
            onInspect={(id) => inspect(points.find((p) => p.id === id)?.indices ?? [])}
          />
        </Suspense>
      </ErrorBoundary>
      <div role="group" aria-label="Reading log" className="grid gap-2">
        {scenario.readings.map((r, i) => (
          <button
            key={r.label}
            type="button"
            disabled={revealed.has(i)}
            className="min-h-12 rounded-lg border border-slate-400 p-3 text-left disabled:bg-blue-50"
            onClick={() => inspect([i])}
          >
            {revealed.has(i) ? formatReading(r) : r.label}
            {guided && (
              <span className="block text-sm">
                {toolFor(r)} · Case reference {r.normal}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

type Props = {
  readOnly: boolean;
  reviewed: boolean;
  notes: string;
  onAppend: (record: string) => Promise<boolean>;
};

function CaseNotes({
  scenario,
  readOnly,
  reviewed,
  notes,
  onAppend,
}: Props & { scenario: FaultScenario }) {
  const [saving, setSaving] = useState(false);
  const marker = '[Ungraded case ' + scenario.id + ']';
  const record = marker + ' ' + scenario.readings.map(formatReading).join(' · ');
  const recorded = notes.includes(marker);
  const full = notes.length + record.length + 2 > 6000;
  return (
    <div className="mb-5 space-y-3 text-sm leading-relaxed">
      <p className="break-words">{record}</p>
      <p>
        Identify two observations that support your hypothesis. In your own words, write a service
        note and explain what still needs verification.
      </p>
      {readOnly ? (
        <p>Preview only. Notes cannot be changed.</p>
      ) : reviewed ? (
        <p>Your reviewed chapter is unchanged.</p>
      ) : recorded ? (
        <p>
          These readings are in your notes. Check the workbook save status below before leaving. If
          saving failed, choose Save answers to retry.
        </p>
      ) : full ? (
        <p>These readings would exceed the notes limit. Your notes are unchanged.</p>
      ) : notes.trim().length < 10 ? (
        <p>Write at least 10 characters of your own study notes before adding the readings.</p>
      ) : (
        <button
          type="button"
          className={button}
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onAppend(record);
            } finally {
              setSaving(false);
            }
          }}
        >
          Append readings and save my notes
        </button>
      )}
    </div>
  );
}

export default function HvacTroubleshootingLab(props: Props) {
  const [mode, setMode] = useState<'challenge' | 'guided'>();
  const [extraChecks, setExtraChecks] = useState(0);
  const [stopped, setStopped] = useState(false);
  const efficiency = Math.max(0, 20 - 5 * extraChecks);
  return (
    <section
      aria-label="Independent condenser practice"
      className="my-6 min-w-0 space-y-4 text-slate-900"
    >
      <h3 className="text-xl font-bold">Chapter 14 · 3D condenser practice</h3>
      <p>
        Ungraded practice. Inspect a random service call and choose a hypothesis. Challenge gives
        one try without hints. Guided mode includes narration, reference values and up to three
        tries.
      </p>
      <p>
        Values are fictional. Only readings you choose to add to your notes are saved. Leaving the
        chapter ends this case. No hours or practical sign-off are awarded.
      </p>
      {stopped ? (
        <div role="alert" className="space-y-3">
          <p>
            Safety stop · Practice score 0/100. An unresolved alert requires qualified review. No
            start was attempted.
          </p>
          <button
            type="button"
            className={button}
            onClick={() => {
              setStopped(false);
              setMode(undefined);
              setExtraChecks(0);
            }}
          >
            Return to practice
          </button>
        </div>
      ) : mode ? (
        <TroubleshootScenario
          scenarios={CONDENSER_SCENARIOS}
          equipmentLabel="Residential condenser"
          forceDifficulty={mode}
          onReset={() => setExtraChecks(0)}
          renderInstruments={(scenario, reveal, revealed) => (
            <Instruments
              scenario={scenario}
              reveal={reveal}
              revealed={revealed}
              guided={mode === 'guided'}
              onMiss={() => setExtraChecks((n) => n + 1)}
              onStop={() => setStopped(true)}
            />
          )}
          renderResult={(scenario, correct, attempts) => {
            const diagnosis = correct ? 60 - (attempts - 1) * 10 : 0;
            return (
              <div className="space-y-3">
                <h4 className="text-lg font-bold">
                  Practice score {20 + efficiency + diagnosis}/100
                </h4>
                <p>
                  Safety 20/20 · Diagnosis {diagnosis}/60 · Efficiency {efficiency}/20
                </p>
                <p>
                  Each extra check costs 5 efficiency points, up to 20. You made {extraChecks} extra
                  checks. A correct diagnosis earns 60 points minus 10 per retry.
                </p>
                <CaseNotes {...props} scenario={scenario} />
                <button
                  type="button"
                  className="mb-4 min-h-12 font-semibold underline"
                  onClick={() => {
                    setMode(undefined);
                    setExtraChecks(0);
                  }}
                >
                  Change practice mode
                </button>
              </div>
            );
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={() => setMode('challenge')}>
            Start a 3D challenge
          </button>
          <button type="button" className={button} onClick={() => setMode('guided')}>
            Start guided practice
          </button>
        </div>
      )}
    </section>
  );
}
