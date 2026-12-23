import { inheritCourseProductionPolicy } from './production-policy.mjs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { UltimateAppendixAStandardsSource } from '../credential/appendix-a-source';
import { registeredInstructionalSources } from '../credential/registered-instructional-sources';
import { getRegisteredProgramStandardByProfileId } from '@/lib/apprenticeship/registered-program-contract';
import type { UltimateCredentialProfile } from './types';
import { classifyCompetency } from '../instructional/competency-classification.mjs';
import { bindAuthoredLessonPreservation } from '../instructional/authored-experience';

type CompetencyRow = {
  competency_key?: string | null;
  category?: string | null;
  source_label?: string | null;
  description?: string | null;
};

function competencyType(row: CompetencyRow, regulated: boolean) {
  if (!regulated) return classifyCompetency(row.category || row.source_label).type;
  const value = `${row.category ?? ''} ${row.source_label ?? ''}`;
  if (/trim|clean|covering|cut|shav|sanit|disinfect|chemical|color/i.test(value)) {
    return 'practical_skill' as const;
  }
  if (/discuss|recommend|consult|select|decide/i.test(value)) return 'decision' as const;
  return 'knowledge' as const;
}

export async function hydrateUltimateProfileSources(
  db: SupabaseClient,
  courseId: string,
  profile: UltimateCredentialProfile,
): Promise<UltimateCredentialProfile> {
  // An explicitly selected owner reference is durable course data. Loading or
  // resuming a course must never silently discard its approved presentation.
  const registeredContract = getRegisteredProgramStandardByProfileId(profile.id);
  // Teaching modality does not waive the registered mentor performance requirement.
  if (registeredContract) {
    const authority = new Map(registeredContract.standard.competencies.map(c => [c.id, c]));
    profile = {...profile, competencies: profile.competencies.map(c => {
      const standard = authority.get(c.id);
      return standard ? {...c, type: competencyType({category:standard.category}, true)} : c;
    })};
  }
  const registeredSources = registeredContract
    ? registeredInstructionalSources(registeredContract.canonicalProgramSlug)
    : [];
  if ((profile as any).sourcePolicy === 'frozen-reference-v1') return profile;
  const { data: lessons, error } = await db
    .from('course_lessons')
    .select('id,slug,title,learning_objectives,content,content_json,approved,is_published,status')
    .eq('course_id', courseId)
    .order('order_index');
  if (error) throw error;

  if ((lessons ?? []).some((lesson: any) => typeof lesson.content_json?.authoredLessonId === 'string')) {
    const authored = await db.from('course_lessons')
      .select('id,content,content_json,quiz_questions,rendered_html,learning_objectives,duration_minutes,passing_score')
      .eq('course_id', courseId)
      .order('order_index');
    if (authored.error) throw authored.error;
    profile = bindAuthoredLessonPreservation(profile, authored.data ?? []);
  }

  const competencyIds = new Set(profile.competencies.map((competency) => competency.id));
  const canonicalSources = (lessons ?? [])
    .flatMap((lesson: any) => {
      // Preserve the exact competency identifier used by the instructional
      // generator. A canonical UUID, slug, and content_json key may differ.
      // The saved canonical map is authoritative when legacy slugs differ from
      // competency identifiers. Reuse only that exact lesson association.
      const mappedCompetencies = Object.entries(
        (profile as UltimateCredentialProfile & {canonicalLessonIds?: Record<string,string>}).canonicalLessonIds ?? {},
      ).filter(([competencyId, canonicalId]) =>
        competencyIds.has(competencyId) && canonicalId === lesson.id,
      ).map(([competencyId]) => competencyId);
      const keys = [lesson.id, lesson.slug, lesson.content_json?.competencyId, ...mappedCompetencies]
        .filter((key): key is string => typeof key === 'string' && competencyIds.has(key));
      if (!keys.length) return [];
      // Only approved authored drafts or the canonical published lesson may
      // supply instructional material. An arbitrary unapproved draft must not
      // silently become "Authorized course content" on a worker resume.
      // Course-defined builds are the exception that keeps the factory able
      // to author its own shells: buildCourseProfile derives their
      // competencies from these exact lessons, so a competency-matched lesson
      // is the build's own curriculum skeleton, not an arbitrary draft.
      // Without this, every course-defined shell build strands at
      // learning_objectives with
      // ULTIMATE_AUTHORED_BLUEPRINT_OR_INSTRUCTIONAL_SOURCES_REQUIRED.
      // Registered-standard profiles keep the approved-only rule above.
      const sourceApproved = lesson.approved === true ||
        (lesson.is_published === true && lesson.status === 'published') ||
        profile.authority === 'course-defined';
      if (!sourceApproved) return [];
      const objectives = Array.isArray(lesson.learning_objectives)
        ? lesson.learning_objectives.filter(Boolean).join('; ') : '';
      // The source reader consumes a JSON envelope. Plain authored text must
      // enter that same schema instead of becoming invalid transport on resume.
      // Historical repair evidence remains stored, but must not become a
      // competing teaching source after the current lesson has been corrected.
      const currentContent = lesson.content && typeof lesson.content === 'object'
        ? Object.fromEntries(Object.entries(lesson.content).filter(([key]) =>
          !['production_content_repairs', 'previous_sanitation_html'].includes(key)))
        : lesson.content;
      const content = typeof currentContent === 'string'
        ? (currentContent.trim() ? JSON.stringify({html:currentContent}) : '')
        : currentContent ? JSON.stringify(currentContent) : '';
      // Titles and objectives alone are not an authorized teaching source.
      if (!content.trim()) return [];
      const text = [lesson.title ? `Lesson: ${lesson.title}` : '',
        objectives ? `Learning objectives: ${objectives}` : '',
        `Authorized course content: ${content}`].filter(Boolean).join('\\n');
      return [...new Set(keys)].map(key => ({ id: `course-lesson:${key}`, text }));
    });
  if (!canonicalSources.length && !registeredSources.length) return profile;
  const sources = new Map(registeredSources.map((source) => [source.id, source]));
  for (const source of profile.instructionalSources ?? []) sources.set(source.id, source);
  for (const source of canonicalSources) sources.set(source.id, source);
  return {
    ...profile,
    sourceDocuments: profile.sourceDocuments.length
      ? profile.sourceDocuments
      : [...registeredSources, ...canonicalSources].map((source) => source.id),
    instructionalSources: [...sources.values()],
  };
}

