import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ScenarioSimulator from '@/components/lms/ScenarioSimulator';
import type { LabStation } from '@/components/lms/ImmersiveLabScene';
import { SCENARIO_SIMULATIONS } from '@/lib/lms/simulations';
import { scoreScenarioAttempt } from '@/lib/lms/scenario-simulation';
import {
  environmentTitles, scenarioEnvironment, scenarioStationModel,
  projectEnvironment, projectStationModel,
} from '@/lib/lms/immersive-lab.mjs';

// The synthetic scene calls the same handlers as the mesh controls. This
// verifies the real task/form transport, not device WebGL or live API access.
const probe = vi.hoisted(() => ({ fail: false, stations: [] as LabStation[], action: null as ((id: string, actionId: string) => void) | null }));
vi.mock('@/components/lms/ImmersiveLabScene', () => ({
  default: ({ stations, active, onSelect, onAction }: {
    stations: LabStation[]; active: string | null;
    onSelect: (id: string, evidenceId?: string) => void;
    onAction: (id: string, actionId: string) => void;
  }) => {
    probe.stations = stations;
    probe.action = onAction;
    if (probe.fail) throw new Error('Synthetic GPU failure');
    return <div aria-label="Synthetic domain scene">
      {stations.map(station => <div key={station.id}>
        <button onClick={() => onSelect(station.id)}>Station {station.id}</button>
        {active === station.id && station.actions?.map(action => <button key={action.id}
          onClick={() => onAction(station.id, action.id)}>Choose {station.id} {action.id}</button>)}
        {station.evidence?.map(item => <button key={item.id}
          onClick={() => onSelect(station.id, item.id)}>Evidence {item.id}</button>)}
      </div>)}
    </div>;
  },
}));

const domains = [
  ['cosmetology-salon-client-lab', 'salon', 'salon-tools'],
  ['barbering-client-lab', 'barbershop', 'barber-tools'],
  ['esthetician-treatment-room-lab', 'treatment', 'treatment-bed'],
  ['nail-station-lab', 'nail', 'nail-tools'],
  ['financial-household-money-lab', 'household', 'budget'],
  ['hipaa-privacy-scenario-lab', 'clinic', 'clinic-records'],
  ['osha-hazard-inspection-lab', 'workshop', 'hazard-storage'],
  ['welding-weld-booth-lab', 'welding', 'welding-booth'],
  ['ai-engineering-workflow-lab', 'engineering', 'ai-terminal'],
  ['barber-chemical-texture-lab', 'barbershop', 'barber-tools'],
  ['cosmetology-color-formulation-lab', 'salon', 'color-bench'],
  ['esthetician-peel-protocol-lab', 'treatment', 'archive'],
  ['nail-gel-system-lab', 'nail', 'nail-desk'],
  ['emt-patient-assessment-lab', 'clinic', 'clinic-records'],
  ['cna-resident-care-lab', 'clinic', 'service'],
  ['cdl-pre-trip-inspection-lab', 'workshop', 'guarded-machine'],
  ['culinary-food-safety-lab', 'workshop', 'hazard-storage'],
  ['tax-preparation-practice-lab', 'accounting', 'clinic-records'],
  ['dental-assistant-operatory-lab', 'clinic', 'treatment-tools'],
  ['pharmacy-technician-fill-lab', 'clinic', 'service'],
  ['medical-assistant-clinic-lab', 'clinic', 'service'],
  ['phlebotomy-draw-lab', 'clinic', 'clinic-records'],
  ['dsp-support-lab', 'clinic', 'clinic-records'],
  ['chw-field-lab', 'clinic', 'clinic-records'],
  ['first-aid-response-lab', 'clinic', 'safety-board'],
  ['electrical-service-lab', 'workshop', 'guarded-machine'],
  ['plumbing-service-lab', 'workshop', 'guarded-machine'],
  ['diesel-diagnostics-lab', 'workshop', 'safety-board'],
  ['building-maintenance-rounds-lab', 'workshop', 'hazard-storage'],
  ['solar-install-lab', 'workshop', 'planning'],
  ['intro-trades-lab', 'workshop', 'hazard-storage'],
  ['admin-assistant-office-lab', 'business', 'receiving'],
  ['customer-service-desk-lab', 'business', 'service'],
  ['insurance-needs-lab', 'business', 'archive'],
  ['real-estate-transaction-lab', 'business', 'archive'],
  ['tax-practice-office-lab', 'accounting', 'archive'],
  ['it-support-ticket-lab', 'engineering', 'secure-terminal'],
  ['cybersecurity-soc-lab', 'engineering', 'secure-terminal'],
  ['data-analytics-lab', 'engineering', 'verification-board'],
  ['web-dev-ship-lab', 'engineering', 'ai-terminal'],
  ['career-readiness-lab', 'business', 'archive'],
  ['life-coach-session-lab', 'business', 'planning'],
  ['nrf-retail-lab', 'retail', 'display'],
  ['reentry-navigation-lab', 'business', 'planning'],
  ['phlebotomy-cpt-practicum-lab', 'clinic', 'clinic-records'],
  ['ekg-12lead-recording-lab', 'clinic', 'treatment-bed'],
  ['billing-claims-workstation-lab', 'accounting', 'invoice'],
  ['pct-care-round-lab', 'clinic', 'verification-board'],
  ['peer-recovery-session-lab', 'clinic', 'planning'],
  ['peer-recovery-jri-support-lab', 'clinic', 'planning'],
  ['automotive-diagnostic-bay-lab', 'workshop', 'safety-board'],
  ['manufacturing-production-lab', 'workshop', 'safety-board'],
  ['forklift-yard-lab', 'workshop', 'guarded-machine'],
] as const;

