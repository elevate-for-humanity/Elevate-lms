import { describe, expect, it } from 'vitest';
import { resolveCredentialUploadStep } from '@/lib/credentials/credential-upload-step';

const HVAC = '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7';
const BOOKKEEPING = 'bd503ebf-d8e1-4c79-9efe-a72c001589b4';
const EPA_608 = 'd37ae8a2-9297-44d1-83db-fa7ef375b796';

describe('credential upload dashboard alert derivation', () => {
  it('stays silent when no credential is passed on record', () => {
    const state = resolveCredentialUploadStep({ passedAttempts: [], issuedCredentials: [], uploads: [] });
    expect(state.hasPassedCredential).toBe(false);
    expect(state.outstandingProgramIds).toEqual([]);
  });

  it('fires for a passed attempt with no uploaded evidence (the Lakayza shape)', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: HVAC, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [],
    });
    expect(state.hasPassedCredential).toBe(true);
    expect(state.outstandingProgramIds).toEqual([HVAC]);
    expect(state.outstandingCredentialIds).toEqual([EPA_608]);
    expect(state.latestEvidenceAt).toBeNull();
  });

  it('fires for an issued credential with no uploaded evidence', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [],
      issuedCredentials: [{ program_id: HVAC, credential_id: EPA_608 }],
      uploads: [],
    });
    expect(state.hasPassedCredential).toBe(true);
    expect(state.outstandingProgramIds).toEqual([HVAC]);
  });

  it('clears when the exam-result evidence lands', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: HVAC, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [
        { program_id: HVAC, upload_type: 'exam_result', verification_status: 'approved', created_at: '2026-12-09T07:23:26Z' },
      ],
    });
    expect(state.hasPassedCredential).toBe(true);
    expect(state.outstandingProgramIds).toEqual([]);
    expect(state.latestEvidenceAt).toBe('2026-12-09T07:23:26Z');
  });

  it('does not clear on a prerequisite upload — a different document', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: HVAC, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [
        { program_id: HVAC, upload_type: 'prerequisite', verification_status: 'approved', created_at: '2026-12-01T00:00:00Z' },
      ],
    });
    expect(state.outstandingProgramIds).toEqual([HVAC]);
    expect(state.latestEvidenceAt).toBeNull();
  });

  it('re-arms when the only exam-result upload was rejected', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: HVAC, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [
        { program_id: HVAC, upload_type: 'exam_result', verification_status: 'rejected', created_at: '2026-12-05T00:00:00Z' },
      ],
    });
    expect(state.outstandingProgramIds).toEqual([HVAC]);
  });

  it('tracks programs independently: evidence for one does not clear another', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [
        { program_id: HVAC, credential_id: EPA_608 },
        { program_id: BOOKKEEPING, credential_id: null },
      ],
      issuedCredentials: [],
      uploads: [
        { program_id: BOOKKEEPING, upload_type: 'exam_result', verification_status: 'approved', created_at: '2026-12-08T00:00:00Z' },
      ],
    });
    expect(state.outstandingProgramIds).toEqual([HVAC]);
    expect(state.latestEvidenceAt).toBe('2026-12-08T00:00:00Z');
  });

  it('attributes a pass with a null program through the credential→program mapping', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: null, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [],
      credentialPrograms: { [EPA_608]: [HVAC] },
    });
    expect(state.hasPassedCredential).toBe(true);
    expect(state.outstandingProgramIds).toEqual([HVAC]);
    expect(state.outstandingCredentialIds).toEqual([EPA_608]);
  });

  it('stays silent for a pass with no program and no mapping (the documented gap)', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: null, credential_id: EPA_608 }],
      issuedCredentials: [{ program_id: null, credential_id: null }],
      uploads: [],
      credentialPrograms: {},
    });
    expect(state.hasPassedCredential).toBe(false);
    expect(state.outstandingProgramIds).toEqual([]);
  });

  it('matches identified uploads to the credential in the same program', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [
        { program_id: HVAC, credential_id: EPA_608 },
        { program_id: HVAC, credential_id: 'second-credential' },
      ],
      issuedCredentials: [],
      uploads: [
        { program_id: HVAC, upload_type: 'exam_result', verification_status: 'approved' },
        { program_id: HVAC, credential_id: EPA_608, upload_type: 'exam_result', verification_status: 'approved' },
      ],
    });
    expect(state.outstandingCredentialIds).toEqual(['second-credential']);
  });

  it('accepts matching evidence from an eligible mapping for a shared credential', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: null, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [{ program_id: HVAC, credential_id: EPA_608, upload_type: 'exam_result', verification_status: 'approved' }],
      credentialPrograms: { [EPA_608]: [BOOKKEEPING, HVAC] },
      eligibleProgramIds: new Set([HVAC]),
    });
    expect(state.outstandingProgramIds).toEqual([]);
  });

  it('keeps evidence on file when the program mapped to a programless pass is no longer eligible', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [{ program_id: null, credential_id: EPA_608 }],
      issuedCredentials: [],
      uploads: [{
        program_id: HVAC,
        credential_id: EPA_608,
        upload_type: 'exam_result',
        verification_status: 'approved',
      }],
      credentialPrograms: { [EPA_608]: [BOOKKEEPING, HVAC] },
      eligibleProgramIds: new Set([BOOKKEEPING]),
    });
    expect(state.outstandingProgramIds).toEqual([]);
    expect(state.outstandingCredentialIds).toEqual([]);
  });

  it('ignores uploads for programs with no pass on record', () => {
    const state = resolveCredentialUploadStep({
      passedAttempts: [],
      issuedCredentials: [],
      uploads: [
        { program_id: HVAC, upload_type: 'exam_result', verification_status: 'approved', created_at: '2026-12-08T00:00:00Z' },
      ],
    });
    expect(state.hasPassedCredential).toBe(false);
    expect(state.latestEvidenceAt).toBeNull();
  });
});
