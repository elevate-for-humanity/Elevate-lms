import {isBlockedExternalTraining} from '../../lib/curriculum/external-training-policy.mjs';

// Equivalence cannot be inferred from a common issuer, a similar title or
// another optional link. Reviewed approval records belong with the release.
// Keep the original offering ID for proof and credit reconciliation.
const approvedReplacements = Object.freeze([]);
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
