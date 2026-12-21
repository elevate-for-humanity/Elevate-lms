/**
 * lib/course-builder/schema.ts
 * Single source of truth for the course builder pipeline.
 */
import { HVAC_COURSE_ID } from '@/lib/courses/hvac-uuids';
import type {
  LearningExperienceProfile,
  LearningPhase,
  MediaEvidencePolicy,
} from '@/lib/curriculum/learning-experience';
// BARBER_COURSE_ID not imported from @/lib/barber/constants — that module re-exports
// from this file, creating a circular dependency. Use the literal directly here.
const BARBER_COURSE_ID_SCHEMA = '3fb5ce19-1cde-434c-a8c6-f138d7d7aa17';

export type CredentialTarget =
  | 'INTERNAL'
  | 'STATE_BOARD'
  | 'FEDERAL'
  | 'MICROSOFT'
  | 'IC&RC'
  | 'NAADAC'
  | 'CUSTOM'
  | 'DOL_APPRENTICESHIP';
export type LessonType =
  | 'video'
  | 'reading'
  | 'quiz'
  | 'assignment'
  | 'practical'
  | 'checkpoint'
  | 'exam'
  | 'live_session'
  | 'fieldwork'
  | 'observation'
  | 'lesson'
  | 'lab'
  | 'certification';
export type ActivityType =
  | 'video'
  | 'reading'
  | 'worksheet'
  | 'reflection'
  | 'upload'
  | 'checklist'
  | 'quiz'
  | 'observation'
  | 'discussion'
  | 'lab'
  | 'checkpoint'
  | 'practice'
  | 'simulation';
export type RequiredArtifact =
  | 'text'
  | 'video'
  | 'audio'
  | 'checklist'
  | 'document'
  | 'image'
  | 'form';
export type HourCategory =
  | 'didactic'
  | 'practical'
  | 'clinical'
  | 'fieldwork'
  | 'observation'
  | 'supervision'
  | 'self_study'
  | 'exam';
export type AssessmentMethod = 'quiz' | 'lab' | 'exam' | 'observation' | 'assignment';

export type EvidenceType =
  | 'quiz'
  | 'upload'
  | 'video'
  | 'audio'
  | 'checklist'
  | 'observation'
  | 'attestation'
  | 'exam'
  | 'reflection';
export type DeliveryMethod =
  | 'online_async'
  | 'online_live'
  | 'in_person'
  | 'hybrid'
  | 'field_based';

export interface QuizQuestion {
  id: string;
  prompt: string;
  type: 'multiple_choice' | 'true_false' | 'short_answer' | 'scenario';
  options?: string[];
  correctAnswer?: string | string[];
  explanation?: string;
  points?: number;
  domainKey?: string;
  competencyKeys?: string[];
}

export interface CompetencyCheck {
  key: string;
  label: string;
  requiresInstructorSignoff: boolean;
  isCritical: boolean;
  domainKey?: string;
  assessmentMethod?: AssessmentMethod;
  evidenceType?: EvidenceType;
}

export interface UnlockRule {
  type:
    | 'pass_assessment'
    | 'approved_submission'
    | 'complete_previous_module'
    | 'achieve_competency';
  minimumScore?: number;
  competencyKey?: string;
}

export interface FinalExamConfig {
  required: boolean;
  questionCount?: number;
  passingScore?: number;
  timeLimitMinutes?: number;
  domainDistribution?: Record<string, number>;
  competencyKeys?: string[];
}

export interface CertificateRequirements {
  includeHours: boolean;
  includeCompetencies: boolean;
  includeInstructorVerification: boolean;
  includeCompletionDate: boolean;
  includeVerificationUrl: boolean;
  requireAllCriticalCompetencies?: boolean;
}

export interface CertificateEvidence {
  hoursCompleted: number;
  competenciesAchieved: string[];
  criticalCompetenciesAchieved: string[];
  instructorVerified: boolean;
  finalExamScore?: number;
  completionDate: string;
}

export interface InstructorRequirement {
  required: boolean;
  roleTypes?: string[];
  approvalAuthority?: 'lesson' | 'module' | 'program';
  supervisionMethod?: 'live' | 'recorded' | 'document_review' | 'observation';
}

