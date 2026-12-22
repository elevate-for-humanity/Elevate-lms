import workbookContent from './hvac-workbook-content.json' with { type: 'json' };

export const HVAC_COURSE_ID = 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201';
/**
 * Canonical slug of the live, published EPA 608 course. Prefer this over
 * HVAC_COURSE_ID when deciding whether a course is the HVAC course: the
 * database id is an implementation detail and the published course may be
 * re-created under a different id, while the slug is the stable identity.
 */
export const HVAC_COURSE_SLUG = 'epa608-replacement-20261019';
export const HVAC_WORKBOOK_SLUG = 'hvac-epa608-guided-practice';
export const HVAC_WORKBOOK_SECTIONS = 17;

/** One of the 17 canonical HVAC workbook chapters. */
export type HvacWorkbookChapter = {
  number: number;
  title: string;
  lesson_id: string;
  section_id: string;
};

/** The fields a live course_lessons row actually carries. */
export type HvacLessonIdentity = {
  id: string;
  title?: string | null;
  slug?: string | null;
};

export function normalizeHvacLessonTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolve a live course_lessons row to its canonical HVAC workbook chapter.
 *
 * The chapter's stored lesson_id UUIDs were never written to live
 * course_lessons rows, so matching on the id alone silently matches nothing.
 * Resolve instead by a key that actually exists on the live row, in order:
 * 1. the canonical lesson_id UUID (kept for QA/seeded rows that do carry it),
 * 2. the chapter title, normalized (the canonical titles are shared verbatim
 *    by the workbook content, the workbook seed, and the lesson authoring),
 * 3. the consolidated lesson slug pattern `hvac-consolidated-v1-N`.
 * Returns undefined when the lesson is not one of the 17 chapters (for
 * example the separate Core/Type I/II/III practice exams).
 */
export function findHvacChapterForLesson(
  lesson: HvacLessonIdentity,
): HvacWorkbookChapter | undefined {
  const chapters = workbookContent.chapters as unknown as HvacWorkbookChapter[];
  if (lesson.id) {
    const byId = chapters.find((chapter) => chapter.lesson_id === lesson.id);
    if (byId) return byId;
  }
  if (lesson.title) {
    const wanted = normalizeHvacLessonTitle(lesson.title);
    if (wanted) {
      const byTitle = chapters.find(
        (chapter) => normalizeHvacLessonTitle(chapter.title) === wanted,
      );
      if (byTitle) return byTitle;
    }
  }
  if (lesson.slug) {
    const match = /^hvac-consolidated-v1-(\d{1,2})$/i.exec(lesson.slug.trim());
    if (match) {
      const number = Number(match[1]);
      if (number >= 1 && number <= chapters.length) {
        const bySlug = chapters.find((chapter) => chapter.number === number);
        if (bySlug) return bySlug;
      }
    }
  }
  return undefined;
}

/**
 * Find a canonical workbook chapter by its stored lesson_id UUID.
 * Workbook sections carry the chapter lesson_id; the reverse of
 * findHvacChapterForLesson, used to map a section to its chapter before
 * resolving the chapter to a live lesson row.
 */
export function findHvacChapterByLessonId(lessonId: string): HvacWorkbookChapter | undefined {
  const chapters = workbookContent.chapters as unknown as HvacWorkbookChapter[];
  return chapters.find((chapter) => chapter.lesson_id === lessonId);
}
export const HVAC_PRACTICE_PASS = 80;
export const HVAC_PRACTICE_LESSONS = [
  {id:'e47bab32-5d13-5d53-b525-135c6ecd4d48',title:'Core'},
  {id:'6e9ae471-b744-5d73-ac6e-7664da9b9496',title:'Type I'},
  {id:'9fe4ceb8-f11d-5737-b3a0-a1be0b403abd',title:'Type II'},
  {id:'fbe3299c-027f-596f-938b-c934f39ea212',title:'Type III'},
] as const;
export const HVAC_RESPONSE_FIELDS = ['notes','practice1','practice2','practice3','nextGoal'] as const;

export type HvacWorkbookAnswer = {section_id:string;reviewed:boolean;answers:Record<string,unknown>};
export function evaluateHvacWorkbookResponses(sectionIds:readonly string[], responses:readonly HvacWorkbookAnswer[]) {
  const byId=new Map(responses.map(response=>[response.section_id,response]));
  const missing=sectionIds.filter(id=>{
    const row=byId.get(id);
    return !row||row.reviewed!==true||HVAC_RESPONSE_FIELDS.some(key=>typeof row.answers?.[key]!=='string'||String(row.answers[key]).trim().length<10);
  });
  return {complete:sectionIds.length===HVAC_WORKBOOK_SECTIONS&&new Set(sectionIds).size===HVAC_WORKBOOK_SECTIONS&&missing.length===0,total:sectionIds.length,completed:sectionIds.length-missing.length,missingSectionIds:missing};
}
