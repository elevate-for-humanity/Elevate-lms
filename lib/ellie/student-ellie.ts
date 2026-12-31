/**
 * Student-side Ellie — the real governed Ellie executor, reachable by
 * students, scoped to the student's OWN records only.
 *
 * Governance contract (unchanged from the admin surface):
 * - Ellie never executes an approval-requiring action directly from a chat
 *   message. Student requests for such actions are STAGED in
 *   `ellie_pending_actions` (status 'pending', requested_by = the student,
 *   session_id prefixed 'student:') and execute only when an admin approves
 *   them through /api/admin/ai-assistant/approve, which runs them through
 *   executeGovernedEllieAction with mode 'human_approved'.
 * - Students may only stage the allowlisted self-scoped actions in
 *   ELLIE_STUDENT_ACTION_TYPES. Every other registry action (approving
 *   applications, assigning case managers, running workflows, …) is an
 *   admin capability and is refused on the student surface.
 * - All identity fields in staged params (name, email, userId, enrollmentId)
 *   are taken from the student's own server-side records — never from the
 *   request body or the chat text — so a student cannot stage an action
 *   against another person's record.
 *
 * Isolation contract:
 * - Every read in this module is filtered by the authenticated student's id.
 *   There is no code path that accepts a target student id from the caller.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { ELLIE_ACTION_REGISTRY, type EllieActionType } from './actions';

export const STUDENT_ELLIE_SESSION_PREFIX = 'student:';

/** Actions a student may ask Ellie to stage for staff approval. */
export const ELLIE_STUDENT_ACTION_TYPES: readonly EllieActionType[] = [
  'schedule_exam',
  'issue_certificate',
] as const;

export function isStudentEllieSession(sessionId: string | null | undefined): boolean {
  return typeof sessionId === 'string' && sessionId.startsWith(STUDENT_ELLIE_SESSION_PREFIX);
}

export interface StudentEllieProfile {
  id: string;
  full_name: string | null;
  email: string | null;
}

export interface StudentEllieEnrollment {
  id: string;
  status: string;
  progress_percent: number | null;
  programName: string | null;
  programSlug: string | null;
  programId: string | null;
  courseId: string | null;
}

export interface StudentEllieContext {
  profile: StudentEllieProfile | null;
  enrollments: StudentEllieEnrollment[];
  applications: { id: string; status: string; programName: string | null }[];
  certificates: { id: string; certificate_number: string | null; programName: string | null }[];
  examBookings: { id: string; exam_type: string; preferred_date: string | null; status: string }[];
}

type Db = SupabaseClient;

/**
 * Load ONLY the given student's records. Every query is filtered by
 * `studentId`, which the caller must take from the authenticated session —
 * never from request input.
 */
export async function buildStudentEllieContext(
  db: Db,
  studentId: string,
): Promise<StudentEllieContext> {
  const [profileRes, enrollmentsRes, applicationsRes, certificatesRes, examsRes] =
    await Promise.all([
      db.from('profiles').select('id, full_name, email').eq('id', studentId).maybeSingle(),
      db
        .from('program_enrollments')
        .select('id, status, progress_percent, course_id, program_id, programs(name, slug)')
        .eq('user_id', studentId)
        .order('created_at', { ascending: false })
        .limit(10),
      db
        .from('applications')
        .select('id, status, programs(name)')
        .eq('user_id', studentId)
        .order('created_at', { ascending: false })
        .limit(5),
      db
        .from('certificates')
        .select('id, certificate_number, program_name')
        .eq('user_id', studentId)
        .limit(10),
      db
        .from('exam_bookings')
        .select('id, exam_type, preferred_date, status')
        .eq('user_id', studentId)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

  if ([profileRes, enrollmentsRes, applicationsRes, certificatesRes, examsRes].some(result => result.error)) {
    throw new StudentEllieRecordsUnavailable();
  }

  const programName = (row: Record<string, unknown>): string | null => {
    const programs = row.programs as { name?: string } | null;
    return programs?.name ?? null;
  };

  return {
    profile: (profileRes.data as StudentEllieProfile | null) ?? null,
    enrollments: ((enrollmentsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      status: String(row.status),
      progress_percent: (row.progress_percent as number | null) ?? null,
      programName: programName(row),
      programSlug: ((row.programs as { slug?: string } | null)?.slug ?? null) as string | null,
      programId: (row.program_id as string | null) ?? null,
      courseId: (row.course_id as string | null) ?? null,
    })),
    applications: ((applicationsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      status: String(row.status),
      programName: programName(row),
    })),
    certificates: ((certificatesRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      certificate_number: (row.certificate_number as string | null) ?? null,
      programName: (row.program_name as string | null) ?? programName(row),
    })),
    examBookings: ((examsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      exam_type: String(row.exam_type),
      preferred_date: (row.preferred_date as string | null) ?? null,
      status: String(row.status),
    })),
  };
}