export interface ComplianceDomainRequirement {
  key: string;
  label: string;
  minimumHours?: number;
  minimumLessons?: number;
  required?: boolean;
  weightedExamCoverage?: number;
}

export interface ComplianceRuleSet {
  profileKey: string;
  profileLabel: string;
  credentialTarget: CredentialTarget;
  minimumProgramHours: number;
  requiresFinalExam: boolean;
  requirePassingScoresForAssessments: boolean;
  requireInstructorSignoffForPracticals: boolean;
  requireEvidenceForPracticals: boolean;
  requireDomainMapping: boolean;
  requireCompetencyMapping: boolean;
  requireCertificateVerification: boolean;
  requireHourCategory: boolean;
  requireDeliveryMethod: boolean;
  requireInstructorRequirements: boolean;
  requireFieldworkTracking: boolean;
  requireArtifactRules: boolean;
  requireRetentionPolicy: boolean;
  requiredDomains: ComplianceDomainRequirement[];
}

export interface RegulatoryMetadata {
  complianceProfileKey: string;
  credentialTarget: CredentialTarget;
  governingBody?: string | null;
  governingRegion?: string | null;
  governingStandardVersion?: string | null;
  /** Canonical public source used to establish the standard or exam objectives. */
  standardSourceUrl?: string | null;
  /** Date the source says this version became effective (YYYY-MM-DD). */
  standardEffectiveDate?: string | null;
  /** Prevents generation/publication against retired or superseded standards. */
  standardStatus?: 'active' | 'retired' | 'superseded' | 'draft' | null;
  /** Registry identifier such as microsoft:az-900:2026-07-20. */
  standardRegistryKey?: string | null;
  /** Immutable content fingerprint captured when alignment was approved. */
  standardFingerprint?: string | null;
  retentionPolicyDays?: number | null;
  auditNotes?: string | null;
}

export interface BuilderLesson {
  id?: string;
  slug: string;
  title: string;
  orderIndex: number;
  lessonType: LessonType;
  durationMinutes: number;
  learningObjectives: string[];
  content: Record<string, unknown>;
  renderedHtml?: string | null;
  videoUrl?: string | null;
  videoConfig?: Record<string, unknown> | null;
  quizQuestions?: QuizQuestion[];
  passingScore?: number | null;
  competencyChecks?: CompetencyCheck[];
  instructorNotes?: string | null;
  practicalRequired?: boolean;
  requiredArtifacts?: RequiredArtifact[];
  unlockRule?: UnlockRule;
  activities?: Array<{
    type: ActivityType;
    label: string;
    /** Author-marked required work: drives the publish checklist and no-skip gating. */
    required?: boolean;
    /** For type 'simulation': the lib/simulations/registry module id. */
    simulationId?: string | null;
    config?: Record<string, unknown>;
  }>;
  /** Assignments authored on this lesson. Required ones persist to the assignments table at publish and gate lesson completion. */
  assignments?: BuilderAssignment[];
  isRequired?: boolean;
  aiGenerated?: boolean;
  approved?: boolean;
  locked?: boolean;
  generationStatus?:
    | 'draft'
    | 'structure_seeded'
    | 'content_hydrated'
    | 'assessment_ready'
    | 'verification_ready'
    | 'certificate_ready'
    | 'published';
  domainKey?: string | null;
  hourCategory?: HourCategory | null;
  evidenceType?: EvidenceType | null;
  deliveryMethod?: DeliveryMethod | null;
  requiresInstructorSignoff?: boolean;
  instructorRequirement?: InstructorRequirement | null;
  minimumSeatTimeMinutes?: number | null;
  fieldworkEligible?: boolean;
  /** Universal AI-generated course experience and publication evidence. */
  learningExperience?: {
    profile: LearningExperienceProfile;
    phases: Array<{ phase: LearningPhase; order: number; required: boolean }>;
    mediaPolicy: MediaEvidencePolicy;
  };
}

export interface BuilderModule {
  id?: string;
  slug: string;
  title: string;
  orderIndex: number;
  domainKey: string;
  targetHours: number;
  quizRequired: boolean;
  quizQuestionCount?: number;
  practicalRequired: boolean;
  lessons: BuilderLesson[];
  minimumPassingRate?: number | null;
  supervisedHoursRequired?: number | null;
  fieldworkHoursRequired?: number | null;
}

