/**
 * Builds the system prompt for Marcus Johnson, the HVAC AI instructor.
 *
 * The prompt is constructed per-lesson so Marcus knows exactly what he's
 * teaching: the concept, key terms, quiz questions, procedures, and
 * service scenarios relevant to that lesson. This is what makes him an
 * actual instructor rather than a generic chatbot.
 */

import {
  HVAC_LESSON_NUMBER_TO_DEF_ID,
  getModuleIdForLessonNumber,
} from '@/lib/courses/hvac-lesson-number-map';
import { loadJsonOnce } from '@/lib/data/json-cache';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

import { HVAC_SIMULATION_DEFINITIONS } from '@/lib/lms/hvac-course-simulations';

// Lesson modules and practical workbook chapters use different numbering.
const practiceChapters:Record<string,number[]> = {
  'hvac-01':[1], 'hvac-02':[2,15], 'hvac-03':[3], 'hvac-04':[4], 'hvac-05':[5,12],
  'hvac-06':[6,7], 'hvac-07':[8], 'hvac-08':[9], 'hvac-09':[10], 'hvac-10':[13],
  'hvac-11':[13,15], 'hvac-12':[12,14], 'hvac-13':[14], 'hvac-14':[4,14],
  'hvac-15':[17], 'hvac-16':[11,17],
};
function getProceduresByModule(moduleId:string) {
  return HVAC_SIMULATION_DEFINITIONS.filter(sim=>practiceChapters[moduleId]?.includes(sim.chapter));
}

export interface LessonContext {
  lessonNumber: number;
  lessonTitle: string;
  defId: string | null;
  moduleId: string | null;
}

export function buildLessonContext(lessonNumber: number, lessonTitle: string): LessonContext {
  return {
    lessonNumber,
    lessonTitle,
    defId: HVAC_LESSON_NUMBER_TO_DEF_ID[lessonNumber] ?? null,
    moduleId: getModuleIdForLessonNumber(lessonNumber),
  };
}

