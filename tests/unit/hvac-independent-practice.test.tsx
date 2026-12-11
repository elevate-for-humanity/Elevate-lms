import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SectionEditor } from '@/components/lms/DigitalWorkbook';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG } from '@/lib/lms/hvac-workbook-contract';
import { emptyWorkbookAnswers } from '@/lib/lms/workbook-validation';
import { CONDENSER_SCENARIOS } from '@/lib/simulations/condenser-scenarios';
import type { ComponentProps } from 'react';
import type HVACSimulation from '@/components/lms/HVACSimulation';

vi.mock('@/components/lms/HVACSimulation', () => ({
  default: ({ hotspots, onInspect, modelPath }: ComponentProps<typeof HVACSimulation>) => (
    <div aria-label={modelPath}>
      {hotspots.map((item) => (
        <button type="button" key={item.id} onClick={() => onInspect(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('@/components/lms/WorkbookNarration', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const notes = 'Check the evidence before making a service recommendation.';
const answers = { ...emptyWorkbookAnswers(), notes, practice1: 'Original decision tree' };

function mount({ number = 14, readOnly = false, reviewed = false, text = notes } = {}) {
  return render(
    <SectionEditor
      section={{
        id: 'chapter-14',
        workbook_id: 'hvac',
        section_number: number,
        unit: 'Cooling',
        title: 'Troubleshooting',
        pdf_page: 25,
        prompts: ['Draw a decision tree', 'Write a service note', 'Role-play a customer call'],
        course_id: HVAC_COURSE_ID,
        lesson_id: 'lesson-14',
      }}
      workbookSlug={HVAC_WORKBOOK_SLUG}
      accountId="learner"
      hidden={false}
      readOnly={readOnly}
      sectionPicker={null}
      showTimeclock={false}
      initial={{
        section_id: 'chapter-14',
        answers: { ...answers, notes: text },
        reviewed,
        version: 7,
        updated_at: 'now',
      }}
    />,
  );
}

async function finishCase(wrong = true) {
  fireEvent.click(await screen.findByRole('button', { name: /Start a 3D/ }));
  const lab = within(screen.getByRole('region', { name: 'Independent condenser practice' }));
  const scenario = CONDENSER_SCENARIOS.find((item) => lab.queryByText('“' + item.complaint + '”'));
  expect(scenario).toBeDefined();
  fireEvent.click(lab.getByRole('button', { name: /Inspect Equipment/ }));
  fireEvent.click(lab.getByRole('button', { name: /Take Measurements/ }));
  fireEvent.click(lab.getByRole('button', { name: /Stop and request/ }));
  const model = await lab.findByLabelText('/models/hvac-condenser.glb');
  expect(lab.queryByText(scenario.correctFault)).toBeNull();
  expect(lab.queryByRole('button', { name: /Make Diagnosis/ })).toBeNull();
  const tool = within(lab.getByRole('group', { name: 'Virtual tools' }));
  const log = within(lab.getByRole('group', { name: 'Reading log' }));
  const point = within(model).getAllByRole('button')[0];
  const name = point.textContent;
  const initial =
    name === 'Compressor'
      ? 'Clamp meter'
      : name === 'Fan Motor' && scenario.id === 'cond-001'
        ? 'Multimeter'
        : name === 'Capacitor' || name === 'Contactor'
          ? 'Multimeter'
          : name === 'Condenser Coil'
            ? 'Temperature probe'
            : name === 'Refrigerant Lines'
              ? 'PT calculator'
              : 'Manifold';
  fireEvent.click(tool.getByRole('button', { name: initial }));
  fireEvent.click(point);
  expect(log.getAllByRole('button').some((b) => b.hasAttribute('disabled'))).toBe(true);
  if (wrong) fireEvent.click(point);
  for (const r of scenario.readings) {
    const field = log.queryByText(r.label);
    if (!field) continue;
    const instrument = ['Superheat', 'Subcooling'].includes(r.label)
      ? 'PT calculator'
      : r.icon === 'amperage'
        ? 'Clamp meter'
        : r.icon === 'voltage'
          ? 'Multimeter'
          : r.icon === 'pressure'
            ? 'Manifold'
            : 'Temperature probe';
    fireEvent.click(tool.getByRole('button', { name: instrument }));
    fireEvent.click(field);
  }
  fireEvent.click(lab.getByRole('button', { name: /Make Diagnosis/ }));
  expect(lab.queryByText(/Hint:|Case reference:/)).toBeNull();
  fireEvent.click(lab.getByText(wrong ? scenario.distractors[0] : scenario.correctFault));
  fireEvent.click(lab.getByRole('button', { name: 'Submit Diagnosis' }));
  expect(
    lab.getByText(wrong ? 'Practice score 35/100' : 'Practice score 100/100'),
  ).toBeInTheDocument();
  expect(lab.getByText(scenario.explanation)).toBeInTheDocument();
  expect(lab.queryByText(/Competency verified/)).toBeNull();
  return { lab, scenario };
}

it('reveals case readings from the 3D model, saves only by consent and never writes a graded attempt', async () => {
  const request = vi
    .fn()
    .mockResolvedValue(Response.json({ section_id: 'chapter-14', version: 8 }));
  vi.stubGlobal('fetch', request);
  mount();
  const { lab, scenario } = await finishCase();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(lab.getByRole('button', { name: /Append readings/ }));
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  const [url, options] = request.mock.calls[0];
  expect(url).toBe('/api/workbooks/sections/chapter-14');
  const body = JSON.parse(options.body);
  expect(body).toMatchObject({
    reviewed: false,
    expectedVersion: 7,
    answers: {
      ...answers,
      notes: expect.stringContaining(notes + '\n\n[Ungraded case ' + scenario.id + ']'),
    },
  });
  expect(body.answers.notes).not.toContain(scenario.correctFault);
  expect(lab.queryByRole('button', { name: /Append readings/ })).toBeNull();
  fireEvent.click(lab.getByRole('button', { name: /Next Scenario/ }));
  expect(lab.queryByText('“' + scenario.complaint + '”')).toBeNull();
});

it.each([{ readOnly: true }, { reviewed: true }, { text: '' }, { text: 'a'.repeat(5999) }])(
  'leaves protected answers unchanged %i',
  async (options) => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    mount(options);
    const { lab } = await finishCase();
    expect(lab.queryByRole('button', { name: /Append readings/ })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  },
);

it.each(CONDENSER_SCENARIOS.map((scenario, i) => [scenario.id, i] as const))(
  'finishes %s using tools',
  async (id, i) => {
    mount();
    await screen.findByRole('button', { name: /Start a 3D/ });
    vi.spyOn(Math, 'random').mockReturnValue((i + 0.1) / CONDENSER_SCENARIOS.length);
    expect((await finishCase(false)).scenario.id).toBe(id);
  },
);

it('ends an unsafe attempt before showing equipment or allowing an append', async () => {
  mount();
  for (const name of [/Start a 3D/, /Inspect Equipment/, /Take Measurements/, /Continue despite/]) {
    fireEvent.click(await screen.findByRole('button', { name }));
  }
  expect(screen.getByText(/Safety stop · Practice score 0/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Append readings/ })).toBeNull();
});

it('shows the walkthrough only in guided practice', async () => {
  mount();
  for (const name of [
    /Start guided practice/,
    /Inspect Equipment/,
    /Take Measurements/,
    /Stop and request/,
  ]) {
    fireEvent.click(await screen.findByRole('button', { name }));
  }
  expect(screen.getByText(/The manifold displays pressure/)).toBeInTheDocument();
});

it('keeps case practice scoped to chapter 14', () => {
  mount({ number: 13 });
  expect(screen.queryByText(/Independent condenser practice/)).toBeNull();
});
