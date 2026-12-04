const ASSESSMENT = /(^|[\s_-])(quiz|exam|assessment|checkpoint|test)([\s_-]|$)/i;
const order = value => typeof value === 'number' && Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;

export function isHvacTeachingLesson(lesson, excludedLessonIds) {
  return lesson?.is_published === true &&
    !excludedLessonIds.has(lesson.id) &&
    !ASSESSMENT.test(lesson.lesson_type ?? '');
}

export function orderHvacTeachingLessons(modules, lessons, excludedLessonIds) {
  const publishedModules = new Map(modules.filter(module => module.is_published === true)
    .map(module => [module.id, order(module.order_index)]));
  return lessons.filter(lesson => publishedModules.has(lesson.module_id) && isHvacTeachingLesson(lesson, excludedLessonIds))
    .sort((a, b) => publishedModules.get(a.module_id) - publishedModules.get(b.module_id) ||
      order(a.order_index) - order(b.order_index) || a.id.localeCompare(b.id));
}
