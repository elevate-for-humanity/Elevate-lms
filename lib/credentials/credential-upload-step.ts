/**
 * Dashboard alert state for the credential-evidence upload.
 *
 * Elizabeth's rule (2026-12-09): every student who has PASSED a credential
 * must be alerted on their dashboard to upload the evidence, and the alert
 * clears when the upload lands. This module is the pure derivation behind
 * that alert so the workspace loader and the tests share one definition.
 *
 * A credential is "passed on record" for a program when either store the
 * platform itself treats as authoritative says so:
 * - `credential_attempts` holds an attempt with `passed = true` (the caller
 *   filters on it; the pipeline only sets it on completion), or
 * - `learner_credentials` holds an issued credential that is active and not
 *   revoked (the caller filters on both).
 *
 * Both stores allow a null `program_id` (issuers may not know it). When a
 * pass names its credential but not its program, the program is resolved
 * through the platform's own credential→program mapping
 * (`program_credentials`, supplied by the caller as `credentialPrograms`).
 * A pass with neither a program nor a mapping cannot be attributed to a
 * program and produces no alert — the one documented gap in the targeting.
 *
 * Evidence for a program is a `student_credential_uploads` row of type
 * `exam_result` (the upload form's "Passed certification exam or awarded
 * credential" type) that was not rejected. Prerequisite uploads do not clear
 * the alert — they are a different document — and a rejected exam-result
 * upload re-arms it so the student resubmits.
 */

export type CredentialPassRecord = {
  program_id: string | null;
  credential_id?: string | null;
};

export type CredentialUploadEvidence = {
  program_id: string;
  upload_type: string;
  verification_status: string;
  created_at?: string | null;
};

export type CredentialUploadStepState = {
  /** True when any passed/issued credential is on record for the learner. */
  hasPassedCredential: boolean;
  /** Programs with a passed credential on record but no accepted evidence. */
  outstandingProgramIds: string[];
  /** Credential ids still missing evidence, when the record names them. */
  outstandingCredentialIds: string[];
  /** Newest accepted evidence timestamp across the passed programs. */
  latestEvidenceAt: string | null;
};

export function resolveCredentialUploadStep(input: {
  passedAttempts: CredentialPassRecord[];
  issuedCredentials: CredentialPassRecord[];
  uploads: CredentialUploadEvidence[];
  /** credential_id → program_id, from program_credentials, for passes whose own program_id is null. */
  credentialPrograms?: Record<string, string>;
}): CredentialUploadStepState {
  const passedPrograms = new Map<string, Set<string>>();
  const notePass = (record: CredentialPassRecord) => {
    const programId =
      record.program_id ??
      (record.credential_id ? input.credentialPrograms?.[record.credential_id] : undefined) ??
      null;
    if (!programId) return;
    const credentials = passedPrograms.get(programId) ?? new Set<string>();
    if (record.credential_id) credentials.add(record.credential_id);
    passedPrograms.set(programId, credentials);
  };
  for (const attempt of input.passedAttempts) notePass(attempt);
  for (const issued of input.issuedCredentials) notePass(issued);

  const evidencePrograms = new Set<string>();
  let latestEvidenceAt: string | null = null;
  for (const upload of input.uploads) {
    if (upload.upload_type !== 'exam_result') continue;
    if (upload.verification_status === 'rejected') continue;
    if (!passedPrograms.has(upload.program_id)) continue;
    evidencePrograms.add(upload.program_id);
    if (upload.created_at && (!latestEvidenceAt || upload.created_at > latestEvidenceAt)) {
      latestEvidenceAt = upload.created_at;
    }
  }

  const outstandingProgramIds: string[] = [];
  const outstandingCredentialIds: string[] = [];
  for (const [programId, credentialIds] of passedPrograms) {
    if (evidencePrograms.has(programId)) continue;
    outstandingProgramIds.push(programId);
    for (const credentialId of credentialIds) outstandingCredentialIds.push(credentialId);
  }

  return {
    hasPassedCredential: passedPrograms.size > 0,
    outstandingProgramIds,
    outstandingCredentialIds,
    latestEvidenceAt,
  };
}
