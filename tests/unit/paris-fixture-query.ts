type Row = Record<string, any>;

/** Evaluate only the PostgREST OR forms exercised by the PARIS fixtures. */
export function matchesParisFixtureOr(row: Row, expression: string): boolean {
  const clauses=expression.split(',').map(clause=>{
    const parsed=/^([a-z_]+)(?:->>([A-Za-z_][A-Za-z0-9_]*))?\.(is|eq|neq)\.(.+)$/.exec(clause);
    if(!parsed)throw new Error('Unsupported PARIS fixture OR clause: '+clause);
    return parsed;
  });
  return clauses.some(([,field,key,operator,expected])=>{
    const left=key?row[field]?.[key]:row[field];
    if(operator==='is'){
      if(expected!=='null')throw new Error('Unsupported PARIS fixture IS operand: '+expected);
      return left==null;
    }
    // SQL equality/inequality against NULL is not true.
    if(left==null)return false;
    return operator==='eq'?String(left)===expected:String(left)!==expected;
  });
}

export function applyParisFixtureOr<T extends Row | Row[] | null | undefined>(
  rows: T, expressions: string[],
): T {
  if(!expressions.length||rows==null)return rows;
  const allowed=(row:Row)=>expressions.every(expression=>matchesParisFixtureOr(row,expression));
  return (Array.isArray(rows)?rows.filter(allowed):allowed(rows)?rows:null) as T;
}

/** Existing ordinary-mode fixtures have no scoped grants. Keep their CAS
 * failure hooks while modeling the new RPC interface; the actual SQL and
 * lock behavior are exercised by the dedicated admission database suites. */
export async function ordinaryParisFixtureRpc(this:any,name:string,args:any={}){
  if(['load_open_paris_repair_admission_v1','check_paris_repair_admission_v1'].includes(name))
    return {data:null,error:null};
  if(name!=='claim_paris_repair_dispatch_v1'||args.p_admission_id!==null)
    throw Error('Unexpected ordinary fixture RPC: '+name);
  const result=await this.from('paris_code_repairs').update({status:'dispatched',workflow_run_id:null,error_code:null,
    attempt_count:args.p_expected_attempt+1,dispatched_at:new Date().toISOString(),updated_at:new Date().toISOString()})
    .eq('id',args.p_repair_id).eq('ledger_revision',args.p_expected_revision).eq('status','queued')
    .eq('attempt_count',args.p_expected_attempt).select('id,ledger_revision').maybeSingle();
  return {data:result.data?{id:result.data.id,status:'dispatched',ledger_revision:args.p_expected_revision+1,dispatchRequired:true}:null,error:result.error};
}
