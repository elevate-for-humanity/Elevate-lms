import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { instructionalQualityFailures } from '@/lib/video/instructional-quality-gate';
import type { MediaStoryboard } from '@/lib/video/media-director';

const longInstruction = Array.from({ length: 190 }, (_, index) =>
  index % 12 === 0 ? 'sanitation' : index % 17 === 0 ? 'disinfection' : 'instruction',
).join(' ');

function storyboard(closeUp = true): MediaStoryboard {
  const sceneTypes = ['worked_example', 'memory_recap', 'knowledge_check', 'safety_warning'] as const;
  // Dialogues must actually teach: the worked example works an example (a
  // concrete value plus step language) and the knowledge check asks a real
  // question. The previous fixture repeated a keyword string in every scene,
  // which is exactly the read-aloud pattern the content checks now reject.
  const dialogues: Record<(typeof sceneTypes)[number], string> = {
    worked_example:
      'For example, suppose you mix 2 ounces of disinfectant for sanitation. First, disinfect tools, then wait until the total contact time equals 10 minutes for the sanitation procedure.',
    memory_recap: 'Use sanitation and disinfection to disinfect tools safely in step 2.',
    knowledge_check:
      'What sanitation step should you use to disinfect tools safely? Use sanitation and disinfection to disinfect tools before the next client.',
    safety_warning: 'Use sanitation and disinfection to disinfect tools safely in step 4.',
  };
  return {
    version: '1.0', title: 'Sanitation and Disinfection', objective: 'Apply sanitation and disinfection',
    aspectRatio: '16:9', width: 1280, height: 720, fps: 30, characters: [], promptHash: 'test',
    scenes: sceneTypes.map((sceneType, index) => ({
      id: `scene-${index + 1}`, order: index + 1, durationSeconds: 8, operation: 'textToVideo', subject: 'Sanitation',
      environment: 'salon', action: 'Disinfect tools', visualStyle: 'educational', sceneType,
      shotSize: closeUp ? 'close-up' : 'wide', cameraMove: 'locked', lighting: 'bright', transition: 'cut',
      characterIds: [], dialogue: dialogues[sceneType],
      requiredVisualEvidence: 'Hands disinfect tools using sanitation procedure',
    })),
  };
}

const instructor = { id: 'avery-brooks', title: 'Cosmetology Education Specialist', specialty: 'Cosmetology' };

