import type { CredentialBlueprint, BlueprintLessonRef, BlueprintQuizQuestion } from './types';
import automotive from './automotive-technician.json';
import diesel from './diesel-mechanic.json';

type Unit = {
  slug: string;
  title: string;
  module: number;
  html: string;
  objectives: string[];
  lab: string;
  terms: { term: string; definition: string }[];
  questions: { question: string; options: string[]; correctAnswer: number; explanation: string }[];
};

// The source goes through the standard Course Builder, media review and publication gates.
// A practice score never issues an ASE credential or substitutes for supervised work.
function tradeCourse(
  programSlug: string,
  title: string,
  code: string,
  units: Unit[],
  domains: string[],
): CredentialBlueprint {
  const bank: BlueprintQuizQuestion[] = [];
  const modules = domains.map((name, index) => {
    const orderIndex = index + 1;
    const domainKey = programSlug + '-unit-' + orderIndex;
    const topics = units.filter((u) => u.module === orderIndex);
    const last = orderIndex === domains.length;
    const lessons: BlueprintLessonRef[] = topics.map((u, i) => {
      const questions = u.questions.map((q, k) => ({
        ...q,
        type: 'multiple_choice',
        id: u.slug + '-q' + (k + 1),
        domainKey,
        competencyKeys: [u.slug],
      }));
      bank.push(...questions);
      return {
        slug: u.slug,
        title: u.title,
        domainKey,
        order: i + 1,
        objective: u.objectives[0],
        learningObjectives: u.objectives,
        competencyKeys: [u.slug],
        quizQuestions: questions,
        passingScore: 70,
        instructorNotes: u.lab,
        competencyChecks: [
          { key: u.slug, label: u.title, description: u.lab, requiresInstructorSignoff: true },
        ],
        content: JSON.stringify({
          html: u.html + '<h2>Supervised practice</h2><p>' + u.lab + '</p>',
          key_terms: u.terms,
        }),
      };
    });
    const body = topics.map((u) => '<h2>' + u.title + '</h2><p>' + u.lab + '</p>').join('');
    const terms = topics.flatMap((u) => u.terms);
    const objectives = topics.flatMap((u) => u.objectives);
    const skills = topics.map((u) => u.slug);
    const practice = lessons.flatMap((l) => l.quizQuestions ?? []);
    lessons.push({
      slug: domainKey + '-lab',
      title: name + ' workshop',
      order: lessons.length + 1,
      domainKey,
      learningObjectives: objectives,
      objective: objectives[0],
      competencyKeys: skills,
      practicalRequired: true,
      requiresVerification: true,
      requiresInstructorSignoff: true,
      evidenceType: 'observation',
      content: JSON.stringify({
        html:
          body +
          '<h2>Instructor review</h2><p>Submit the completed records for each station. Have the instructor observe your work, record corrections and sign each demonstrated skill. Repeat any task that lacks supporting evidence.</p>',
        key_terms: terms,
      }),
      competencyChecks: topics.map((u) => ({
        key: u.slug,
        label: u.title,
        description: u.lab,
        requiresInstructorSignoff: true,
      })),
      quizQuestions: practice,
      passingScore: 70,
    });
    const questions = last ? [...bank] : practice;
    lessons.push({
      slug: domainKey + (last ? '-final-exam' : '-quiz'),
      title: last ? title + ' cumulative practice exam' : name + ' knowledge review',
      order: lessons.length + 1,
      domainKey,
      learningObjectives: objectives,
      objective: objectives[0],
      competencyKeys: last ? units.map((u) => u.slug) : skills,
      content: JSON.stringify({ html: topics.map((u) => u.html).join(''), key_terms: terms }),
      quizQuestions: questions,
      passingScore: 70,
    });
    return {
      slug: 'unit-' + orderIndex,
      title: name,
      orderIndex,
      domainKey,
      lessons,
      minLessons: lessons.length,
      maxLessons: lessons.length,
      quizRequired: true,
      practicalRequired: true,
      isCritical: false,
      competencies: topics.map((u) => ({
        competencyKey: u.slug,
        isCritical: false,
        minimumTouchpoints: 2,
        domainKey,
        assessmentMethod: 'observation' as const,
        requiresInstructorSignoff: true,
      })),
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: topics.length },
        { lessonType: 'lab', requiredCount: 1 },
        { lessonType: last ? 'exam' : 'quiz', requiredCount: 1 },
      ],
    };
  });
  return {
    id: programSlug + '-v1',
    programSlug,
    title,
    credentialSlug: programSlug + '-exam-preparation',
    credentialTitle: title + ' — ASE exam preparation',
    credentialCode: code,
    state: 'IN',
    version: '1',
    status: 'active',
    expectedModuleCount: modules.length,
    expectedLessonCount: modules.reduce((n, m) => n + m.lessons.length, 0),
    modules,
    assessmentRules: [
      {
        assessmentType: 'module',
        scope: 'all',
        minQuestions: 3,
        maxQuestions: 12,
        passingThreshold: 0.7,
      },
      {
        assessmentType: 'final',
        scope: 'all',
        minQuestions: 25,
        maxQuestions: bank.length,
        passingThreshold: 0.7,
      },
    ],
    generationRules: {
      generatorMode: 'fixed',
      requiresFinalExam: true,
      requirePracticalEvidence: true,
      passingScore: 70,
    },
    finalExam: { questionCount: bank.length, passingScore: 70 },
  };
}
export const automotiveBlueprint = tradeCourse(
  'automotive-technician',
  'Automotive Technician',
  'AUTO-PREP',
  automotive,
  [
    'Shop orientation and engine maintenance',
    'Brakes, ABS, steering and suspension',
    'Electrical diagnostics and vehicle technology',
    'Climate systems, service estimates and capstone',
  ],
);
export const dieselBlueprint = tradeCourse(
  'diesel-mechanic',
  'Diesel Mechanic',
  'DIESEL-PREP',
  diesel,
  [
    'Diesel engines and maintenance',
    'Fuel systems',
    'Electrical systems',
    'Drivetrain and brakes',
    'Safety and career preparation',
  ],
);