export interface ProgramBuilderTemplate {
  id?: string;
  programId?: string;
  courseId?: string;
  title: string;
  slug: string;
  credentialTarget: CredentialTarget;
  minimumHours: number;
  requiresFinalExam: boolean;
  finalExam: FinalExamConfig;
  certificateRequirements: CertificateRequirements;
  modules: BuilderModule[];
  status?: 'draft' | 'published';
  regulatory: RegulatoryMetadata;
  /**
   * O*NET-SOC code for the occupation this course trains for (e.g. '39-5011.00'
   * for barbers). Resolved from lib/onet/soc-map.ts when not set explicitly.
   * The government job feed is keyed off this code.
   */
  socCode?: string | null;
  /**
   * CIP code (Classification of Instructional Programs) for the program of
   * study, e.g. '47.0201' for Heating, Air Conditioning, Ventilation and
   * Refrigeration Maintenance. Persisted alongside socCode, following the
   * existing convention (programs.cip_code + courses.metadata.cipCode).
   */
  cipCode?: string | null;
  /** Funding / program types this course is eligible for. */
  funding?: CourseFunding;
  /** Tuition and credential exam fee. Persisted to courses.tuition_cost (numeric dollars). */
  tuition?: CourseTuition | null;
  /** Workbook that ships with this course (a digital_workbooks row, linked through the program). */
  workbook?: CourseWorkbookRef | null;
  /**
   * True when the trade involves machine/equipment work. Every program's
   * publish checklist now checks simulation and interactive 3D practice;
   * this flag retains the program's equipment-work classification.
   */
  handsOnTrade?: boolean;
  /**
   * Government job-feed evidence (O*NET, CareerOneStop, USAJobs, BLS),
   * fetched at build time and stored on the course — not prompt-only.
   * Null until the feed has been attached by attachJobFeedEvidence().
   */
  workforceEvidence?: JobFeedEvidence | null;
}

/**
 * Funding / program types a course is eligible for. These mirror the
 * funding flags on ProgramSchema (lib/programs/program-schema.ts).
 *
 * JAG is Jobs for America's Graduates, listed as a funding source in
 * public/docs/PROGRAM_HOLDER_ONBOARDING_PACKET.md alongside WIOA, WRG,
 * Apprenticeship, Employer-Sponsored and Private Pay. It is a funding /
 * program type only — there is no JAG API or feed in the repo, so nothing
 * here fetches JAG data.
 */
export interface CourseFunding {
  wioaEligible?: boolean;
  wrgEligible?: boolean;
  wexEligible?: boolean;
  etplApproved?: boolean;
  /** Jobs for America's Graduates. Funding/program type only, not a feed. */
  jagEligible?: boolean;
  fundingNotes?: string;
}

/**
 * An assignment authored on a lesson in the builder. At publish, required
 * assignments are written to the assignments table (lesson_id-linked) and
 * the LMS no-skip gate requires a learner submission before the lesson can
 * be marked complete. Optional assignments travel with the lesson content.
 */
export interface BuilderAssignment {
  title: string;
  instructions?: string;
  /** Required assignments gate lesson completion (no-skip). */
  required: boolean;
  maxPoints?: number | null;
  submissionType?: 'text' | 'file' | 'link' | 'mixed';
}

/** Tuition / fee alignment for a course. Amounts are dollars (courses.tuition_cost is numeric). */
export interface CourseTuition {
  /** Full tuition in dollars. */
  costDollars?: number | null;
  /** Credential exam fee in dollars, when one applies. */
  examFeeDollars?: number | null;
  /** Explicitly free — satisfies the publish tuition requirement at $0. */
  isFree?: boolean;
  notes?: string;
}

/** Reference to the workbook (digital_workbooks) that ships with a course. */
export interface CourseWorkbookRef {
  /** digital_workbooks.id */
  workbookId: string;
  /** digital_workbooks.slug, kept for display and lookup resilience. */
  slug?: string | null;
  title?: string | null;
}

/**
 * Government JOB FEED evidence stored on a course. This is the job feed:
 * O*NET occupations, CareerOneStop job postings (/v1/jobsearch), USAJobs
 * federal listings, and BLS wages/projections — all keyed by SOC code.
 * Built by lib/course-builder/workforce-evidence.ts from the live feeds
 * (via loadIndustryStandards + fetchUsaJobs + buildCourseEvidenceContext)
 * and persisted on the course; it is never prompt-only text.
 */
