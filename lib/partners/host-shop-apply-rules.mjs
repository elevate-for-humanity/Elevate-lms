/**
 * Shared rules for the public Host Site application routes
 * (api/host-shop/apply-multipart and api/host-shop/draft).
 *
 * One source for two things the routes previously disagreed on:
 *  - which existing application rows block a new application, and
 *  - the human names of the required compliance documents, so an
 *    applicant is never shown an internal field identifier.
 */

/** Terminal statuses: the application is dead and must never block a fresh one. */
export const DEAD_APPLICATION_STATUSES = Object.freeze(['rejected', 'denied', 'withdrawn']);

export function isDeadApplicationStatus(status) {
  return DEAD_APPLICATION_STATUSES.includes(String(status ?? '').trim().toLowerCase());
}

/** A stored application blocks a new submission only while it is still live. */
export function applicationBlocksNewSubmission(application) {
  if (!application) return false;
  return !isDeadApplicationStatus(application.status);
}

/**
 * A partner row blocks a new Host Site application only when someone can
 * actually sign in to it. A partner left ownerless by a failed draft
 * provisioning has no usable account; telling that applicant to "sign in"
 * strands them, so the submission proceeds and provisioning attaches.
 * An unknown owner count fails closed (blocks), matching the draft route.
 */
export function partnerBlocksNewSubmission(partner, ownerCount) {
  if (!partner) return false;
  if (ownerCount === null || ownerCount === undefined) return true;
  return ownerCount > 0;
}

/** Applicant-facing names for the required compliance documents. */
export const REQUIRED_DOCUMENT_LABELS = Object.freeze({
  shopLicense: 'Business/shop license',
  insurance: 'Liability insurance COI',
  workersComp: "Workers' compensation certificate or exemption",
  supervisorLicense: 'Supervisor professional license',
  ein: 'EIN verification / W-9',
});

export function requiredDocumentLabel(field) {
  return REQUIRED_DOCUMENT_LABELS[field] ?? 'Required compliance document';
}

/** Names every missing/invalid required document in one applicant-facing sentence. */
export function missingDocumentsMessage(fields) {
  const labels = [...new Set(fields.map((field) => requiredDocumentLabel(field)))];
  if (!labels.length) return '';
  return `Upload every required compliance document. Still needed: ${labels.join('; ')}. Each document must be PDF, JPG, PNG, or WEBP and no larger than 10 MB.`;
}
