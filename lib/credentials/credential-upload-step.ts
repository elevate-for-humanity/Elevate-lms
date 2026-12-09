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
 * Programless passes use catalog mappings to match evidence and current
 * eligibility to choose upload destinations. A submitted exam result
 * clears its matching pass, with a fallback for an unambiguous legacy upload.
 */

export type CredentialPassRecord = {
  program_id: string | null;
  credential_id?: string | null;
};

export type CredentialUploadEvidence = {
  program_id: string;
  credential_id?: string | null;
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
  /** Candidate program IDs in preference order, from program_credentials. */
  credentialPrograms?: Record<string, string[]>;
  eligibleProgramIds?: ReadonlySet<string>;
}): CredentialUploadStepState {
  const passes = [...input.passedAttempts, ...input.issuedCredentials];
  const obligations: {
    credentialId: string | null;
    programIds: string[];
    evidenceProgramIds: string[];
  }[] = [];
  const seen = new Set<string>();
  for (const pass of passes) {
    const credentialId = pass.credential_id || null;
    const key = JSON.stringify([pass.program_id, credentialId]);
    if (seen.has(key)) continue;
    seen.add(key);

    const mapped = credentialId ? input.credentialPrograms?.[credentialId] ?? [] : [];
    const eligible = mapped.filter(programId => input.eligibleProgramIds?.has(programId) ?? true);
    const programIds = pass.program_id ? [pass.program_id] : eligible.length ? eligible : mapped.slice(0, 1);
    if (!programIds.length) continue;
    if (!pass.program_id && passes.some(other =>
      other.program_id && other.credential_id === credentialId && programIds.includes(other.program_id)
    )) continue;
    obligations.push({ credentialId, programIds, evidenceProgramIds: pass.program_id ? programIds : mapped });
  }

  const programCredentials = new Map<string, Set<string | null>>();
  for (const { credentialId, evidenceProgramIds } of obligations) {
    for (const id of evidenceProgramIds) {
      const credentials = programCredentials.get(id) ?? new Set<string | null>();
      credentials.add(credentialId);
      programCredentials.set(id, credentials);
    }
  }

  const outstandingProgramIds = new Set<string>();
  const outstandingCredentialIds = new Set<string>();
  let latestEvidenceAt: string | null = null;
  for (const { credentialId, programIds, evidenceProgramIds } of obligations) {
    const evidence = input.uploads.filter(upload =>
      upload.upload_type === 'exam_result' &&
      upload.verification_status !== 'rejected' &&
      evidenceProgramIds.includes(upload.program_id) &&
      (upload.credential_id ? upload.credential_id === credentialId : programCredentials.get(upload.program_id)?.size === 1)
    );
    if (!evidence.length) {
      for (const id of programIds) outstandingProgramIds.add(id);
      if (credentialId) outstandingCredentialIds.add(credentialId);
    }
    for (const upload of evidence) {
      if (upload.created_at && (!latestEvidenceAt || upload.created_at > latestEvidenceAt)) {
        latestEvidenceAt = upload.created_at;
      }
    }
  }

  return {
    hasPassedCredential: obligations.length > 0,
    outstandingProgramIds: [...outstandingProgramIds],
    outstandingCredentialIds: [...outstandingCredentialIds],
    latestEvidenceAt,
  };
}