export interface JobFeedEvidence {
  socCode: string;
  occupationTitle: string;
  onet: {
    description: string;
    tasks: string[];
    skills: string[];
    knowledge: string[];
    technologySkills: string[];
  } | null;
  careerOneStop: {
    jobPostingsCount: number | null;
    location: string | null;
    certifications: Array<{ name: string; organization: string }>;
  } | null;
  usaJobs: {
    count: number;
    listings: Array<{
      title: string;
      organization: string | null;
      location: string | null;
      salaryRange: string | null;
      applicationUrl: string | null;
    }>;
  };
  bls: {
    medianAnnualWage: number | null;
    entryWage: number | null;
    experiencedWage: number | null;
    projectedGrowthPct: number | null;
    projectedGrowthCat: string | null;
    projectedOpenings: number | null;
    typicalEducation: string | null;
  } | null;
  /** Feed sources that actually returned data, e.g. 'US-DOL-O*NET'. */
  sources: string[];
  fetchedAt: string;
  warnings: string[];
}

// Legacy aliases — pipeline.ts / compiler.ts / validate.ts import these names.
// BuilderLesson / BuilderModule are the canonical interfaces; CourseLesson /
// CourseModule are the names used throughout the pipeline layer.
//
// content is overridden from Record<string,unknown> to string because the
// pipeline stores rendered HTML in course_lessons.content (text column).
export type CourseLesson = Omit<
  BuilderLesson,
  'content' | 'quizQuestions' | 'orderIndex' | 'lessonType'
> & {
  type: LessonType;
  order: number;
  orderIndex?: number;
  lessonType?: LessonType;
  description?: string;
  content?: string;
  partnerExamCode?: string;
  quizQuestions?: Array<{
    id?: string;
    question: string;
    options: string[];
    correctAnswer: number;
    explanation?: string;
  }>;
};

export type CourseModule = Omit<BuilderModule, 'lessons'> & {
  order: number;
  lessons: CourseLesson[];
};

export type CourseTemplate = Omit<ProgramBuilderTemplate, 'modules'> & {
  programSlug: string;
  courseSlug: string;
  description?: string;
  modules: CourseModule[];
};

export const ASSESSED_LESSON_TYPES: LessonType[] = ['quiz', 'checkpoint', 'exam'];
export const CONTENT_LESSON_TYPES: LessonType[] = [
  'video',
  'reading',
  'lesson',
  'practical',
  'lab',
  'assignment',
  'checkpoint',
];
export const PRACTICAL_LESSON_TYPES: LessonType[] = [
  'practical',
  'lab',
  'assignment',
  'fieldwork',
  'observation',
];

export const DEFAULT_ACTIVITIES: Record<string, ActivityType[]> = {
  video: ['video', 'reading'],
  reading: ['reading'],
  lesson: ['video', 'reading'],
  quiz: ['quiz'],
  checkpoint: ['reading', 'quiz'],
  exam: ['quiz'],
  practical: ['reading', 'checklist', 'observation'],
  lab: ['reading', 'checklist', 'observation'],
  assignment: ['reading', 'upload'],
  live_session: ['video'],
  certification: ['reading'],
  fieldwork: ['checklist', 'observation'],
  observation: ['checklist', 'observation'],
};

/**
 * Static fallback map — used ONLY when the DB is unavailable (for example build
 * time or scripts without a DB client). Runtime resolution goes through
 * lib/course-builder/program-resolver.ts and canonical program/course links.
 *
 * Do not add new entries here. Register new program/course relationships through
 * the canonical Course Builder root action instead of adding another HTTP route.
 *
 * @deprecated Use resolveCourseIdFromDb() from program-resolver.ts at runtime.
 */
const _STATIC_COURSE_FALLBACK: Record<string, string> = {
  'barber-apprenticeship': BARBER_COURSE_ID_SCHEMA,
  'hvac-technician': HVAC_COURSE_ID,
};

/** @deprecated Runtime code must use resolveCourseIdFromDb() from program-resolver.ts */
export function resolveCourseId(programSlug: string): string | null {
  return _STATIC_COURSE_FALLBACK[programSlug] ?? null;
}
