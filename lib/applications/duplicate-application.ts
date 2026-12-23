/**
 * Duplicate-application handling (Dec 18, 2026).
 *
 * One source of truth for which application statuses are CLOSED for
 * duplicate purposes: an applicant whose earlier record was withdrawn,
 * rejected, or marked a duplicate can always apply again — those records
 * never block a new submission (the applications route's existing-record
 * lookup excludes them, and the unique_applicant_per_program partial
 * index excludes the same set plus 'waitlisted').
 *
 * When a genuinely ACTIVE application already exists for the same
 * applicant + program, the applicant gets a working path, not a dead
 * end: the existing application's reference number, the public status
 * tracker (/apply/track takes the reference number + email, no account
 * or password needed), and the Admissions phone — in their language.
 */

export const CLOSED_APPLICATION_STATUSES = ['rejected', 'withdrawn', 'duplicate'] as const;

export type ClosedApplicationStatus = (typeof CLOSED_APPLICATION_STATUSES)[number];

export function isClosedApplicationStatus(status: string | null | undefined): boolean {
  return (
    typeof status === 'string' &&
    (CLOSED_APPLICATION_STATUSES as readonly string[]).includes(status)
  );
}

/** PostgREST `in` filter value for the closed statuses, e.g. ("rejected","withdrawn","duplicate"). */
export function closedApplicationStatusFilter(): string {
  return `(${CLOSED_APPLICATION_STATUSES.map((status) => `"${status}"`).join(',')})`;
}

export function applicationStatusTrackUrl(referenceNumber: string): string {
  return `/apply/track?id=${encodeURIComponent(referenceNumber)}`;
}

export function duplicateApplicationMessage(
  locale: 'en' | 'es',
  input: { referenceNumber: string; admissionsPhone: string },
): string {
  const trackPath = applicationStatusTrackUrl(input.referenceNumber);
  return locale === 'es'
    ? `Ya existe una solicitud activa para este programa. Su número de referencia es ${input.referenceNumber}. Puede consultar su estado en ${trackPath} con ese número y su correo electrónico — no necesita una cuenta ni contraseña. Si necesita hacer cambios, llame a Admisiones al ${input.admissionsPhone}. No es necesario enviar otra solicitud.`
    : `An application already exists for this program. Your reference number is ${input.referenceNumber}. You can check its status at ${trackPath} with that number and your email address — no account or password needed. If you need to make changes, call Admissions at ${input.admissionsPhone}. You do not need to submit another application.`;
}

/**
 * Find the ACTIVE application that blocks a new submission for the same
 * applicant + program (used after the unique index rejects an insert, so
 * the response can name the existing record). Closed records are excluded
 * by the query itself. Returns the row or null.
 */
export async function findBlockingApplication(
  db: {
    from: (table: string) => any;
  },
  input: { email: string; phone: string; programId: string; programSlug: string },
  matchesProgram: (
    application: { program_id: string | null; program_slug: string | null; program_interest: string | null },
    programId: string,
    programSlug: string,
  ) => boolean,
): Promise<{
  id: string;
  reference_number: string | null;
  status: string;
} | null> {
  const { data, error } = await db
    .from('applications')
    .select('id, reference_number, status, normalized_phone, phone, program_id, program_slug, program_interest')
    .eq('normalized_email', input.email.toLowerCase().trim())
    .or(`program_id.eq.${input.programId},program_id.is.null`)
    .not('status', 'in', closedApplicationStatusFilter())
    .order('created_at', { ascending: false });
  if (error || !Array.isArray(data)) return null;
  const match = data.find((application: any) =>
    matchesProgram(application, input.programId, input.programSlug),
  );
  // The normal existing-application branch checks phone as well as email.
  // The unique-index race path must not disclose a reference to someone
  // who only knows the applicant's email and program.
  const normalizePhone = (value: unknown) => String(value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const supplied = normalizePhone(input.phone);
  const stored = normalizePhone(match?.normalized_phone || match?.phone);
  if (!match || supplied.length < 10 || stored !== supplied) return null;
  return { id: match.id, reference_number: match.reference_number, status: match.status };
}