describe('instructional quality gate', () => {
  it('accepts substantive, aligned cosmetology instruction', () => {
    expect(instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor, storyboard: storyboard(),
    }).failures).toEqual([]);
  });

  it('allows the official Indiana cosmetology and barbering regulator name', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Indiana Cosmetology License Requirements',
      script: `${longInstruction} The Indiana State Board of Cosmetology and Barbering regulates this license.`,
      instructor, storyboard: storyboard(),
    });
    expect(result.failures.some((failure) => failure.includes('barbering instructor'))).toBe(false);
  });

  it('rejects a barber instructor in a cosmetology lesson', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: `${longInstruction} Your master barber instructor demonstrates the procedure.`,
      instructor: { id: 'james-williams', title: 'Master Barber', specialty: 'Barbering' }, storyboard: storyboard(),
    });
    expect(result.failures.some((failure) => failure.includes('barbering instructor'))).toBe(true);
  });

  it('rejects short narration and unsupported demonstration claims', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: 'Watch this sanitation and disinfection demonstration.', instructor, storyboard: storyboard(false),
    });
    expect(result.failures.some((failure) => failure.includes('too short'))).toBe(true);
    expect(result.failures.some((failure) => failure.includes('claims a visual demonstration'))).toBe(true);
  });

  it('rejects internal prompt instructions leaked into learner narration', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: `${longInstruction} The narration should model a concrete example and end with the action the learner must demonstrate.`,
      instructor, storyboard: storyboard(),
    });
    expect(result.failures.some(failure => failure.startsWith('narration contains internal generation instructions'))).toBe(true);
  });

  it('rejects repeated substantial teaching narration', () => {
    const repeated = 'Sanitize the workstation before preparing the client for service.';
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: `${longInstruction}. ${repeated} ${repeated}`, instructor, storyboard: storyboard(),
    });
    expect(result.failures.some((failure) => failure.includes('narration repeats'))).toBe(true);
  });

  it('requires narration to cover every persisted learning objective', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, learningObjectives: ['Disinfect implements', 'Perform a scalp analysis'],
      instructor, storyboard: storyboard(),
    });
    expect(result.failures.some((failure) => failure.includes('learning objectives'))).toBe(true);
  });

  it('does not treat competency mastery language as a visual demonstration claim', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: `${longInstruction} Demonstrate mastery of sanitation and disinfection before progressing.`,
      instructor, storyboard: storyboard(false),
    });
    expect(result.evidence.demonstrationClaimed).toBe(false);
    expect(result.failures.some((failure) => failure.includes('claims a visual demonstration'))).toBe(false);
  });

  it('does not require a practical demonstration scene for a beauty final exam', () => {
    const examStoryboard = storyboard(false);
    examStoryboard.title = 'Cosmetology Final Examination';
    examStoryboard.scenes = examStoryboard.scenes.map((scene, index) => ({
      ...scene,
      id: `exam-scene-${index + 1}`,
      subject: 'Cosmetology Final Examination',
      action: `Review cumulative assessment evidence for licensing readiness section ${index + 1}.`,
      dialogue: `Review cumulative assessment evidence for licensing readiness section ${index + 1}.`,
      requiredVisualEvidence: `Assessment evidence section ${index + 1}`,
      sceneType: index === 0 ? 'problem_hook' : index === 3 ? 'knowledge_check' : undefined,
      procedurePhase: undefined,
    }));
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship',
      lessonTitle: 'Cosmetology Final Examination',
      lessonType: 'exam',
      evidenceType: 'assessment',
      script: `${longInstruction} Apply practical decisions from the course while completing the cumulative exam. Cosmetology final examination licensing readiness.`,
      instructor,
      storyboard: examStoryboard,
    });
    expect(result.failures.some((failure) => failure.includes('practical beauty instruction'))).toBe(false);
  });

  it('requires a complete intelligence arc for HVAC lessons', () => {
    const dry = storyboard();
    dry.title = 'EPA 608 Refrigeration Cycle';
    const script = `${longInstruction} EPA 608 refrigeration cycle compressor condenser evaporator.`;
    const rejected = instructionalQualityFailures({
      courseTitle: 'HVAC EPA 608 Preparation', lessonTitle: 'EPA 608 Refrigeration Cycle',
      script, instructor: { id: 'marcus-johnson', title: 'HVAC Instructor', specialty: 'HVAC' }, storyboard: dry,
    });
    expect(rejected.failures.some((failure) => failure.includes('mental-model'))).toBe(true);

    const complete = storyboard();
    complete.scenes = [
      'problem_hook', 'mental_model', 'system_diagram', 'equipment_closeup',
      'worked_example', 'safety_warning', 'memory_recap', 'knowledge_check',
    ].map((sceneType, index) => ({
      ...complete.scenes[0]!,
      id: `scene-${index + 1}`,
      order: index + 1,
      action: 'Trace refrigerant through the refrigeration cycle components',
      // Teaching dialogues: the worked example works an example with a
      // concrete value, and the knowledge check asks a question — the
      // content checks require both, not just the scene-type labels.
      dialogue:
        sceneType === 'worked_example'
          ? 'For example, trace refrigerant through the refrigeration cycle components: first, the compressor raises the pressure to 200 psi, then the condenser releases heat, and that gives us the total cycle.'
          : sceneType === 'knowledge_check'
            ? 'What happens to refrigerant as you trace refrigerant through the refrigeration cycle components? Trace the refrigerant path through each component and explain the change.'
            : `Trace refrigerant through the refrigeration cycle components safely in applied example ${index + 1}.`,
      requiredVisualEvidence: 'Refrigerant path through refrigeration cycle components',
      sceneType: sceneType as NonNullable<typeof complete.scenes[0]['sceneType']>,
    }));
    expect(instructionalQualityFailures({
      courseTitle: 'HVAC EPA 608 Preparation', lessonTitle: 'EPA 608 Refrigeration Cycle',
      script, instructor: { id: 'marcus-johnson', title: 'HVAC Instructor', specialty: 'HVAC' }, storyboard: complete,
    }).failures).toEqual([]);
  });
});

