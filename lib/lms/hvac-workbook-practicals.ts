import 'server-only';
import { z } from 'zod';
import content from './hvac-workbook-content.json';

type Field = {
  key: string;
  kind: 'number' | 'text';
  label: string;
  unit?: string;
  guidance?: string;
};
type Criterion = { key: string; label: string };
export type HvacPracticalRubric = {
  chapter: number;
  title: string;
  lessonId: string;
  scenario: string;
  fields: Field[];
  competencies: Criterion[];
};
type Decision = 'approved' | 'revision_required' | 'rejected';
// Only the signed-in reviewer can supply this record. The reference points to
// the separately retained trainer checkoff, never to a virtual exercise.
export const hvacObservation = z
  .object({
    classification: z.literal(true),
    measurement: z.literal(true),
    disconnection: z.literal(true),
    observedOn: z
      .string()
      .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
      .refine((value) => {
        const instant = new Date(value + 'T00:00:00Z');
        return (
          Number.isFinite(instant.valueOf()) &&
          !value.startsWith('0000') &&
          instant.toISOString().slice(0, 10) === value &&
          instant.valueOf() <= Date.now()
        );
      }),
    reference: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{3,79}$/),
  })
  .strict();
export type HvacPracticalAttempt = {
  id: string;
  chapter: number;
  learnerId: string;
  learnerName?: string | null;
  submittedAt: string;
  answers: Record<string, string>;
  status: Decision | 'submitted';
  checks: Record<string, boolean>;
  review: null | {
    decision: Decision;
    comments: string;
    competencyResults: Record<string, boolean>;
    reviewedAt: string;
    observation?: z.infer<typeof hvacObservation> | null;
  };
  rubric: HvacPracticalRubric;
  history?: HvacPracticalAttempt[];
};

const written = (key: string, label: string): Field => ({
  key,
  label,
  kind: 'text',
});
const calculated = (key: string, label: string, unit: string, guidance: string): Field => ({
  key,
  label,
  unit,
  guidance,
  kind: 'number',
});

// Each calculation belongs to this versioned paper exercise. It cannot grant physical
// skill credit, hours, or certification. The short answers require human assessment.
const cases: Record<
  number,
  {
    scenario: string;
    fields: Field[];
    criteria: string[];
    competency: string;
    expected: Record<string, number>;
  }
