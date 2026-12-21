import {isBlockedExternalTraining} from '../../lib/curriculum/external-training-policy.mjs';

// Equivalence cannot be inferred from a common issuer, a similar title or
// another optional link. Reviewed approval records belong with the release.
// Keep the original offering ID for proof and credit reconciliation.
// Approved Dec 14, 2026 by Elizabeth Greene: each restricted Coursera /
// Grow with Google offering is replaced by Elevate's own delivery of the
// same subject in the same program, at the identical price and requirement
// status. Original offering IDs are kept for proof and credit reconciliation.
const REFERENCE = 'Approved by Elizabeth Greene on Dec 14, 2026 — Elevate-internal replacement at identical price and requirement status';
const approvedReplacements = Object.freeze([
  Object.freeze({sourceId: '13f4c713-5641-4b80-a377-8b919ccb6930', targetId: 'b6372328-30c1-4807-a121-24709af211f5', sourceTitle: 'IBM Cybersecurity Analyst Professional Certificate', targetTitle: 'Elevate Cybersecurity Analyst', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/b1d4c974-bc30-4f2b-b1fc-4211983504a1', reference: REFERENCE}),
  Object.freeze({sourceId: '3590e901-9764-4f81-bbd7-95fea090c739', targetId: 'b2b0409b-cfbc-48eb-8004-7c572318884a', sourceTitle: 'Google AI Essentials', targetTitle: 'Elevate AI Essentials', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/6442de2b-f014-45c8-8528-ae99cab63785', reference: REFERENCE}),
  Object.freeze({sourceId: '7b00f596-c3c7-46ce-8a87-7a9572a79514', targetId: 'b76a05a6-79f8-4660-ae89-0070fbb96ffa', sourceTitle: 'Google IT Support Certificate', targetTitle: 'Elevate IT Support Foundations', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/6442de2b-f014-45c8-8528-ae99cab63785', reference: REFERENCE}),
  Object.freeze({sourceId: '4bcb1fe6-1904-4a47-be77-d26d164b964c', targetId: 'c42a2bd2-64a0-49b6-ab82-fe3c45cbfd59', sourceTitle: 'Google AI Essentials', targetTitle: 'Elevate AI Essentials', provider: 'Elevate for Humanity', url: 'https://www.elevateforhumanity.org/programs/information-technology', reference: REFERENCE}),
  Object.freeze({sourceId: 'cdcbaddf-2a14-402d-962e-64519240f8a6', targetId: 'a73ef648-b686-457d-ba37-04eefede6cdc', sourceTitle: 'Google Cybersecurity Certificate', targetTitle: 'Elevate Cybersecurity Foundations', provider: 'Elevate for Humanity', url: 'https://www.elevateforhumanity.org/programs/information-technology', reference: REFERENCE}),
  Object.freeze({sourceId: 'e8e30073-8eeb-4b98-aeb7-a4bc61f9f2a7', targetId: '2b69c49a-70bf-4586-a73b-dc83064e7806', sourceTitle: 'Google IT Support Certificate', targetTitle: 'Elevate IT Support Foundations', provider: 'Elevate for Humanity', url: 'https://www.elevateforhumanity.org/programs/information-technology', reference: REFERENCE}),
  Object.freeze({sourceId: 'ebf09b8d-27bb-4b58-b219-b8c7a221ebf2', targetId: '1ada2432-bcf0-47fc-a071-49fc3869f2b4', sourceTitle: 'Google Data Analytics Certificate', targetTitle: 'Elevate Data Analytics Foundations', provider: 'Elevate for Humanity', url: 'https://www.elevateforhumanity.org/programs/information-technology', reference: REFERENCE}),
  Object.freeze({sourceId: '6c099ddf-8c5d-48bd-8e3b-c8e33a7d4411', targetId: 'e3b96ff6-c306-4d91-8611-624cc7526f5a', sourceTitle: 'Google Data Analytics Certificate', targetTitle: 'Elevate Data Analytics', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/9bf72f3b-45aa-4739-a66d-185d99ec4088', reference: REFERENCE}),
  Object.freeze({sourceId: 'f2b7771a-44c7-4982-879f-076d5bd0052a', targetId: '400eff9e-ac70-410e-9641-2a6b7d8438ab', sourceTitle: 'Google AI Essentials', targetTitle: 'Elevate AI Essentials', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/9bf72f3b-45aa-4739-a66d-185d99ec4088', reference: REFERENCE}),
  Object.freeze({sourceId: '3fbbfae8-96be-4238-bbae-1ad8afec6f06', targetId: '87269114-3798-446d-8ce7-ef26747bd532', sourceTitle: 'Google UX Design Certificate', targetTitle: 'Elevate UX Design Foundations', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/13906a84-4f0f-466e-8ddb-4bde12296a77', reference: REFERENCE}),
  Object.freeze({sourceId: '7013f94f-6c65-4826-b0b0-4b0d3ae5bd4c', targetId: '5d644ebb-9dfe-435d-ab0b-c3c11015039d', sourceTitle: 'Google Project Management Certificate', targetTitle: 'Elevate Project Management', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/9f5c4384-fc51-4131-ad27-f4fa04b9ca82', reference: REFERENCE}),
  Object.freeze({sourceId: '785b8d48-a381-4ee1-9850-f4120d3792d7', targetId: '70fcfe50-4031-4edf-ba57-4835fb9f530d', sourceTitle: 'Google UX Design Certificate', targetTitle: 'Elevate UX Design Foundations', provider: 'Elevate for Humanity', url: 'https://lms.elevateforhumanity.org/lms/courses/fd4cca2d-4b25-4be5-a4e4-19fcec3349c0', reference: REFERENCE}),
]);
export const trainingColumns = 'id,program_id,is_active,is_required,partner_name,external_url,title,description,credential_type,credential_name,enrollment_instructions,support_included,fee_label,cost_cents,payer_rule,elevate_fee_cents';

export function checkTrainingReplacements(rows, approvals = approvedReplacements) {
  const originals = rows.filter(isBlockedExternalTraining);
  const byId = new Map(rows.map(row => [row.id, row]));
  const used = new Set();
  let missing = 0;
  let requiredMissing = 0;
  for (const source of originals) {
    const matches = approvals.filter(item => item.sourceId === source.id);
    const approval = matches.length === 1 ? matches[0] : null;
    const target = approval && byId.get(approval.targetId);
    if (!source.id || !source.program_id || !target?.id || used.has(target.id) ||
        !approval.reference?.trim() || target.is_active !== true || isBlockedExternalTraining(target) ||
        approval.sourceTitle !== source.title || approval.targetTitle !== target.title ||
        approval.provider !== target.partner_name || approval.url !== target.external_url ||
        !/^https:\/\//i.test(target.external_url) ||
        source.program_id !== target.program_id || source.is_required !== target.is_required ||
        source.cost_cents !== target.cost_cents || source.payer_rule !== target.payer_rule ||
        source.elevate_fee_cents !== target.elevate_fee_cents) {
      missing++;
      if (source.is_required) requiredMissing++;
    } else used.add(target.id);
  }
  // If a previously approved source disappears, never count the missing
  // history as successful removal. Report counts only.
  const orphaned = approvals.filter(item=>!originals.some(row=>row.id===item.sourceId)).length;
  return {total:originals.length,missing,requiredMissing,orphaned,
    ok:rows.length > 0 && missing === 0 && orphaned === 0};
}
