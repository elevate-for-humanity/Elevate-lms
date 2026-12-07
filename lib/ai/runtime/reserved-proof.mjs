import { canResumeStrategyExhaustedPlannerRepair, checkpointBranchRefMatches, matchesStrategyExhaustedProof } from './code-repair-policy.mjs';

export const RESERVED_PROOF_ID = 'a7e8d23d-3a47-49c3-9f5f-0067deb7cd2e';
// Final planner corrections merged in #3170, after the preliminary #3162 fix.
export const RESERVED_PROOF_FLOOR = 'e49eb6b6b465e6c0a31b4713f89286546c06d082';
const WINDOW_MS = 30 * 60 * 1000;
const sha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && value !== '0'.repeat(40);

function eligible(row, ownerId) {
  return Boolean(ownerId && row?.actor_id === ownerId && row.id === RESERVED_PROOF_ID
    && Number.isSafeInteger(row.ledger_revision) && row.ledger_revision >= 0
    && typeof row.candidate?.checkpoint?.branch === 'string' && row.candidate.checkpoint.branch.trim()
    && sha(row.candidate.checkpoint.headSha) && matchesStrategyExhaustedProof(row));
}

/** The only caller that can mint this receipt is the authenticated owner POST. */
export function activeOwnerProofGrant(row, ownerId, servingSha, now = Date.now()) {
  if (!eligible(row, ownerId) || !sha(servingSha)) return false;
  const grant = row.verification?.ownerProofGrant;
  if (!grant || grant.consumedAt) return false;
  const age = now - Date.parse(grant.authorizedAt);
  return grant.repairId === row.id && grant.actorId === ownerId && grant.attempt === 3
    && grant.revision === row.ledger_revision && grant.servingSha === servingSha
    && grant.checkpointSha === row.candidate.checkpoint.headSha
    && Number.isFinite(age) && age >= 0 && age < WINDOW_MS;
}

export function reservedProofOffer(row, ownerId, servingSha, now = Date.now()) {
  if (!eligible(row, ownerId) || !sha(servingSha)) return null;
  return { repairId:row.id, attempt:3, revision:row.ledger_revision,
    pending:activeOwnerProofGrant(row, ownerId, servingSha, now) };
}

export async function requestReservedProof(db, row, ownerId, intent, servingSha, now = Date.now()) {
  const offer = reservedProofOffer(row, ownerId, servingSha, now);
  if (!offer || offer.pending || intent?.repairId !== offer.repairId ||
      intent.attempt !== offer.attempt || intent.revision !== offer.revision) return false;
  const ownerProofGrant = { repairId:offer.repairId, actorId:ownerId, attempt:offer.attempt,
    revision:offer.revision + 1, servingSha, checkpointSha:row.candidate.checkpoint.headSha,
    authorizedAt:new Date(now).toISOString() };
  // The database increments ledger_revision on every update, including a new grant.
  const {data,error} = await db.from('paris_code_repairs')
    .update({verification:{...row.verification,ownerProofGrant},updated_at:ownerProofGrant.authorizedAt})
    .eq('id',row.id).eq('actor_id',ownerId).eq('status','blocked')
    .eq('attempt_count',2).eq('ledger_revision',offer.revision)
    .select('id,ledger_revision').maybeSingle();
  if (error) throw error;
  return data?.id === row.id && data.ledger_revision === ownerProofGrant.revision;
}


/** Admit the authorized row only after the signed worker has verified all live preflights. */
export async function consumeOwnerProofGrant(db, row, ownerId, serving, ref, providerVerified, now = Date.now()) {
  if (!activeOwnerProofGrant(row, ownerId, serving?.sha, now) || providerVerified !== true ||
      !checkpointBranchRefMatches(row.id, row.candidate.checkpoint, ref) ||
      !canResumeStrategyExhaustedPlannerRepair(row, serving, RESERVED_PROOF_FLOOR)) return false;
  const checkpointSha = ref.object.sha;
  const consumedAt = new Date(now).toISOString();
  const {data,error} = await db.from('paris_code_repairs').update({
    status:'queued', error_code:null, updated_at:consumedAt,
    attempt_history:[...row.attempt_history, {error:row.error_code, at:row.updated_at,
      retryReason:'strategy-exhausted-targeting-v3', checkpointHeadSha:checkpointSha}],
    verification:{...row.verification, ownerProofGrant:{...row.verification.ownerProofGrant, consumedAt},
      targetingRecoveryPreflight:{ownedModelVerified:true, githubRepositoryRead:true, workflowEnabled:true,
        checkpointHeadSha:checkpointSha, servingBuildSha:serving.sha, targetingFixMergeSha:RESERVED_PROOF_FLOOR,
        servingBuildComparison:serving.comparisonStatus, checkedAt:consumedAt}}
  }).eq('id',row.id).eq('actor_id',ownerId).eq('status','blocked')
    .eq('attempt_count',2).eq('ledger_revision',row.ledger_revision).select('id').maybeSingle();
  if (error) throw error;
  return data?.id === row.id;
}
