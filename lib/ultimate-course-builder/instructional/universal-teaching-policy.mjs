// Structural evidence for new authoring; existing published lesson IDs and progress are untouched.
export const UNIVERSAL_TEACHING_REQUIREMENTS = [
  'Design one integrated learning experience for adult learners, including people who find reading comprehension, attention or processing difficult. No disability labels, learning-style tracks or reduced credential standards.',
  'Explain one idea at a time in short, direct sentences. Define unfamiliar terms in everyday language, then use the correct technical vocabulary.',
  'For every objective: explain why and how, show a concrete worked example or observable demonstration using a source-grounded visual synchronized to the spoken instruction, then guide a practice attempt and provide a different independent practice task.',
  'Make the learner perform the task, not merely read about it. Give a short understanding check, specific corrective feedback, a fresh opportunity to practice and a recap. Avoid repeating the exact example as the independent exercise.',
  'Use accessible captions/transcripts and meaningful visual descriptions. Never require audio, color, or a picture alone to communicate an essential instruction. Use actual practical footage or approved simulation where the competency requires it; do not invent media.',
].join('\n');

const normalize = value => typeof value === 'string' ? value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
const maps = (item, id) => Array.isArray(item?.objectiveIds) && item.objectiveIds.includes(id);
const meaningful = value => typeof value === 'string' && value.trim().length > 0;
const hasVisual = segment => meaningful(segment.visualRequirement) && Array.isArray(segment.teachingVisual?.steps) && segment.teachingVisual.steps.length > 0;

// This is a structural gate, not a declaration that a learner understood the lesson.
// The existing source, visual, assessment, media and live release gates still apply.
export function assertUniversalTeachingBlueprint(blueprint) {
  if (!blueprint?.objectives?.length) throw new Error('BLUEPRINT_INCLUSIVE_OBJECTIVES_REQUIRED');
  const segments = blueprint.segments ?? [];
  const activities = blueprint.activities ?? [];
  for (const objective of blueprint.objectives) {
    const id = objective.id;
    if (!segments.some(s => maps(s, id) && s.stage === 'concept_explanation' && meaningful(s.text) && hasVisual(s)))
      throw new Error('BLUEPRINT_INCLUSIVE_EXPLANATION_REQUIRED:' + id);
    if (!segments.some(s => maps(s, id) && ['instructor_example', 'demonstration'].includes(s.stage) && meaningful(s.text) && hasVisual(s)))
      throw new Error('BLUEPRINT_INCLUSIVE_WORKED_VISUAL_REQUIRED:' + id);
    const tasks = type => activities.filter(a => maps(a, id) && a.type === type && meaningful(a.prompt) && meaningful(a.feedback));
    const guided = tasks('guided_practice');
    const independent = tasks('independent_practice');
    if (!guided.length || !independent.length || !independent.some(i => guided.every(g => normalize(g.prompt) !== normalize(i.prompt))))
      throw new Error('BLUEPRINT_INCLUSIVE_FRESH_PRACTICE_REQUIRED:' + id);
    for (const type of ['knowledge_check', 'remediation', 'reassessment'])
      if (!tasks(type).length) throw new Error('BLUEPRINT_INCLUSIVE_FEEDBACK_REQUIRED:' + id + ':' + type);
  }
}

/** Deterministic source authoring cannot manufacture a second exercise or
 * worked example from a thin source. Draft reservation is still allowed. */
export function requireSourceTeachingTasks(evidence) {
  if (!meaningful(evidence.exampleEvidence) && !meaningful(evidence.procedureEvidence))
    throw new Error('BLUEPRINT_INCLUSIVE_SOURCE_WORKED_EXAMPLE_REQUIRED');
  const tasks = (evidence.practiceTasks ?? []).filter(t => meaningful(t.prompt) && meaningful(t.feedback));
  const guided = tasks[0];
  const independent = guided && tasks.find(t => normalize(t.prompt) !== normalize(guided.prompt));
  if (!guided || !independent) throw new Error('BLUEPRINT_INCLUSIVE_SOURCE_DISTINCT_TASKS_REQUIRED');
  if (new Set((evidence.questions ?? []).filter(q => meaningful(q.question) && meaningful(q.explanation)).map(q => normalize(q.question))).size < 2)
    throw new Error('BLUEPRINT_INCLUSIVE_SOURCE_CHECKS_AND_FEEDBACK_REQUIRED');
  return { guided, independent };
}