afterEach(() => {
  cleanup(); probe.fail = false; probe.stations = []; probe.action = null;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

function mount(simId: string) {
  const config = SCENARIO_SIMULATIONS[simId];
  render(<ScenarioSimulator interaction={{
    id: 'synthetic-simulation', type: 'simulation', title: config.title,
    position: 'end', completed: false, attempts: 0, data: config,
  }} courseId="synthetic-course" lessonId="synthetic-lesson"/>);
  return config;
}

describe('authored scenarios gain the correct 3D task workspaces', () => {
  it('covers the current authored registry without treating unknown names as working labs', () => {
    expect(Object.keys(SCENARIO_SIMULATIONS).sort()).toEqual([...domains.map(([id])=>id), 'bookkeeping-month-end-lab','business-operations-lab'].sort());
    expect(scenarioStationModel('mix-ratio')).toBe('color-bench');
    for (const config of Object.values(SCENARIO_SIMULATIONS)) {
      const environment = scenarioEnvironment(config.simId);
      expect(environment, config.simId).not.toBeNull();
      expect(environmentTitles[environment!]).toBeTruthy();
    }
    expect(scenarioEnvironment('new-course-no-authored-simulation')).toBeNull();
    expect(scenarioEnvironment('toString')).toBeNull();
    // Existing business/accounting behavior is preserved.
    expect(scenarioEnvironment('bookkeeping-month-end-lab')).toBe('accounting');
    expect(scenarioEnvironment('business-operations-lab')).toBe('business');
    expect(scenarioStationModel('equipment-entry')).toBe('receiving');
    expect(scenarioStationModel('bank-rec')).toBe('bank');
    expect(projectEnvironment('inventory')).toBe('retail');
    expect(projectStationModel('break-even', 'case')).toBe('staff');
  });

  it.each(domains)('%s links 3D decisions/evidence to the unchanged scorer and save payload', async (simId, environment, firstModel) => {
    const config = SCENARIO_SIMULATIONS[simId];
    const save = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      return Response.json({ attempt: { ...scoreScenarioAttempt(config, body.responses, 80), attempts: 1 } });
    });
    vi.stubGlobal('fetch', save);
    mount(simId);
    expect(screen.getByRole('region', { name: environmentTitles[environment] })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Explore in 3D' }));
    await screen.findByLabelText('Synthetic domain scene');
    expect(probe.stations).toHaveLength(config.steps.length);
    expect(probe.stations[0].model).toBe(firstModel);
    // A scene choice must change the same authored form response used by scoring.
    const decision = config.steps.find(step => step.kind === 'decide')!;
    fireEvent.click(screen.getByRole('button', { name: `Station ${decision.id}` }));
    fireEvent.click(await screen.findByRole('button', { name: `Choose ${decision.id} ${decision.correct}` }));
    expect(screen.getByRole('button', { name: decision.options[decision.correct] })).toHaveAttribute('aria-pressed', 'true');
    const inspection = config.steps.find(step => step.kind === 'inspect');
    if (inspection?.kind === 'inspect') {
      fireEvent.click(screen.getByRole('button', { name: `Evidence ${inspection.items[0].id}` }));
      const observation = screen.getByText(inspection.items[0].observation).parentElement!;
      await waitFor(() => expect(observation).toHaveFocus());
    }
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Close 3D workspace' }));
    const groups = screen.getAllByRole('group');
    const expected: number[] = [];
    config.steps.forEach((step, index) => {
      const group = within(groups[index]);
      if (step.kind === 'decide') {
        fireEvent.click(group.getByRole('button', { name: step.options[step.correct] }));
        expected.push(step.correct);
      } else if (step.kind === 'calculate') {
        fireEvent.change(group.getByRole('spinbutton'), { target: { value: String(step.answer) } });
        expected.push(Math.round(step.answer * (step.responseScale ?? 1)));
      } else {
        step.items.forEach(item => {
          const row = group.getByText(item.observation).parentElement!;
          fireEvent.click(within(row).getByRole('button', { name: item.defect ? 'Defect — act on it' : 'Serviceable' }));
          expected.push(Number(item.defect));
        });
      }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Score my attempt' }));
    await screen.findByText('Passed at 100%');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0]).toBe('/api/learner/interactions');
    expect(JSON.parse(save.mock.calls[0][1].body as string)).toEqual({
      courseId: 'synthetic-course', lessonId: 'synthetic-lesson',
      interactionId: 'synthetic-simulation', interactionType: 'simulation', responses: expected,
    });
  });

  it('freezes a pending attempt against duplicate submits, mesh callbacks and form changes', async () => {
    const config = SCENARIO_SIMULATIONS['hipaa-privacy-scenario-lab'];
    let resolveSave!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { resolveSave = resolve; });
    const save = vi.fn().mockReturnValue(pending);
    vi.stubGlobal('fetch', save);
    mount(config.simId);
    const groups = screen.getAllByRole('group');
    const expected: number[] = [];
    config.steps.forEach((step, index) => {
      const group = within(groups[index]);
      if (step.kind === 'decide') {
        fireEvent.click(group.getByRole('button', { name: step.options[step.correct] }));
        expected.push(step.correct);
      } else if (step.kind === 'calculate') {
        fireEvent.change(group.getByRole('spinbutton'), { target: { value: String(step.answer) } });
        expected.push(Math.round(step.answer * (step.responseScale ?? 1)));
      } else {
        step.items.forEach(item => {
          const row = group.getByText(item.observation).parentElement!;
          fireEvent.click(within(row).getByRole('button', { name: item.defect ? 'Defect — act on it' : 'Serviceable' }));
          expected.push(Number(item.defect));
        });
      }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Explore in 3D' }));
    await screen.findByLabelText('Synthetic domain scene');
    const first = config.steps[0];
    if (first.kind !== 'decide') throw new Error('Fixture changed');
    const originalChoice = screen.getByRole('button', { name: first.options[first.correct] });
    const wrong = (first.correct + 1) % first.options.length;
    const submit = screen.getByRole('button', { name: 'Score my attempt' });
    // Keep both native invocations in one React batch, before the pending UI
    // can be relied upon to disable a second event.
    act(() => { submit.click(); submit.click(); });
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Scoring…' })).toBeDisabled();
    expect(originalChoice).toBeDisabled();
    act(() => { probe.action?.(first.id, String(wrong)); });
    fireEvent.click(screen.getByRole('button', { name: first.options[wrong] }));
    expect(originalChoice).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: first.options[wrong] })).toHaveAttribute('aria-pressed', 'false');
    expect(JSON.parse(save.mock.calls[0][1].body as string).responses).toEqual(expected);
    await act(async () => { resolveSave(Response.json({ attempt: { ...scoreScenarioAttempt(config, expected, 80), attempts: 1 } })); });
    await screen.findByText('Passed at 100%');
    expect(originalChoice).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Run the lab again' }));
    expect(screen.getByRole('button', { name: first.options[first.correct] })).toHaveAttribute('aria-pressed', 'false');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps the new clinical form usable when the 3D renderer fails', async () => {
    probe.fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = mount('hipaa-privacy-scenario-lab');
    fireEvent.click(screen.getByRole('button', { name: 'Explore in 3D' }));
    await screen.findByText(/3D is unavailable on this device/);
    fireEvent.click(screen.getByRole('button', { name: 'Close 3D workspace' }));
    expect(screen.getAllByRole('group')).toHaveLength(config.steps.length);
    const first = config.steps[0];
    if (first.kind !== 'decide') throw new Error('Fixture changed');
    fireEvent.click(screen.getByRole('button', { name: first.options[first.correct] }));
    expect(screen.getByRole('button', { name: first.options[first.correct] })).toHaveAttribute('aria-pressed', 'true');
  });
});
