import type { WorkbookAnswers } from './workbook-validation';
import type { WorkbookSection } from './digital-workbooks';
import type { WorkbookTeachingChapter } from './workbook-teaching/types';
import { defaultStepLabels, GENERIC_STEP_LABELS } from './workbook-workspace';

export type WorkbookSlide = {
  title: string;
  text: string;
  narration: string;
  field?: keyof WorkbookAnswers;
  review?: boolean;
  /** Step labels for the structured practice workspace (practice slides only). */
  steps?: string[];
  /** Display-only worked-example slide: no field, no answer box. */
  example?: boolean;
};

/** Use the assigned workbook's actual prompts, never invented lesson content. */
export function workbookSlides(
  section: WorkbookSection,
  visualCaption?: string,
  guideName = 'PARIS',
  teachingChapter?: WorkbookTeachingChapter | null,
): WorkbookSlide[] {
  const practiceSlides = section.prompts.slice(0, 3).map((prompt, index): WorkbookSlide => {
    const field = `practice${index + 1}` as keyof WorkbookAnswers;
    const labels = defaultStepLabels(section, field, teachingChapter);
    const isGenericScaffold =
      labels.length === GENERIC_STEP_LABELS.length &&
      labels.every((label, labelIndex) => label === GENERIC_STEP_LABELS[labelIndex]);
    // Attach a step workspace only when the labels come from authored
    // teaching content (the chapter's diagram, or a chapter-backed generic
    // scaffold) or from the prompt's own Guided: structure. A plain prompt
    // with no teaching chapter keeps the single answer box, exactly as
    // before, so existing decks are unchanged.
    const steps = teachingChapter || !isGenericScaffold ? labels : undefined;
    return {
      title: `Practice ${index + 1}`,
      text: prompt,
      narration: `Practice ${index + 1}. ${prompt} Take your time and write your response below. For hands-on work, follow your trainer's supervision and site procedures. Choose Next when you are ready.`,
      field,
      ...(steps ? { steps } : {}),
    };
  });
  const exampleText = teachingChapter?.example?.trim() ? teachingChapter.example : null;
  const exampleSlide: WorkbookSlide | null = exampleText
    ? {
        title: 'Worked example',
        example: true,
        text: exampleText,
        narration: `Worked example. Read this worked example before you write your own practice. ${exampleText}`,
      }
    : null;
  return [
    {
      title: 'Study and notice',
      text: `Study ${section.title}. Record key ideas, words to define, and questions for your instructor.`,
      narration: `Welcome. I'm ${guideName}, your workbook guide. This section is ${section.title}. ${section.unit}. ${visualCaption ? `Look at the lesson picture. ${visualCaption} ` : ''}Record key ideas, words to define, and questions for your instructor. Pause here to write. Your answers save to your account. Choose Next when you are ready.`,
      field: 'notes',
    },
    // The worked example comes before Practice 1: students read a worked
    // example first, then show their own work in the step workspace. When
    // no teaching chapter example exists the deck is exactly the original
    // six slides, in the original order.
    ...(exampleSlide ? [exampleSlide] : []),
    ...practiceSlides,
    {
      title: 'Feedback and next goal',
      text: 'Write what you will practice next and why. Add your instructor’s feedback if you have received any; you do not need to wait for feedback to write your goal.',
      narration:
        'Now reflect on your practice. Write a specific goal you can discuss with your instructor. Add any feedback you have received. If you have not received feedback yet, write your own next practice goal.',
      field: 'nextGoal',
    },
    {
      title: 'Review your work',
      text: `Review your responses for ${section.title}. Return to any activity you want to improve, then save your work.`,
      narration: `Let's review ${section.title}. Check your notes and each practice response. Confirm that your next goal is clear. You can go back to improve an answer. Mark your study checklist when you have reviewed your work, and wait for Saved to your account. This checklist does not replace instructor approval or award training hours.`,
      review: true,
    },
  ];
}

/** Narrate every word, including long prompts, within the voice API's request limit. */
export function narrationChunks(text: string, limit = 1800): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    // A malformed imported word must not cause truncation or an oversized request.
    for (let start = 0; start < word.length; start += limit) {
      const part = word.slice(start, start + limit);
      if (current && current.length + part.length + 1 > limit) {
        chunks.push(current);
        current = '';
      }
      current += `${current ? ' ' : ''}${part}`;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