export function formatStudentEllieContext(context: StudentEllieContext): string {
  const lines: string[] = [];
  if (context.profile) {
    lines.push(`STUDENT: ${context.profile.full_name ?? 'Unknown'} (${context.profile.email ?? 'no email on file'})`);
  }
  lines.push(
    context.enrollments.length
      ? `ENROLLMENTS:\n${context.enrollments.map((e) => `  • ${e.programName ?? 'Program'} — ${e.status} — ${e.progress_percent ?? 0}% complete`).join('\n')}`
      : 'ENROLLMENTS: none',
  );
  lines.push(
    context.applications.length
      ? `APPLICATIONS:\n${context.applications.map((a) => `  • ${a.programName ?? 'Program'} — ${a.status}`).join('\n')}`
      : 'APPLICATIONS: none',
  );
  lines.push(
    context.certificates.length
      ? `CERTIFICATES:\n${context.certificates.map((c) => `  • ${c.programName ?? 'Program'} — #${c.certificate_number ?? 'pending'}`).join('\n')}`
      : 'CERTIFICATES: none issued yet',
  );
  lines.push(
    context.examBookings.length
      ? `EXAM BOOKINGS:\n${context.examBookings.map((b) => `  • ${b.exam_type} — ${b.preferred_date ?? 'no date'} — ${b.status}`).join('\n')}`
      : 'EXAM BOOKINGS: none',
  );
  return lines.join('\n\n');
}

export interface StagedStudentAction {
  type: EllieActionType;
  label: string;
  params: Record<string, unknown>;
  targetIds: string[];
}

export class StudentEllieRecordsUnavailable extends Error {
  constructor() { super('Student records are temporarily unavailable.'); }
}

function validExamDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const EXAM_DATE_RE = /\b(20\d{2}-\d{2}-\d{2})\b/;
const EXAM_TYPE_RE =
  /\b(epa\s?608|nha|cpti?|ccma|certiport|workkeys|cpr|phlebotomy|ekg|servsafe)\b/i;

/**
 * Detect an approval-requiring request in a student message and build the
 * staged action from the student's OWN context. Returns null for ordinary
 * questions. Returns { refusal } when the student asks for an action that is
 * not on the student allowlist.
 */
