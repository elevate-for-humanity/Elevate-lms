import { describe, expect, it } from 'vitest';
import { instructionView } from '@/lib/ultimate-course-builder/core/repair-policy.mjs';
import { instructionalQualityFailures } from '@/lib/video/instructional-quality-gate';

function savedBoard() {
  const scenes = [
    ['why_it_matters', 'Accurate records help the team return calls.'],
    ['activate_prior_knowledge', 'Recall how you recorded the last request.'],
    ['instructor_example', 'For example, log 3 calls. First, enter the times. Next, assign each callback.'],
    ['demonstration', 'Navigate to the training portal to launch the practice tests. Then reference the handbook.'],
    ['guided_practice', 'Let us practice together. Review this question. Which note is missing? You must explain why a callback time is needed.'],
    ['independent_practice', 'Record the next call on your own.'],
    ['knowledge_check', 'Which entry needs a callback?'],
    ['assessment', 'It is now time to assess your readiness. Review each scenario.'],
    ['recap', 'Remember the time and owner of each call.'],
  ].map(([stage, dialogue]) => ({
    id: stage, stage, dialogue,
    sceneType: ['knowledge_check', 'assessment'].includes(stage) ? 'knowledge_check' : 'worked_example',
  }));
  return { scenes };
}

function failures(board: ReturnType<typeof savedBoard>) {
  return instructionalQualityFailures({
    courseTitle: 'Office skills', lessonTitle: 'Call logs',
    instructor: { id: 'teacher', title: 'Instructor', specialty: 'Office skills' },
    script: board.scenes.map(scene => scene.dialogue).join(' '),
    storyboard: instructionView(board),
  }).failures.filter(message => /worked example|knowledge check|guided practice/.test(message));
}

describe('saved film scene roles', () => {
  it('distinguishes directions from the example and checks without rewriting the lesson', () => {
    const board = savedBoard();
    const original = structuredClone(board);
    const view = instructionView(board);
    expect(view.scenes.map((scene: {sceneType: string}) => scene.sceneType)).toEqual([
      'problem_hook', 'mental_model', 'worked_example', 'mental_model', 'knowledge_check',
      'problem_hook', 'knowledge_check', 'problem_hook', 'memory_recap',
    ]);
    expect(board).toEqual(original);
    expect(instructionView(view)).toEqual(view);
    for (const [i, scene] of view.scenes.entries()) {
      expect(scene).toMatchObject({ id: original.scenes[i].id, dialogue: original.scenes[i].dialogue });
    }
    expect(failures(board)).toEqual([]);
  });

  it('still rejects empty teaching in the actual example, practice and check', () => {
    const board = savedBoard();
    for (const scene of board.scenes) {
      if (['instructor_example', 'guided_practice', 'knowledge_check'].includes(scene.stage)) {
        scene.dialogue = 'Review the notes.';
      }
    }
    expect(failures(board)).toEqual(expect.arrayContaining([
      'worked example scene does not actually work an example in its narration',
      'knowledge check scene does not ask the learner a question in its narration',
      'guided practice scene does not walk the learner through the steps',
    ]));
  });
});