async function buildCourseProfile(
  db: SupabaseClient,
  input: {
    courseId: string;
    programSlug: string;
    title: string;
    topic?: string;
    audience?: string;
    state?: string;
  },
) {
  const registeredSource = new UltimateAppendixAStandardsSource();
  if (registeredSource.supports({ programSlug: input.programSlug })) {
    const profile = await registeredSource.load({ programSlug: input.programSlug });
    return hydrateUltimateProfileSources(db, input.courseId, {
      ...profile,
      title: input.title,
      audience: input.audience?.trim() || undefined,
      parallelAutopilot: 'three-role-v1',
    });
  }

  const { data: standard, error: standardError } = await db
    .from('apprenticeship_standard_versions')
    .select('*')
    .eq('program_slug', input.programSlug)
    .eq('is_active', true)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (standardError) throw standardError;

  let competencyRows: CompetencyRow[] = [];
  if (standard) {
    const competencyResult = await db
      .from('apprenticeship_standard_competencies')
      .select('competency_key,category,source_label,description')
      .eq('standard_key', standard.standard_key)
      .eq('is_required', true)
      .order('display_order');
    if (competencyResult.error) throw competencyResult.error;
    competencyRows = competencyResult.data ?? [];
  }

  if (!competencyRows.length) {
    const { data: lessons, error: lessonError } = await db
      .from('course_lessons')
      .select('id,title,learning_objectives')
      .eq('course_id', input.courseId)
      .or('content_json->>sourceOnly.is.null,content_json->>sourceOnly.neq.true')
      .order('order_index');
    if (lessonError) throw lessonError;
    competencyRows = (lessons ?? []).map((lesson, index) => ({
      competency_key: lesson.id,
      category: lesson.title || `Lesson ${index + 1}`,
      source_label: lesson.title || `Lesson ${index + 1}`,
      description:
        Array.isArray(lesson.learning_objectives) && lesson.learning_objectives.length
          ? lesson.learning_objectives.join('; ')
          : `Teach and verify ${lesson.title || `lesson ${index + 1}`}.`,
    }));
  }

  if (!competencyRows.length) {
    competencyRows = [
      {
        competency_key: `course-${input.courseId}`,
        category: input.title,
        source_label: input.title,
        description:
          input.topic?.trim() ||
          `Build complete learner-ready instruction, practice, assessment, media, accessibility, QA, and release evidence for ${input.title}.`,
      },
    ];
  }

  return hydrateUltimateProfileSources(db, input.courseId, {
    id: standard?.standard_key ?? `course:${input.courseId}`,
    parallelAutopilot: 'three-role-v1',
    title: input.title,
    authority: standard?.source_authority ?? 'course-defined',
    jurisdiction: input.state?.trim() || standard?.state || 'IN',
    standardVersion: String(
      standard?.revision_date || standard?.registration_date || 'course-defined',
    ),
    effectiveDate: standard?.revision_date || standard?.registration_date || undefined,
    sourceDocuments: standard
      ? ['DOL Appendix A Work Process Schedule', 'Related Instruction Outline']
      : [],
    socCodes: standard?.onet_soc_code ? [standard.onet_soc_code] : [],
    trainingRequirements: {
      instructionalHours: standard?.related_instruction_hours || undefined,
    },
    audience: input.audience?.trim() || undefined,
    competencies: competencyRows.map((row, index) => ({
      id: row.competency_key || `competency-${index + 1}`,
      title: row.category || row.source_label || `Competency ${index + 1}`,
      description: row.description || row.source_label || `Demonstrate competency ${index + 1}`,
      type: competencyType(row, Boolean(standard)),
      authorityRequirementIds: standard && row.competency_key ? [row.competency_key] : [],
      requiresDemonstration: Boolean(standard) || classifyCompetency(row.category || row.source_label).requiresDemonstration,
      requiresPracticalEvidence: Boolean(standard) || classifyCompetency(row.category || row.source_label).requiresPracticalEvidence,
      criticalSafetyCompetency: classifyCompetency(row.category || row.source_label).criticalSafetyCompetency ||
        Boolean(standard && /clean|sanit|disinfect|protective|safety/i.test(`${row.category ?? ''} ${row.description ?? ''}`)),
    })),
  });
}

/** New builds inherit shared production fixes; hydration never edits a locked saved contract. */
export async function buildUltimateProfile(db: SupabaseClient, input: Parameters<typeof buildCourseProfile>[1]) {
  return inheritCourseProductionPolicy(await buildCourseProfile(db, input)) as UltimateCredentialProfile;
}
