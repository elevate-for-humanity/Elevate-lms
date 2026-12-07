import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { RESERVED_PROOF_ID, reservedProofOffer, requestReservedProof } from '@/lib/ai/runtime/reserved-proof.mjs';
import { getAppVersion } from '@/lib/version/getAppVersion';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { PARIS_IDENTITY } from '@/lib/ai/paris-identity';
import { hasCertifiedRepair } from '@/lib/ai/runtime/repair-certification.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MONITOR_STALL_MS = 30 * 60 * 1000;

function ownerProofRow(db:Awaited<ReturnType<typeof requireAdminClient>>, actorId:string) {
  return db.from('paris_code_repairs').select('id,actor_id,fingerprint,status,attempt_count,attempt_history,error_code,ledger_revision,candidate,verification,source_job_id,release_sha')
    .eq('id',RESERVED_PROOF_ID).eq('actor_id',actorId).eq('status','blocked').maybeSingle();
}

export async function POST(req:NextRequest) {
  // This cookie-authenticated action can be issued only by this site's owner UI.
  if (req.headers.get('origin') !== req.nextUrl.origin ||
      req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return NextResponse.json({error:'Same-origin JSON request required.'},{status:403});
  }
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;
  const limited = await applyRateLimit(req,'api');
  if (limited) return limited;
  const intent = await req.json().catch(()=>null);
  if (intent?.action !== 'authorize-final-proof' || intent.repairId !== RESERVED_PROOF_ID ||
      intent.attempt !== 3 || !Number.isSafeInteger(intent.revision) || intent.revision < 0) {
    return NextResponse.json({error:'Exact proof and ledger revision required.'},{status:400});
  }
  try {
    const db=await requireAdminClient();
    const policy=await db.from('paris_autopilot_policy').select('actor_id,enabled').eq('id',true).maybeSingle();
    if(policy.error) throw policy.error;
    if(!policy.data?.enabled || policy.data.actor_id!==auth.id || !['admin','super_admin'].includes(auth.role??'')) {
      return NextResponse.json({error:'The active repair owner must authorize this attempt.'},{status:403});
    }
    const row=await ownerProofRow(db,auth.id);
    if(row.error) throw row.error;
    if(!await requestReservedProof(db,row.data,auth.id,intent,getAppVersion())) {
      return NextResponse.json({error:'Proof changed or is already authorized. Refresh supervision.'},{status:409});
    }
    return NextResponse.json({authorized:true},{status:202,headers:{'Cache-Control':'no-store'}});
  } catch {
    return NextResponse.json({error:'Proof authorization unavailable.'},{status:503});
  }
}

