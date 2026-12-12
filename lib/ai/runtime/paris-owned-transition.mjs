/**
 * Compare-and-swap transitions for signed PARIS repair runs.
 * Caller authorizes run identity; this module enforces the matching owner
 * and expected state before changing any durable repair receipt.
 */
export async function applyOwnedParisRepairTransition(db,{
  id,runId,expectedStatus,values,allowMissing=false,now=new Date().toISOString(),
}) {
  if (typeof id !== 'string' || !id || !Number.isSafeInteger(runId) || runId < 1 ||
      typeof expectedStatus !== 'string' || !expectedStatus ||
      !values || typeof values !== 'object' || Array.isArray(values))
    throw Error('PARIS_REPAIR_TRANSITION_INVALID');
  const {data,error}=await db.from('paris_code_repairs')
    .update({...values,updated_at:now})
    .eq('id',id).eq('workflow_run_id',runId).eq('status',expectedStatus)
    .select('id').maybeSingle();
  if (error) throw error;
  if (!data && !allowMissing) throw Error('PARIS_REPAIR_STATE_OWNERSHIP_LOST');
  return Boolean(data);
}

/** Preserve verification written during a long-running prepare. An empty CAS
 * may be retried only by re-reading the same owned patching row. */
export async function recordOwnedParisPrepareFailure(db,{id,runId,errorCode,rawMessage,now=new Date().toISOString()}) {
  const values={status:'blocked',error_code:errorCode};
  if (rawMessage.slice(0,500)===errorCode)
    return applyOwnedParisRepairTransition(db,{id,runId,expectedStatus:'patching',values,allowMissing:true,now});
  if (typeof id!=='string'||!id||!Number.isSafeInteger(runId)||runId<1)
    throw Error('PARIS_REPAIR_TRANSITION_INVALID');
  for (let attempt=0;attempt<3;attempt++) {
    const {data:snapshot,error:readError}=await db.from('paris_code_repairs')
      .select('id,ledger_revision,verification').eq('id',id).eq('workflow_run_id',runId).eq('status','patching').maybeSingle();
    if (readError) throw readError;
    if (!snapshot) return false;
    if (snapshot.id!==id||!Number.isSafeInteger(snapshot.ledger_revision)||snapshot.ledger_revision<0||
        (snapshot.verification!=null&&(typeof snapshot.verification!=='object'||Array.isArray(snapshot.verification))))
      throw Error('PARIS_REPAIR_PREPARE_FAILURE_SNAPSHOT_INVALID');
    const {data,error}=await db.from('paris_code_repairs')
      .update({...values,updated_at:now,verification:{...snapshot.verification,
        prepareErrorDetail:{message:rawMessage.slice(0,500),at:now}}})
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