export function detectStudentEllieAction(
  message: string,
  context: StudentEllieContext,
): { action: StagedStudentAction } | { refusal: string } | null {
  const lower = message.toLowerCase();
  const profile = context.profile;
  if (!profile) return null;
  // Existing-request, informational, and negative prompts stay in the read-only chat path.
  if (/\b(?:do not|don't|don’t|never)\b|^\s*(?:what|when|where|why|how|has|have|did|is|are)\b/i.test(lower)) return null;

  // Certificate request — only for the student's own completed enrollment.
  if (/\b(certificate|credential)\b/.test(lower) && /\b(request|issue|get|send|need|want|ready)\b/.test(lower)) {
    const completions = context.enrollments.filter(e => e.status === 'completed');
    const named = completions.filter(e => [e.programName, e.programSlug].some(name =>
      name && lower.includes(name.toLowerCase())));
    const matching = named.length ? named : completions;
    if (matching.length > 1) {
      return { refusal: 'Which completed program should the certificate cover? Please include its full name: ' +
        matching.map(e => e.programName || e.programSlug || e.id).join(', ') };
    }
    const completed = matching[0];
    if (!completed) {
      return {
        refusal:
          'I can only request a certificate once one of your enrollments shows as completed. Your current enrollments are not marked completed yet, so I have not staged a certificate request. If you believe you have finished, contact your program coordinator and I can request it as soon as the completion is recorded.',
      };
    }
    const [firstName, ...rest] = (profile.full_name ?? 'Student').split(' ');
    return {
      action: {
        type: 'issue_certificate',
        label: `Certificate request — ${completed.programName ?? 'program'}`,
        params: {
          userId: profile.id,
          enrollmentId: completed.id,
          studentName: profile.full_name ?? undefined,
          studentEmail: profile.email ?? undefined,
          // Canonical completion-gate context, taken from the student's own
          // enrollment row so an approved request can execute through
          // executeGovernedEllieAction without further data entry.
          courseId: completed.courseId ?? undefined,
          programId: completed.programId ?? undefined,
          programSlug: completed.programSlug ?? undefined,
          courseTitle: completed.programName ?? undefined,
          firstName,
          lastName: rest.join(' '),
          requestedVia: 'student-ellie',
        },
        targetIds: [completed.id],
      },
    };
  }

  // Exam scheduling request — identity always comes from the student's profile.
  if (/\b(schedule|book)\b/.test(lower) && /\b(exam|test|608|certification)\b/.test(lower)) {
    const dateMatch = message.match(EXAM_DATE_RE);
    if (!dateMatch) {
      return {
        refusal:
          'I can stage an exam scheduling request for staff approval — tell me the exam and the date you want in YYYY-MM-DD form (for example, "schedule my EPA 608 exam on 2026-12-20") and I will send it for approval. Nothing is booked until a staff member approves it.',
      };
    }
    if (!validExamDate(dateMatch[1])) {
      return { refusal: 'Please enter a valid calendar date for the exam in YYYY-MM-DD form.' };
    }
    const examMatch = message.match(EXAM_TYPE_RE);
    const examType = examMatch ? examMatch[1].replace(/\s+/g, ' ').toUpperCase() : 'Certification exam';
    const [firstName, ...rest] = (profile.full_name ?? 'Student').split(' ');
    return {
      action: {
        type: 'schedule_exam',
        label: `Schedule ${examType} exam — ${dateMatch[1]}`,
        params: {
          userId: profile.id,
          firstName,
          lastName: rest.join(' '),
          email: profile.email ?? undefined,
          examType,
          examName: examType,
          preferredDate: dateMatch[1],
          notes: 'Requested by the student through Ellie (student surface); staged for staff approval.',
          requestedVia: 'student-ellie',
        },
        targetIds: [],
      },
    };
  }

  // Anything that maps to a non-allowlisted Ellie registry action is refused:
  // students cannot ask Ellie to approve applications, assign staff, run
  // workflows, or act on anyone else's record.
  if (
    /\b(approve|reject)\b.*\b(application|program holder)\b/.test(lower) ||
    /\bassign\b.*\bcase manager\b/.test(lower) ||
    /\brun\b.*\bworkflow\b/.test(lower) ||
    /\bmagic link\b/.test(lower)
  ) {
    return {
      refusal:
        'That action is reserved for Elevate staff — I cannot stage it from a student account. If you need help with it, contact your program coordinator and they can ask me to prepare it on the staff side.',
    };
  }

  return null;
}

export const STUDENT_ELLIE_SYSTEM_PROMPT = `You are Ellie — the student support assistant for Elevate for Humanity. You are speaking with ONE authenticated student, and the record snapshot provided with this conversation contains ONLY that student's own enrollments, applications, certificates, and exam bookings.

Rules:
- Answer from the student's own snapshot. Be specific, warm, and concise.
- Never invent records, grades, balances, or dates that are not in the snapshot.
- Never discuss any other student. If asked about someone else's records, say you can only see the signed-in student's own information.
- You cannot execute actions yourself. Requests that need staff approval (exam scheduling, certificate issuance) are staged for a staff member to approve; say plainly that nothing is final until staff approve it.
- For anything outside your snapshot, direct the student to their program coordinator.`;

export interface StudentEllieResult {
  reply: string;
  /** Set when an approval-requiring action was staged instead of executed. */
  pendingActionId: string | null;
  stagedAction: { type: EllieActionType; label: string } | null;
  refusedAction: boolean;
}

export type StudentEllieReplyGenerator = (input: {
  systemPrompt: string;
  contextBlock: string;
  message: string;
}) => Promise<string>;

/**
 * Handle one student message to Ellie.
 *
 * Approval-requiring requests are staged in ellie_pending_actions and are
 * NEVER executed here — execution requires an admin approval through the
 * existing governed approve endpoint.
 */
export async function handleStudentEllieMessage(input: {
  db: Db;
  studentId: string;
  message: string;
  sessionId?: string;
  generateReply: StudentEllieReplyGenerator;
}): Promise<StudentEllieResult> {
  const { db, studentId, message } = input;
  const sessionId = `${STUDENT_ELLIE_SESSION_PREFIX}${input.sessionId ?? 'default'}`;
  const context = await buildStudentEllieContext(db, studentId);
  const detected = detectStudentEllieAction(message, context);

  if (detected && 'refusal' in detected) {
    return { reply: detected.refusal, pendingActionId: null, stagedAction: null, refusedAction: true };
  }

  if (detected && 'action' in detected) {
    const { action } = detected;
    const policy = ELLIE_ACTION_REGISTRY[action.type]?.executionPolicy ?? 'APPROVAL';
    const { data: staged, error } = await db
      .from('ellie_pending_actions')
      .insert({
        action_type: action.type,
        label: action.label,
        params: action.params,
        target_ids: action.targetIds,
        requested_by: studentId,
        session_id: sessionId,
        student_origin_verified: true,
        status: 'pending',
      })
      .select('id')
      .single();
    if (error || !staged?.id) {
      return {
        reply:
          'I could not stage that request for staff approval just now. Please try again, or contact your program coordinator directly.',
        pendingActionId: null,
        stagedAction: null,
        refusedAction: false,
      };
    }
    return {
      reply:
        `I've recorded your request for staff approval: "${action.label}". ` +
        `Ellie never completes a ${policy === 'PROHIBITED_AUTONOMOUS' ? 'certificate issuance' : 'request like this'} on her own — a staff member reviews it first, before it can go through. Nothing has been ${action.type === 'schedule_exam' ? 'booked' : 'issued'} yet.`,
      pendingActionId: staged.id as string,
      stagedAction: { type: action.type, label: action.label },
      refusedAction: false,
    };
  }

  const reply = await input.generateReply({
    systemPrompt: STUDENT_ELLIE_SYSTEM_PROMPT,
    contextBlock: formatStudentEllieContext(context),
    message,
  });
  return { reply, pendingActionId: null, stagedAction: null, refusedAction: false };
}

/**
 * Re-validate a student-originated pending action before an admin approves
 * it: the staged params must still point at the requesting student's OWN
 * records. Returns an error string when validation fails, null when valid.
 * This is the defense-in-depth check behind the approve endpoint — a staged
 * row whose params were tampered with (or built for another student) must
 * never execute.
 */
export async function validateStudentOriginPendingAction(
  db: Db,
  pending: { action_type: string; params: Record<string, unknown>; requested_by: string },
): Promise<string | null> {
  const studentId = pending.requested_by;
  const params = pending.params ?? {};
  if (!ELLIE_STUDENT_ACTION_TYPES.includes(pending.action_type as EllieActionType)) {
    return `Action type ${pending.action_type} is not available on the student surface.`;
  }
  if (params.userId !== studentId) {
    return 'Staged action does not belong to the requesting student.';
  }
  if (pending.action_type === 'schedule_exam') {
    const { data: profile } = await db
      .from('profiles')
      .select('email')
      .eq('id', studentId)
      .maybeSingle();
    if (!profile || profile.email !== params.email) {
      return 'Staged exam request email does not match the requesting student.';
    }
    if (!validExamDate(params.preferredDate)) return 'Staged exam request has an invalid calendar date.';
    return null;
  }
  if (pending.action_type === 'issue_certificate') {
    const enrollmentId = params.enrollmentId;
    if (typeof enrollmentId !== 'string' || !enrollmentId) {
      return 'Staged certificate request has no enrollment.';
    }
    const { data: enrollment } = await db
      .from('program_enrollments')
      .select('id,status,course_id,program_id')
      .eq('id', enrollmentId)
      .eq('user_id', studentId)
      .maybeSingle();
    if (!enrollment) {
      return 'Staged certificate request enrollment does not belong to the requesting student.';
    }
    if (enrollment.status !== 'completed' || !enrollment.course_id || !enrollment.program_id ||
        enrollment.course_id !== params.courseId || enrollment.program_id !== params.programId) {
      return 'The enrollment and credential details must match the completed record.';
    }
    return null;
  }
  return null;
}
