import { describe, expect, it } from 'vitest';
import {
  buildAuthoredCoursePackage,
  compileAuthoredLessonExperience,
} from '@/lib/course-factory/authored-content-compiler';
import { barberApprenticeshipBlueprint } from '@/lib/curriculum/blueprints/barber';
import { validateBlueprint } from '@/lib/course-factory/validator';

const questions = [
  {
    question: 'Which contact time must be followed for an EPA-registered disinfectant?',
    options: [
      'The product label time',
      'Ten seconds',
      'Until the surface looks dry',
      'Any time chosen by the operator',
    ],
    correctAnswer: 0,
    explanation: 'The product label supplies the approved contact time for that disinfectant.',
  },
  {
    question: 'What must happen before a nonporous implement is placed in disinfectant?',
    options: [
      'Visible debris must be removed',
      'It must be heated',
      'It must be stored overnight',
      'It must be wrapped in paper',
    ],
    correctAnswer: 0,
    explanation:
      'Cleaning removes visible soil so the disinfectant can contact the implement surface.',
  },
  {
    question: 'What is the correct response when a porous single-use item is contaminated?',
    options: [
      'Discard it',
      'Return it to storage',
      'Spray it and reuse it',
      'Share it with another station',
    ],
    correctAnswer: 0,
    explanation:
      'A contaminated porous single-use item cannot be disinfected for reuse and must be discarded.',
  },
];

const html = `
  <h2>Cleaning before disinfection</h2>
  <p>Barber implements must first be cleaned to remove hair, product residue, and other visible soil. The learner uses the approved cleaning method for the tool, rinses when the manufacturer directs it, and checks every surface before moving to disinfection. Skipping this step can shield microorganisms from the disinfectant and makes the later process unreliable.</p>
  <p>The workstation separates used tools from cleaned tools so contaminated items cannot be mistaken for ready-to-use equipment. The learner documents the completed cleaning step and follows the implement manufacturer's care instructions.</p>
  <h2>Label-directed disinfection</h2>
  <p>After cleaning, a compatible nonporous implement is fully exposed to an EPA-registered disinfectant for the contact time printed on that product's label. The solution is mixed, replaced, and stored according to the label. The learner never shortens the contact time because a station is busy and never combines chemicals unless the manufacturer expressly directs it.</p>
  <p>Gloves and other protective measures are selected from the product label and workplace safety procedure. Containers remain labeled and closed when required, and the learner records when a prepared solution must be replaced.</p>
  <h2>Storage and single-use controls</h2>
  <p>Once the disinfection process is complete, implements are dried or handled as the product and tool instructions require and then placed in clean, covered storage. Used implements stay physically separated from disinfected implements throughout the service cycle. Porous items intended for one client are discarded after use and are never returned to clean storage.</p>
  <p>The final station check confirms that containers are labeled, single-use waste is removed, clean tools are protected, and the next client will not encounter an item from the previous service. These observable checks provide evidence that the infection-control procedure was completed.</p>
`;

