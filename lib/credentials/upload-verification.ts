export type ReviewedCredentialUpload = {
  upload_type?: string | null;
  verification_status?: string | null;
  verified_by?: string | null;
  credential_earned_date?: string | null;
};

export function isStaffVerifiedExamEvidence(upload: ReviewedCredentialUpload): boolean {
  return upload.upload_type === 'exam_result' &&
    (upload.verification_status === 'approved' || upload.verification_status === 'verified') &&
    Boolean(upload.verified_by && upload.credential_earned_date);
}
