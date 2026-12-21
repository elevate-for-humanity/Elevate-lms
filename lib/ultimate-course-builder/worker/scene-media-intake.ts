export interface SceneMediaIntake {
  key: string;
  courseId: string;
  competencyId: string;
  lessonId: string | null;
  sceneId: string;
  label: string;
  stage: string;
  visualRequirement: string;
  reason: string;
}

function field(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

// Older Studio requests only persisted the storyboard segment ID.
function describeSegment(sceneId: string) {
  const segment = sceneId.toLowerCase().replace(/^scene:/, '')
    .replace(/^seg(?:ment)?-/, '').replace(/^\d+-/, '').replaceAll('-', '_');
  if (/^demo(nstration)?($|_)/.test(segment)) {
    const suffix = segment.replace(/^demo(nstration)?/, '').replaceAll('_', ' ');
    return { stage: 'demonstration', label: 'Demonstration' + suffix };
  }
  if (/^guided($|_)/.test(segment)) return { stage: 'guided_practice', label: 'Guided practice' };
  if (/^indep(end(ent)?)?($|_)/.test(segment)) return { stage: 'independent_practice', label: 'Independent practice' };
  if (/^mistakes?($|_)/.test(segment)) return { stage: 'mistake_and_correction', label: 'Mistake and correction' };
  const label = segment.replaceAll('_', ' ');
  return { stage: segment, label: label.charAt(0).toUpperCase() + label.slice(1) };
}

/** Recompute identity from the lesson scope. Never trust a client-supplied key
 * or confuse common segment names across two lessons. */
export function sceneMediaIntake(context: unknown): SceneMediaIntake[] {
  if (!context || typeof context !== 'object') return [];
  const input = context as Record<string, unknown>;
  const courseId = field(input.ultimate_course_id);
  const competencyId = field(input.competency_id);
  const lessonId = field(input.canonical_lesson_id) || null;
  if (!courseId || !competencyId || !Array.isArray(input.media_gaps)) return [];
  const rows: SceneMediaIntake[] = [];
  const seen = new Set<string>();
  for (const gap of input.media_gaps) {
    const sceneId = field(gap?.sceneId);
    const visualRequirement = field(gap?.visualRequirement);
    if (!sceneId || !visualRequirement || seen.has(sceneId)) return [];
    seen.add(sceneId);
    const key = [courseId, competencyId, sceneId].map(encodeURIComponent).join('/');
    rows.push({
      key, courseId, competencyId, lessonId, sceneId, ...describeSegment(sceneId),
      visualRequirement, reason: field(gap.reason),
    });
  }
  return rows;
}