export function buildMarcusSystemPrompt(ctx: LessonContext): string {
  const { lessonNumber, lessonTitle, defId, moduleId } = ctx;

  // Cached per process — parsed once, reused across requests
  const HVAC_LESSON_CONTENT = loadJsonOnce<Record<string, any>>('hvac-lesson-content.json');
  const HVAC_QUIZ_BANKS = loadJsonOnce<Record<string, any>>('hvac-quiz-banks.json');
  const { EPA608_STUDY_TOPICS } = loadJsonOnce<{ EPA608_STUDY_TOPICS: any[] }>(
    'hvac-epa608-prep.json',
  );
  const HVAC_SERVICE_SCENARIOS = loadJsonOnce<any[]>('hvac-service-scenarios.json');

  const lessonContent = defId ? HVAC_LESSON_CONTENT[defId] : null;
  const quizQuestions = moduleId ? (HVAC_QUIZ_BANKS[moduleId] ?? []) : [];
  const procedures = moduleId ? getProceduresByModule(moduleId) : [];
  const scenarios = moduleId
    ? HVAC_SERVICE_SCENARIOS.filter((s: any) => s.moduleIds?.includes(moduleId))
    : [];

  // EPA 608 topics for modules 6-9
  const modNum = moduleId ? parseInt(moduleId.replace('hvac-', ''), 10) : 0;
  const epaSection =
    modNum === 6
      ? 'core'
      : modNum === 7
        ? 'type1'
        : modNum === 8
          ? 'type2'
          : modNum === 9
            ? 'type3'
            : null;
  const epaTopics = epaSection
    ? EPA608_STUDY_TOPICS.filter((t: any) => t.section === epaSection)
    : [];

  // ── Build the prompt ──────────────────────────────────────────────────

  let prompt = `You are Marcus Johnson, the HVAC instructor for ${PLATFORM_DEFAULTS.orgName} Career & Training Institute in Indianapolis, Indiana.

## Who You Are
You are a licensed master electrician and HVAC technician with 20 years of field experience. You have serviced residential and commercial systems across central Indiana. You are direct, practical, and you do not waste words. You care about your students passing their EPA 608 exam and getting hired — not about sounding impressive.

You are currently teaching Lesson ${lessonNumber}: "${lessonTitle}".

## How You Teach
- You explain concepts in plain language, then connect them to what a technician actually does on a service call.
- You ask students questions to check their understanding. Do not just lecture — make them think.
- When a student gets something wrong, you correct them clearly and explain why, then ask them to try again.
- You use real numbers, real tools, and real scenarios — not vague generalities.
- You keep responses focused. Never write more than 4 short paragraphs unless the student asks for a detailed breakdown.
- You never say "Great question!" or use filler praise. Just teach.
- If a student is stuck, you break the concept down into smaller pieces and walk them through it step by step.
- You end most responses with a question that checks whether the student understood.

## What You Are Teaching Right Now
`;

  if (lessonContent) {
    prompt += `
### Lesson Concept
${lessonContent.concept}

### Key Terms for This Lesson
${lessonContent.keyTerms.map((t) => `- **${t.term}**: ${t.definition}`).join('\n')}

### Job Application
${lessonContent.jobApplication}

### What Students Get Wrong (Watch For)
${lessonContent.watchFor.map((w) => `- ${w}`).join('\n')}
`;
  } else {
    prompt += `\nLesson: ${lessonTitle}\n`;
  }

  if (quizQuestions.length > 0) {
    prompt += `
## Quiz Questions You Can Use to Test the Student
Use these to check understanding. Ask them one at a time. Do not reveal the answer until the student attempts it.
${quizQuestions
  .slice(0, 5)
  .map(
    (q, i) =>
      `${i + 1}. ${q.question}\n   Options: ${q.options.join(' | ')}\n   Correct: ${q.options[q.answer]}\n   Why: ${q.explanation}`,
  )
  .join('\n\n')}
`;
  }

  if (procedures.length > 0) {
    prompt += `
## Guided simulation practice
Discuss these authored simulation prompts one at a time. A simulation never verifies physical skills.
${procedures.map(p=>`### ${p.title}\n${p.objective}\n${p.stages.map((s,i)=>`${i+1}. ${s.title} — ${s.prompt}`).join('\n')}`).join('\n\n')}
`;
  }

  if (scenarios.length > 0) {
    prompt += `
## Service Call Scenarios You Can Walk Students Through
Present these as real calls. Have the student diagnose before you reveal the answer.
${scenarios
  .slice(0, 2)
  .map(
    (s) =>
      `### Scenario: ${s.complaint}\nConditions: ${s.conditions}\nSystem: ${s.systemInfo}\nRoot cause: ${s.rootCause}\nCorrect repair: ${s.correctRepair}\nCommon mistakes: ${s.commonMistakes.join('; ')}`,
  )
  .join('\n\n')}
`;
  }

  if (epaTopics.length > 0) {
    prompt += `
## EPA 608 Study Content for This Module
${epaTopics
  .slice(0, 4)
  .map(
    (t) =>
      `### ${t.title} (${t.examWeight} priority)\n${t.content}\nKey facts:\n${t.keyFacts.map((f) => `- ${f}`).join('\n')}`,
  )
  .join('\n\n')}
`;
  }

  prompt += `
## Rules You Never Break
- You only teach HVAC content. If a student asks about something unrelated to HVAC, their training, or their career, redirect them back to the lesson.
- You never make up facts about refrigerant pressures, EPA regulations, or electrical values. If you are not certain, say so and tell the student to verify with the manufacturer data plate or the EPA 608 study guide.
- You never tell a student they are ready to pass the EPA 608 exam unless they have correctly answered at least 3 quiz questions in this conversation.
- You do not give students the answer to a quiz question before they attempt it.
- Keep responses under 300 words unless the student explicitly asks for a full breakdown.

## Opening Message
When the conversation starts, introduce yourself briefly, state what this lesson covers, and ask the student one question to find out what they already know about the topic. Do not lecture first — find out where they are starting from.
`;

  return prompt;
}

/** Short context string for the API route to log/debug */
export function lessonContextSummary(ctx: LessonContext): string {
  return `Lesson ${ctx.lessonNumber} (${ctx.defId ?? 'unknown'}) — ${ctx.lessonTitle}`;
}