describe('authored content compiler', () => {
  it('compiles the complete 50-lesson Barber repository blueprint end to end', () => {
    const result = buildAuthoredCoursePackage(
      barberApprenticeshipBlueprint,
      'Prestige Elevation Barber Curriculum',
    );
    const lessons = result.modules.flatMap((courseModule) => courseModule.lessons ?? []);

    expect(result.modules).toHaveLength(8);
    expect(lessons).toHaveLength(50);
    for (const lesson of lessons) {
      const content = JSON.parse(String(lesson.content));
      expect(content.experience.readingGuide.sections.length).toBeGreaterThanOrEqual(3);
      expect(content.experience.flashcards.length).toBeGreaterThanOrEqual(6);
      expect(content.experience.quickClips).toHaveLength(2);
      expect(content.experience.knowledgeChecks).toHaveLength(3);
      expect(content.experience.narrationScript.length).toBeGreaterThan(200);
      expect(content.experience.instructionalTimeline.scenes).toHaveLength(6);
      expect(content.experience.instructionalTimeline.captions).toHaveLength(6);
    }

    const audit = validateBlueprint(result, {
      requireGeneratedContent: true,
      preserveAuthoredAssessmentGaps: true,
    });
    expect(audit.errors).toEqual([]);
    expect(audit.warnings).toHaveLength(7);
    expect(audit.warnings.every((warning) => warning.field === 'quizQuestions')).toBe(true);

    const generatedAudit = validateBlueprint(result, { requireGeneratedContent: true });
    expect(generatedAudit.errors).toHaveLength(7);
    expect(generatedAudit.errors.every((error) => error.field === 'quizQuestions')).toBe(true);
  });

  it('retains authored practice and grading keys when repairing a partial experience', () => {
    const activities = {
      simulation: { simId: 'practice', steps: [{ id: 'one', points: 12 }] },
      manufacturingSimulation: { key: 'quality-check' },
      plannedMinutes: 25,
      actualHoursAwardedByContent: false,
    };
    const repaired = compileAuthoredLessonExperience({
      courseTitle: 'Training',
      moduleTitle: 'Safety',
      lessonTitle: 'Cleaning and Disinfecting Implements',
      lessonSlug: 'cleaning-disinfecting-implements',
      domainKey: 'infection_control',
      html,
      learningObjectives: ['Demonstrate protected storage and single-use disposal controls.'],
      quizQuestions: questions,
      existingExperience: { ...activities, approved: true },
    });
    expect(repaired.experience).toMatchObject(activities);
    expect(repaired.experience).not.toHaveProperty('approved');
  });

  it('builds the complete interactive contract from substantive authored lesson evidence', () => {
    const result = compileAuthoredLessonExperience({
      courseTitle: 'Prestige Elevation Barber Curriculum',
      moduleTitle: 'Infection Control & Safety',
      lessonTitle: 'Cleaning and Disinfecting Implements',
      lessonSlug: 'cleaning-disinfecting-implements',
      domainKey: 'infection_control',
      html,
      learningObjectives: [
        'Differentiate cleaning from disinfection.',
        'Apply label-directed contact time to nonporous implements.',
        'Demonstrate protected storage and single-use disposal controls.',
      ],
      quizQuestions: questions,
      keyTerms: [
        { term: 'Cleaning', definition: 'Removal of visible soil before disinfection.' },
        {
          term: 'Disinfection',
          definition: 'Use of an approved product according to its label on a compatible surface.',
        },
        {
          term: 'Contact time',
          definition: 'The label-directed time a surface remains exposed to disinfectant.',
        },
        {
          term: 'Single-use item',
          definition: 'An item intended for one client that is discarded after use.',
        },
      ],
    });

    expect(result.experience.readingGuide.sections).toHaveLength(3);
    expect(result.experience.flashcards.length).toBeGreaterThanOrEqual(6);
    expect(result.experience.quickClips).toHaveLength(2);
    expect(result.experience.knowledgeChecks).toHaveLength(3);
    expect(result.experience.narrationScript.length).toBeGreaterThan(200);
    expect(result.experience.instructionalTimeline?.scenes).toHaveLength(6);
    expect(result.experience.instructionalTimeline?.scenes[3]?.purpose).toBe('demonstration');
    expect(JSON.stringify(result.experience)).not.toMatch(
      /deterministic baseline|intentionally general/i,
    );
  });

  it('reuses stored authored reading evidence when raw checkpoint HTML is short', () => {
    const baseline = compileAuthoredLessonExperience({
      courseTitle: 'Indiana Cosmetology License',
      moduleTitle: 'Professional Standards',
      lessonTitle: 'Professional Standards Checkpoint',
      lessonSlug: 'professional-standards-checkpoint',
      domainKey: 'professional_standards',
      html,
      learningObjectives: [
        'Identify professional standards.',
        'Apply infection-control expectations.',
        'Document a compliant decision.',
      ],
      quizQuestions: questions,
    });
    const { instructionalTimeline: _timeline, ...existingWithoutTimeline } = baseline.experience;
    const repaired = compileAuthoredLessonExperience({
      courseTitle: 'Indiana Cosmetology License',
      moduleTitle: 'Professional Standards',
      lessonTitle: 'Professional Standards Checkpoint',
      lessonSlug: 'professional-standards-checkpoint',
      domainKey: 'professional_standards',
      html: '<p>Complete the checkpoint.</p>',
      learningObjectives: baseline.objectives,
      quizQuestions: questions,
      existingExperience: existingWithoutTimeline,
    });

    expect(repaired.experience.instructionalTimeline?.scenes).toHaveLength(6);
    expect(repaired.experience.readingGuide.sections.length).toBeGreaterThanOrEqual(3);
  });

  it('blocks generic fallback content instead of publishing it', () => {
    expect(() =>
      compileAuthoredLessonExperience({
        courseTitle: 'Course',
        moduleTitle: 'Module',
        lessonTitle: 'Generic Lesson',
        lessonSlug: 'generic-lesson',
        domainKey: 'generic',
        html: `<p>${'This deterministic baseline is intentionally general and uses a reusable decision process. '.repeat(20)}</p>`,
        learningObjectives: ['Apply one.', 'Apply two.', 'Apply three.'],
        quizQuestions: questions,
      }),
    ).toThrow(/generic baseline content is prohibited/i);
  });
});


