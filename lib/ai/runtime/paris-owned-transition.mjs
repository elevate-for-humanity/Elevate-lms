/**
 * Compare-and-swap transitions for signed PARIS repair runs.
 * Caller authorizes run identity; this module enforces the matching owner
 * and expected state before changing any durable repair receipt.
 */
export async function applyOwnedParisRepairTransition(db,{
  id,runId,revision,expectedStatus,values,allowMissing=false,now=new Date().toISOString(),
}) {
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(runId) || runId < 1 ||
      !Number.isSafeInteger(revision) || revision<0 ||
      typeof expectedStatus !== 'string' || !expectedStatus ||
      !values || typeof values !== 'object' || Array.isArray(values))
    throw Error('PARIS_REPAIR_TRANSITION_INVALID');
  const {data,error}=await db.from('paris_code_repairs')
    .update({...values,transition_guard:{id,run:runId,revision,from:expectedStatus,kind:'worker'},updated_at:now})
    .eq('id',id).eq('workflow_run_id',runId).eq('status',expectedStatus).eq('ledger_revision',revision)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data && !allowMissing) throw Error('PARIS_REPAIR_STATE_OWNERSHIP_LOST');
  return Boolean(data);
}

/** Preserve verification written during a long-running prepare. An empty CAS
 * may be retried only by re-reading the same owned patching row. */
export async function recordOwnedParisPrepareFailure(db,{id,runId,revision,errorCode,rawMessage,now=new Date().toISOString()}) {
  const values={status:'blocked',error_code:errorCode};
  if (rawMessage.slice(0,500)===errorCode)
    return applyOwnedParisRepairTransition(db,{id,runId,revision,expectedStatus:'patching',values,allowMissing:true,now});
  if (typeof id!=='string'||!id||!Number.isSafeInteger(runId)||runId<1)
    throw Error('PARIS_REPAIR_TRANSITION_INVALID');
  for (let attempt=0;attempt<3;attempt++) {
    const {data:snapshot,error:readError}=await db.from('paris_code_repairs')
      .select('id,ledger_revision,verification').eq('id',id).eq('workflow_run_id',runId).eq('status','patching').maybeSingle();
    if (readError) throw readError;
    if (!snapshot||snapshot.ledger_revision!==revision) return false;
    if (snapshot.id!==id||!Number.isSafeInteger(snapshot.ledger_revision)||snapshot.ledger_revision<0||
        (snapshot.verification!=null&&(typeof snapshot.verification!=='object'||Array.isArray(snapshot.verification))))
      throw Error('PARIS_REPAIR_PREPARE_FAILURE_SNAPSHOT_INVALID');
    const {data,error}=await db.from('paris_code_repairs')
      .update({...values,transition_guard:{id,run:runId,revision,from:'patching',kind:'worker'},updated_at:now,verification:{...snapshot.verification,
        prepareErrorDetail:{code:errorCode,message:rawMessage.slice(0,500),at:now}}})
      .eq('id',id).eq('workflow_run_id',runId).eq('status','patching').eq('ledger_revision',snapshot.ledger_revision)
      .select('id,ledger_revision').maybeSingle();
    if (error) throw error;
    if (!data) continue;
    if (data.id!==id||data.ledger_revision!==snapshot.ledger_revision+1)
      throw Error('PARIS_REPAIR_PREPARE_FAILURE_READBACK_INVALID');
    return true;
  }
  throw Error('PARIS_REPAIR_PREPARE_FAILURE_SNAPSHOT_STALE');
}

// Only an inference-only turn whose checkpoint was saved by this invocation
// may keep its existing signed prepare claim. No retry of a repository write,
// an ambiguous Admin response, a paid inference, or a second failed turn.
export function canDeferOwnedInference({status,body,checkpoint,provider}) {
  return status===503 && provider==='elevate' &&
    body?.error==='PARIS_INFERENCE_TEMPORARILY_UNAVAILABLE' &&
    ['upstream_request_unconfirmed','deadline_exhausted','provider_cooldown_exceeds_deadline',
      'transient_retries_exhausted'].includes(body.reason) &&
    body.inference_strikes===1 && checkpoint?.inferenceStrikes===1 &&
    checkpoint.complete===false && checkpoint.writes===0 &&
    Array.isArray(checkpoint.commits) && checkpoint.commits.length===0 &&
    Array.isArray(checkpoint.changedFiles) && checkpoint.changedFiles.length===0 &&
    /^studio\/[a-z0-9-]+$/.test(checkpoint.branch??'') && body.branch?.name===checkpoint.branch &&
    /^[a-f0-9]{40}$/.test(checkpoint.baseSha??'') && checkpoint.headSha===checkpoint.baseSha;
}