describe('instructional quality gate — teaching in the dialogue', () => {
  it('fails a read-aloud script whose labeled worked example never works an example', () => {
    const board = storyboard();
    board.scenes = board.scenes.map((scene) =>
      scene.sceneType === 'worked_example'
        ? {
            ...scene,
            dialogue:
              'Use sanitation and disinfection to disinfect tools safely because sanitation and disinfection protect every client in the salon.',
          }
        : scene,
    );
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor, storyboard: board,
    });
    expect(result.failures).toContain(
      'worked example scene does not actually work an example in its narration',
    );
  });

  it('passes when the worked example works an example and the check asks a question', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor, storyboard: storyboard(),
    });
    expect(
      result.failures.some((failure) => failure.includes('does not actually work an example')),
    ).toBe(false);
    expect(
      result.failures.some((failure) => failure.includes('does not ask the learner a question')),
    ).toBe(false);
  });

  it('fails a knowledge check scene whose narration asks no question', () => {
    const board = storyboard();
    board.scenes = board.scenes.map((scene) =>
      scene.sceneType === 'knowledge_check'
        ? {
            ...scene,
            dialogue:
              'Use sanitation and disinfection to disinfect tools safely before every client service in the salon.',
          }
        : scene,
    );
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor, storyboard: board,
    });
    expect(result.failures).toContain(
      'knowledge check scene does not ask the learner a question in its narration',
    );
  });

  it('fails a guided practice scene with no walkthrough language, and passes one that walks the steps', () => {
    const withGuided = (dialogue: string) => {
      const board = storyboard();
      board.scenes = [
        ...board.scenes,
        {
          ...board.scenes[0]!,
          id: 'scene-guided',
          order: board.scenes.length + 1,
          sceneType: 'guided_practice' as const,
          dialogue,
        },
      ];
      return board;
    };
    const failing = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor,
      storyboard: withGuided('Use sanitation and disinfection to disinfect tools safely in the salon.'),
    });
    expect(failing.failures).toContain(
      'guided practice scene does not walk the learner through the steps',
    );
    const passing = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor,
      storyboard: withGuided(
        'Follow along and disinfect tools with me step by step. Your turn: try the sanitation procedure on the next set of tools.',
      ),
    });
    expect(
      passing.failures.some((failure) => failure.includes('guided practice scene')),
    ).toBe(false);
  });

  it('does not apply content checks to scenes without dialogue', () => {
    const board = storyboard();
    board.scenes = board.scenes.map((scene) => ({ ...scene, dialogue: undefined }));
    const result = instructionalQualityFailures({
      courseTitle: 'Cosmetology Apprenticeship', lessonTitle: 'Sanitation and Disinfection',
      script: longInstruction, instructor, storyboard: board,
    });
    expect(
      result.failures.some(
        (failure) =>
          failure.includes('does not actually work an example') ||
          failure.includes('does not ask the learner a question'),
      ),
    ).toBe(false);
  });
});

describe('objective subject coverage', () => {
  const objective = 'Differentiate mechanical and electrical components of an HVAC system and describe their specific operating functions.';
  it('counts the taught subject rather than demanding narration repeat objective command verbs', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'EPA 608', lessonTitle: 'HVAC components', instructor,
      learningObjectives: [objective], storyboard: storyboard(),
      script: 'HVAC systems integrate mechanical and electrical components to condition air. The compressor pumps refrigerant, the condenser dissipates heat, and thermostats control current. In equipment design, a central system uses ductwork throughout a structure, whereas a ductless system uses individual zone units.'
    });
    expect(result.evidence.objectiveCoverage).toBe(1);
  });
  it('still rejects objective command words without the actual subject', () => {
    const result = instructionalQualityFailures({
      courseTitle: 'EPA 608', lessonTitle: 'HVAC components', instructor,
      learningObjectives: [objective], storyboard: storyboard(),
      script: 'Differentiate and describe their specific operating functions.'
    });
    expect(result.evidence.objectiveCoverage).toBe(0);
    expect(result.failures.some(failure => failure.includes('stated learning objectives'))).toBe(true);
  });
});