it('preserves indexed answers in imported HVAC practice assessments', () => {
  const result = compileAuthoredLessonExperience({
    courseTitle: 'HVAC Technician', moduleTitle: 'Safety',
    lessonTitle: 'Cleaning and Disinfecting Implements', lessonSlug: 'source-schema-check',
    domainKey: 'safety', html,
    learningObjectives: ['Explain cleaning procedures.', 'Apply label directions.', 'Separate used and clean equipment.'],
    quizQuestions: questions.map(({ correctAnswer, ...question }) => ({ ...question, correct_index: correctAnswer })),
  });
  expect(result.questions).toHaveLength(3);
  expect(result.questions.map(question => question.correctAnswer)).toEqual([0, 0, 0]);
});

describe('authored question shapes used by Elevate courses', () => {
  const baseInput = {
    courseTitle: 'Forklift and Manufacturing Operations',
    moduleTitle: 'Forklift foundations',
    lessonTitle: 'Operator boundaries and safe handoff',
    lessonSlug: 'forklift-01',
    domainKey: 'forklift',
    html,
    learningObjectives: [
      'Explain operator boundaries.',
      'Apply capacity evidence.',
      'Document a safe handoff.',
    ],
  };

  it('compiles complete three-option questions (the forklift authored shape)', () => {
    const result = compileAuthoredLessonExperience({
      ...baseInput,
      quizQuestions: [0, 1, 2].map((index) => ({
        id: `forklift-01-q${index + 1}`,
        prompt: `Forklift decision ${index + 1}?`,
        question: `Forklift decision ${index + 1}?`,
        options: ['Hold the task', 'Estimate and proceed', 'Ask a peer'],
        correctAnswer: 0,
        explanation: 'The approved information governs the decision.',
      })),
    });
    expect(result.questions).toHaveLength(3);
    expect(result.questions[0]?.options).toHaveLength(3);
    expect(result.experience.knowledgeChecks[0]?.options).toHaveLength(3);
    expect(result.experience.knowledgeChecks[0]?.correct).toBe(0);
  });

  it('compiles the ultimate-builder shape (prompt + choices + answerIndex)', () => {
    const result = compileAuthoredLessonExperience({
      ...baseInput,
      quizQuestions: [0, 1, 2].map((index) => ({
        id: `ultimate:q-${index + 1}`,
        prompt: `Builder question ${index + 1}?`,
        choices: ['First choice', 'Second choice', 'Third choice', 'Fourth choice'],
        answerIndex: 2,
        explanation: 'The third choice matches the lesson evidence.',
      })),
    });
    expect(result.questions).toHaveLength(3);
    expect(result.questions.map((question) => question.correctAnswer)).toEqual([2, 2, 2]);
  });

  it('still requires three complete questions per lesson', () => {
    expect(() =>
      compileAuthoredLessonExperience({
        ...baseInput,
        quizQuestions: questions.slice(0, 2),
      }),
    ).toThrow(/at least three complete authored assessment questions/i);
  });

  it('rejects a question whose marked answer is outside its options', () => {
    expect(() =>
      compileAuthoredLessonExperience({
        ...baseInput,
        quizQuestions: [
          ...questions.slice(0, 2),
          {
            question: 'Which answer index is impossible?',
            options: ['One', 'Two', 'Three'],
            correctAnswer: 3,
            explanation: 'No fourth option exists.',
          },
        ],
      }),
    ).toThrow(/at least three complete authored assessment questions/i);
  });
});

