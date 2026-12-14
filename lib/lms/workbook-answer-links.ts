import type { WorkbookSlide } from './workbook-slides';
import type { WorkbookAnswers } from './workbook-validation';

export type AnswerTarget = { field: keyof WorkbookAnswers; step: number; label: string };

// Only offer destinations backed by an actual input in this chapter.
export function workbookAnswerTargets(slides: WorkbookSlide[], hasSelfCheck: boolean): AnswerTarget[] {
  const targets: AnswerTarget[] = [];
  slides.forEach(({ field, title }, step) => {
    if (!field) return;
    const label = field === 'notes' ? 'Notes' : field === 'nextGoal' ? 'Next goal' : title;
    targets.push({ field, step, label });
    if (field === 'notes' && hasSelfCheck) targets.push({ field: 'selfCheck', step, label: 'Self-check' });
  });
  return targets;
}

export function workbookAnswerHref(slug: string, sectionId: string, field: keyof WorkbookAnswers) {
  return '/workbooks/' + encodeURIComponent(slug) + '?' + new URLSearchParams({ section: sectionId, answer: field });
}

export function requestedWorkbookAnswer(
  query: URLSearchParams, section: { id: string; section_number: number }, targets: AnswerTarget[],
) {
  const requested = query.get('section');
  if (requested !== section.id && requested !== String(section.section_number)) return;
  return targets.find(target => target.field === query.get('answer'));
}