> = {
  8: {
    competency: '5aeceec0-92a6-49d6-9218-cce0ab5c99e6',
    scenario:
      'A coworker says any four-pound system is a small appliance. A separate verified small appliance has a 10 oz charge. Use the chapter’s post-1993 recovery equipment example.',
    fields: [
      written(
        'classification',
        'What factory and nameplate facts must you confirm before accepting the classification?',
      ),
      calculated(
        'running',
        'Recovered mass with the compressor operating',
        'oz',
        'Multiply the charge by the percentage for an operating compressor.',
      ),
      calculated(
        'stopped',
        'Recovered mass with the compressor inoperative',
        'oz',
        'Check the percentage for an inoperative compressor.',
      ),
      written(
        'reasoning',
        'Show both calculations. Why can a pressure gauge alone never verify recovered mass?',
      ),
      written(
        'inspection',
        'Record inspection and stop conditions, the trainer demonstration needed and what a separate observed checkoff must document.',
      ),
    ],
    criteria: [
      'Distinguishes factory classification from charge size and identifies inspection stop points.',
      'Explains both mass calculations and distinguishes mass from vacuum and pressure.',
      'Separates supervised work, isolation and line-disconnection evidence from this written exercise.',
    ],
    expected: { running: 10 * 0.9, stopped: 10 * 0.8 },
  },
  9: {
    competency: 'a7585c8d-9432-489e-b1ba-e4bbf286bc83',
    scenario:
      'A stationary high-pressure system has a suspected leak. The service record omits full charge and equipment date. For the separate table exercise only, use 250 lb and post-1993 recovery equipment.',
    fields: [
      written(
        'evidence',
        'Identify the certification scope, refrigerant, appliance, charge, equipment date and manufacturer records needed. What stops the actual job?',
      ),
      calculated(
        'vacuum',
        'For the complete hypothetical example only, enter the high-pressure table value',
        'in Hg vacuum',
        'Use the high-pressure row for the supplied charge and recovery-equipment date.',
      ),
      written(
        'reference',
        'Name the governing table, units and pressure reference. Why is the incomplete record insufficient?',
      ),
      written(
        'plan',
        'Distinguish leak testing, recovery, repair, evacuation and charging. Record the governing procedure and stop points.',
      ),
    ],
    criteria: [
      'Identifies missing evidence, certification scope and stop conditions.',
      'Selects the correct table row, units and reference for the separate complete example.',
      'Distinguishes all five job stages and documents supervision and procedures.',
    ],
    expected: { vacuum: 10 },
  },
  10: {
    competency: '7c257d36-12aa-4f9d-9f93-7791f16fb892',
    scenario:
      'A low-pressure chiller worksheet shows only “25”. There is no instrument unit or reference. For an independent unit conversion, assume the instructor later supplies 25 mm Hg absolute.',
    fields: [
      written(
        'reference',
        'Explain why the original reading is inconclusive. What units, reference, equipment class and applicable procedure must be confirmed?',
      ),
      calculated(
        'microns',
        'Convert only the instructor’s later absolute pressure example',
        'microns',
        'Convert millimeters to microns without changing the pressure reference.',
      ),
      written(
        'ingress',
        'Explain how air can enter under sub-atmospheric conditions and why purge behavior alone cannot identify a failed component.',
      ),
      written(
        'checklist',
        'Record required equipment documents, refrigerant, safety controls, recovery requirement and supervisor.',
      ),
    ],
    criteria: [
      'Holds the decision until instrument units, reference and applicable procedure are verified.',
      'Converts the absolute reading correctly and explains ingress without an unsupported diagnosis.',
      'Documents safety controls, equipment records and supervision separately from a live checkoff.',
    ],
    expected: { microns: 25 * 1000 },
  },
  12: {
    competency: 'cc34bef3-70bf-4aad-ae21-06b05616381c',
    scenario:
      'A customer reports poor cooling. The worksheet shows 38 °F suction saturation and 53 °F vapor-line temperature. The pressure measurement was taken far from the temperature sensor.',
    fields: [
      written(
        'record',
        'Log the complaint, equipment, refrigerant, operating conditions, airflow and measurement locations. Mark unknowns.',
      ),
      calculated(
        'superheat',
        'Calculate the example superheat difference',
        '°F',
        'Subtract suction saturation temperature from the vapor-line temperature.',
      ),
      written(
        'interpretation',
        'Show your calculation and explain the location mismatch. What must be verified before a charging decision?',
      ),
      ...['Leak detection', 'Recovery', 'Repair', 'Evacuation', 'Final verification'].map(
        (stage, index) =>
          written(
            'stage' + index,
            stage + ' — identify the governing procedure and missing evidence.',
          ),
      ),
    ],
    criteria: [
      'Documents source conditions and distinguishes measured facts from unknowns.',
      'Computes superheat and explains why this reading cannot establish a universal target.',
      'Separates the five service records and identifies governing procedures and missing evidence.',
    ],
    expected: { superheat: 53 - 38 },
  },
};

export function getHvacPracticalRubric(chapter: number): HvacPracticalRubric | null {
  const item = cases[chapter];
  const source = content.chapters.find((row) => row.number === chapter);
  if (!item || !source) return null;
  return {
    chapter,
    title: source.title,
    lessonId: source.lesson_id,
    scenario: item.scenario,
    fields: item.fields,
    competencies: item.criteria.map((label, index) => ({
      key: 'hvac.' + chapter + '.' + (index + 1),
      label,
    })),
  };
}

// Resolve the required set independently of mutable course_lessons flags.
export function hvacWrittenLessonIds(): string[] {
  return Object.keys(cases).map((number) => {
    const rubric = getHvacPracticalRubric(Number(number));
    if (!rubric?.lessonId) throw Error('Missing HVAC workbook lesson for Chapter ' + number);
    return rubric.lessonId;
  });
}

export function hvacWrittenKey(chapter: number) {
  return cases[chapter]?.competency;
}

export function hvacPracticalChapter(lessonId: string): number | null {
  const source = content.chapters.find((row) => row.lesson_id === lessonId?.toLowerCase());
  return source && cases[source.number] ? source.number : null;
}

export function isHvacWrittenLesson(id: string) {
  return hvacPracticalChapter(id) !== null;
}

// Only numeric fields are auto-checked. Explanations are never scored by length.
export function checkHvacAnswers(chapter: number, answers: Record<string, string>) {
  const item = cases[chapter];
  if (!item || !answers || Object.keys(answers).length !== item.fields.length) return null;
  const checks: Record<string, boolean> = {};
  for (const field of item.fields) {
    const value = answers[field.key];
    if (
      typeof value !== 'string' ||
      value.trim().length === 0 ||
      value.length > 2000 ||
      value.includes('\u0000')
    )
      return null;
    if (field.kind === 'text') {
      if (value.trim().length < 20) return null;
    } else {
      if (!/^-?\d{1,9}(?:\.\d{1,6})?$/.test(value.trim())) return null;
      checks[field.key] = Number(value.trim()) === item.expected[field.key];
    }
  }
  return checks;
}