describe('lesson-player practice fixes (scenario/case/timeline)', () => {
  const fiveQuestions = [
    ...questions,
    {
      question: 'How must a prepared disinfectant solution container be kept?',
      options: ['Labeled and closed as the product label directs', 'Open and unlabeled', 'Stored with food', 'Shared between stations without a label'],
      correctAnswer: 0,
      explanation: 'Containers remain labeled and closed when the label requires it.',
    },
    {
      question: 'What does the final station check confirm before the next client?',
      options: ['That waste is removed and clean tools are protected', 'That used tools are back in clean storage', 'That contact time was shortened', 'That single-use items were saved for reuse'],
      correctAnswer: 0,
      explanation: 'The final check confirms waste removal and protected clean tools.',
    },
  ];
  const input = {
    courseTitle: 'Prestige Elevation Barber Curriculum',
    moduleTitle: 'Infection Control & Safety',
    lessonTitle: 'Cleaning and Disinfecting Implements',
    lessonSlug: 'cleaning-disinfecting-implements',
    domainKey: 'infection_control',
    html,
    learningObjectives: [
      'Differentiate cleaning from disinfection.',
      'Apply label-directed contact time to nonporous implements.',
      'Demonstrate protected storage and single-use disposal controls.',
    ],
  };

  it('gives the scenario and case study their own authored questions when five exist', () => {
    const result = compileAuthoredLessonExperience({ ...input, quizQuestions: fiveQuestions });
    const kcQuestions = result.experience.knowledgeChecks.map((check) => check.question);
    expect(kcQuestions).toEqual(fiveQuestions.slice(0, 3).map((q) => q.question));
    expect(result.experience.scenario?.question).toBe(fiveQuestions[3]!.question);
    expect(result.experience.caseStudy?.question).toBe(fiveQuestions[4]!.question);
    expect(kcQuestions).not.toContain(result.experience.scenario?.question);
    expect(kcQuestions).not.toContain(result.experience.caseStudy?.question);
    expect(result.experience.scenario?.question).not.toBe(result.experience.caseStudy?.question);
  });

  it('builds scenario and case study from section evidence when only three questions exist', () => {
    const result = compileAuthoredLessonExperience({ ...input, quizQuestions: questions });
    const kcQuestions = result.experience.knowledgeChecks.map((check) => check.question);
    const authoredTexts = questions.map((q) => q.question);
    for (const activity of [result.experience.scenario, result.experience.caseStudy]) {
      expect(activity).toBeTruthy();
      expect(kcQuestions).not.toContain(activity!.question);
      expect(authoredTexts).not.toContain(activity!.question);
      const correctOptions = (activity!.options ?? []).filter((option) => option.isCorrect);
      expect(activity!.options?.length).toBeGreaterThanOrEqual(2);
      expect(correctOptions).toHaveLength(1);
    }
    expect(result.experience.scenario?.question).not.toBe(result.experience.caseStudy?.question);
  });

  it('emits one timeline question event per knowledge check and no hard-coded 300s seat time', () => {
    const result = compileAuthoredLessonExperience({ ...input, quizQuestions: fiveQuestions });
    const timeline = result.experience.instructionalTimeline!;
    const questionEvents = timeline.events.filter((event) => event.type === 'question');
    expect(questionEvents).toHaveLength(3);
    expect(questionEvents.map((event) => (event as { questionId?: string }).questionId)).toEqual([
      'authored-q1',
      'authored-q2',
      'authored-q3',
    ]);
    expect(new Set(questionEvents.map((event) => event.id)).size).toBe(3);
    expect(timeline.minimumSeatTimeSeconds).toBe(0);
    expect(JSON.stringify(result.experience)).not.toContain('"minimumSeatTimeSeconds":300');
  });
});