/** Real durable observations, never synthetic registry heartbeats. */
export async function GET(req: NextRequest) {
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;
  const buildId=req.nextUrl.searchParams.get('buildId');
  if(buildId && !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(buildId))return NextResponse.json({error:'Invalid build ID.'},{status:400});
  const db = await requireAdminClient();
  let courseQuery=db.from('ultimate_build_jobs').select('id,build_id,status,heartbeat_at,lease_owner,lease_expires_at,attempts,max_attempts,monitor').order('updated_at',{ascending:false}).limit(50);
  courseQuery=buildId?courseQuery.eq('build_id',buildId):courseQuery.eq('monitor->>enabled','true');
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [events, jobs, repairPolicy] = await Promise.all([
    db.from('paris_runtime_events').select('id,kind,operation,status,provider,duration_ms,failure_category,recovery,next_action,correlation_id,created_at')
      .gte('created_at', since).order('created_at', {ascending:false}).limit(100),
    courseQuery,
    db.from('paris_autopilot_policy').select('*').eq('id',true).maybeSingle(),
  ]);
  let repairQuery=db.from('paris_code_repairs').select('id,status,source_job_id,workflow_run_id,release_sha,error_code,verification,created_at,updated_at').order('created_at',{ascending:false}).limit(20);
  if(buildId)repairQuery=repairQuery.in('source_job_id',(jobs.data??[]).map(job=>job.id));
  const repairs=await repairQuery;
  if (events.error || jobs.error) return NextResponse.json({identity:PARIS_IDENTITY,status:'unavailable',
    error:'PARIS could not read its durable supervision records.'}, {status:503});
  // Aggregate repair counts so a silent stall is visible without reading rows:
  // queued work with zero verified is the signature of the deadlock that went
  // unnoticed for days.
  const REPAIR_STATUSES = ['queued','dispatched','patching','validating','deploying','verifying','verified','blocked'];
  const repairCounts = await Promise.all(
    REPAIR_STATUSES.map((status) =>
      db.from('paris_code_repairs').select('id', { head: true, count: 'exact' }).eq('status', status),
    ),
  );
  // A failed or truncated count is not zero. Fail closed rather than display
  // a healthy repair summary without durable ledger evidence.
  if (repairCounts.some(result => result.error || result.count == null)) {
    return NextResponse.json({identity:PARIS_IDENTITY,status:'unavailable',
      error:'PARIS could not read its repair counts.'}, {status:503});
  }
  const summary = Object.fromEntries(
    REPAIR_STATUSES.map((status, index) => [status, repairCounts[index].count!]),
  );
  const recordedVerified = summary.verified;
  let certified = 0;
  const seen = new Set<string>();
  // The recent receipt list is bounded to 20 and cannot certify the aggregate.
  // Scan the recorded verified population in deterministic, bounded pages.
  const pageSize = 200;
  const scanLimit = 2000;
  const unavailable = () => NextResponse.json({identity:PARIS_IDENTITY,status:'unavailable',
    error:'PARIS could not reconcile its certification receipts.'}, {status:503});
  if (recordedVerified > scanLimit) return unavailable();
  for (let offset = 0; offset < recordedVerified; offset += pageSize) {
    const expected = Math.min(pageSize, recordedVerified - offset);
    const page = await db.from('paris_code_repairs')
      .select('id,status,source_job_id,release_sha,verification')
      .eq('status','verified').order('id',{ascending:true})
      .range(offset,offset+expected-1);
    if (page.error || !Array.isArray(page.data) || page.data.length !== expected) return unavailable();
    for (const row of page.data) {
      if (!row.id || seen.has(row.id) || row.status !== 'verified') return unavailable();
      seen.add(row.id);
      if (hasCertifiedRepair(row)) certified++;
    }
  }
  // Detect count drift during the scan rather than silently report a partial total.
  const confirmation = await db.from('paris_code_repairs').select('id',{head:true,count:'exact'}).eq('status','verified');
  if (confirmation.error || confirmation.count !== recordedVerified) return unavailable();
  summary.verified = certified;
  const inFlight = ['dispatched','patching','validating','deploying','verifying'].reduce(
    (total, status) => total + (summary[status] ?? 0),
    0,
  );
  const repairSummary = {
    ...summary,
    recordedVerified,
    uncertifiedVerified: recordedVerified - certified,
    inFlight,
    // Never report healthy while work waits and nothing is completing.
    stalled: summary.queued > 0 && inFlight === 0 && summary.verified === 0,
  };
  // A dead cron is silent: GitHub disables schedules after 60 days of repo
  // inactivity. Each signed tick records last_tick_at; surface its absence.
  const lastTickAt:string|null=repairPolicy.data?.last_tick_at ?? null;
  const monitorStalled=Boolean(repairPolicy.data?.enabled) &&
    (!lastTickAt || Date.now()-Date.parse(lastTickAt)>MONITOR_STALL_MS);
  const policy=repairPolicy.data?{enabled:repairPolicy.data.enabled,max_daily_repairs:repairPolicy.data.max_daily_repairs,
    authorized_at:repairPolicy.data.authorized_at,last_tick_at:lastTickAt}:repairPolicy.data;
  let reservedProof = null;
  let proofUnavailable = false;
  if(!buildId && repairPolicy.data?.enabled && repairPolicy.data.actor_id===auth.id &&
      ['admin','super_admin'].includes(auth.role??'')){
    try {
      const proof=await ownerProofRow(db,auth.id);
      if(proof.error)proofUnavailable=true;
      else reservedProof=reservedProofOffer(proof.data,auth.id,getAppVersion());
    } catch { proofUnavailable=true; }
  }
  return NextResponse.json({identity:PARIS_IDENTITY,observedAt:new Date().toISOString(),
    status:events.data.length ? 'observed' : 'no_observations',
    coverage:{inference:'shared aiChat gateway',commands:'shared governed command executor',
      workflows:'API handlers using withApiAudit',courses:'canonical course queue monitor'},
    events:events.data,courses:jobs.data,
    monitor_stalled:monitorStalled,
    codeRepair:{available:!repairs.error&&!repairPolicy.error,policy,reservedProof,proofUnavailable,monitor_stalled:monitorStalled,summary:repairSummary,repairs:repairs.data??[]},
    limits:['Recent failures are historical observations, not proof a service is still failing.',
      'Uninstrumented endpoints and external services are not covered.',
      'Code repair uses independent tests, bounded dispatch and exact deployment verification; protected failures remain blocked.']},
    {headers:{'cache-control':'no-store'}});
}
