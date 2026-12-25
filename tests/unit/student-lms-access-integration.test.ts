// @vitest-environment node
/**
 * Read-only integration against the auth and REST APIs. Opt in only in a
 * trusted environment. Never expose an admin key to pull request code.
 * The companion SQL audit checks the same population without exporting IDs.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { hasLmsAccess } from '@/lib/enrollment/resolver';
import { createStudentAccessFixtureFetch } from '../helpers/student-lms-access-fixture';

const live = process.env.LIVE_DB_INTEGRATION === '1';
const blocked = ['paused','withdrawn','revoked','rejected','suspended','cancelled','canceled','refunded','blocked','denied'];

describe(live ? 'LIVE: profiles, enrollment and LMS access' : 'ISOLATED SDK FIXTURE: profiles, enrollment and LMS access', () => {
  let db: import('@supabase/supabase-js').SupabaseClient;
  let setupFailed=false;
  beforeAll(async () => {
    try {
      const {createClient} = await import('@supabase/supabase-js');
      const auth={persistSession:false,autoRefreshToken:false};
      if (!live) {
        db=createClient('https://student-lms-fixture.invalid','synthetic-fixture-not-a-real-key',{auth,global:{fetch:createStudentAccessFixtureFetch()}});
        return;
      }
      const url=process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
      const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
      const expected='https://cuxzzpsyufcewtmicszk.supabase.co';
      if (url?.replace(/\/$/,'')!==expected || !key || (process.env.GITHUB_ACTIONS==='true' &&
          (process.env.GITHUB_REF!=='refs/heads/main' || !['push','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME||''))))
        throw Error('LIVE_DB_INTEGRATION requires the trusted production project and protected main credentials');
      db=createClient(expected,key,{auth});
    } catch { setupFailed=true; }
  });
  beforeEach(() => {
    if(setupFailed) throw Error('Student access integration setup failed: trusted production project and protected main credentials required');
  });

  it('each non-deleted auth user has a profile with the same ID', async () => {
    const inventory = await readAuthInventory(db);
    expect(inventory.checked).toBeGreaterThan(0);
    expect(inventory.missing).toBe(0);
  }, 90000);

  it('no profile has a null role', async () => {
    const {count,error}=await db.from('profiles').select('id',{count:'exact',head:true}).is('role',null);
    if (error) throw Error('Student access inventory query failed');
    expect(count).toBe(0);
  });

  it('no enrollment uses a removed state', async () => {
    const {count,error}=await db.from('program_enrollments').select('id',{count:'exact',head:true})
      .in('enrollment_state',['documents_complete','confirmed','orientation_complete']);
    if (error) throw Error('Student access inventory query failed');
    expect(count).toBe(0);
  });

  it('active or enrolled rows without a grant cannot authorize access', async () => {
    // A state alone never authorizes access. Never backfill a grant from updated_at.
    const {data,error}=await db.from('program_enrollments').select('enrollment_state,access_granted_at,status')
      .in('enrollment_state',['active','enrolled']).is('access_granted_at',null);
    if (error) throw Error('Student access inventory query failed');
    expect(data).not.toBeNull();
    for (const row of data!) expect(hasLmsAccess(asEnrollment(row))).toBe(false);
  });

  it('checks both grant and denial for every active or enrolled row including holds', async () => {
    let checked = 0;
    let total: number | null = null;
    do {
      const {data,error,count}=await db.from('program_enrollments')
        .select('status,enrollment_state,access_status,access_granted_at,paused_at,revoked_at,suspended_at,cancelled_at,refunded_at',{count:'exact'})
        .in('enrollment_state',['active','enrolled']).order('id').range(checked,checked+199);
      if (error) throw Error('Student access inventory query failed');
      if (count === null || !data?.length || (total !== null && count !== total)) throw Error('Incomplete or changing access inventory');
      total = count;
      for (const row of data) {
        const expected = Boolean(row.access_granted_at && !row.paused_at && !row.revoked_at &&
          !row.suspended_at && !row.cancelled_at && !row.refunded_at &&
          !blocked.includes(String(row.status).toLowerCase()) && !blocked.includes(String(row.access_status).toLowerCase()));
        expect(hasLmsAccess(asEnrollment(row))).toBe(expected);
      }
      checked += data.length;
    } while (checked < total);
    expect(checked).toBe(total);
  }, 60000);
});

// The SDK's GoTrueAdminApi.listUsers currently parses only the FIRST
// character of the Link page number, so page 9's nextPage becomes 1.
// Explicit numeric offset pages, exact server totals, exact lengths,
// and duplicate rejection prove coverage without trusting that hint.
// Keep requests bounded; batch profile counts so URLs remain small.
async function readAuthInventory(db: import('@supabase/supabase-js').SupabaseClient) {
  const pageSize = 1000;
  const seen = new Set<string>();
  let checked = 0, missing = 0, total: number|null = null;
  for (let page = 1; ; page++) {
    const {data,error} = await db.auth.admin.listUsers({page,perPage:pageSize});
    if (error) throw authInventoryError(page,error);
    if (!('nextPage' in data) || !Number.isSafeInteger(data.total) || data.total < 0 ||
        (total !== null && total !== data.total) || !Array.isArray(data.users))
      throw Error('Auth pagination unavailable or inventory changed');
    total = data.total;
    const expected = Math.min(pageSize, total - seen.size);
    if (expected < 0 || data.users.length !== expected)
      throw Error(`Auth pagination is incomplete (page=${page}; expected=${expected}; rows=${data.users.length})`);
    for (const user of data.users) {
      if (!user.id || typeof user.id !== 'string' || seen.has(user.id))
        throw Error('Auth pagination repeated or omitted an identity');
      seen.add(user.id);
    }
    const ids = data.users.filter(u=>!u.deleted_at).map(u=>u.id);
    for (let offset=0; offset<ids.length; offset+=100) {
      const batch = ids.slice(offset,offset+100);
      const profiles=await db.from('profiles').select('id',{count:'exact',head:true}).in('id',batch);
      if (profiles.error) throw Error('Profile inventory query failed');
      if (profiles.count===null || !Number.isSafeInteger(profiles.count) || profiles.count<0 || profiles.count>batch.length)
        throw Error('Profile count unavailable');
      checked+=batch.length;
      missing+=batch.length-profiles.count;
    }
    if (seen.size===total) break;
    // Ignore broken multi-digit Link parsing, not missing rows or counts.
    if (data.users.length===0) throw Error('Auth pagination is incomplete');
  }
  if (seen.size!==total) throw Error('Auth pagination count does not reconcile');
  return {checked,missing,total};
}

it.each(['short-page','repeated-id','changing-total'] as const)('Auth inventory rejects %s while traversing real SDK offset pages', async fault=>{
  const {createClient}=await import('@supabase/supabase-js');
  const db=createClient('https://student-lms-fixture.invalid','synthetic-fixture-not-a-real-key',{
    auth:{persistSession:false,autoRefreshToken:false},global:{fetch:createStudentAccessFixtureFetch(fault)}});
  await expect(readAuthInventory(db)).rejects.toThrow(/Auth pagination/);
});
it('Auth inventory counts a missing active profile without skipping it on multi-digit pages', async ()=>{
  const {createClient}=await import('@supabase/supabase-js');
  const db=createClient('https://student-lms-fixture.invalid','synthetic-fixture-not-a-real-key',{
    auth:{persistSession:false,autoRefreshToken:false},global:{fetch:createStudentAccessFixtureFetch('missing-profile')}});
  expect(await readAuthInventory(db)).toEqual({checked:206,missing:1,total:10005});
});

function asEnrollment(row:Record<string,string|null>) {
  return {
    id:'redacted', source:'program_enrollments' as const, userId:'redacted',
    status:row.status ?? '', enrollmentState:row.enrollment_state, accessStatus:row.access_status,
    accessGrantedAt:row.access_granted_at,
    accessHeld:Boolean(row.paused_at || row.revoked_at || row.suspended_at || row.cancelled_at || row.refunded_at),
    programSlug:null,programTitle:null,courseId:null,progress:0,
    orientationCompletedAt:null,documentsSubmittedAt:null,createdAt:null,
  };
}

// All five contract tests execute in ordinary CI on the synthetic SDK fixture.
// The protected main preflight independently executes them on the real database.
it.each(['paused','revoked','suspended','withdrawn','refunded','cancelled'])('active state cannot override %s', status=>{
  const row={enrollment_state:'active',status:'active',access_granted_at:'2026-12-01T00:00:00Z'};
  expect(hasLmsAccess(asEnrollment(row))).toBe(true);
  expect(hasLmsAccess(asEnrollment({...row,status}))).toBe(false);
  expect(hasLmsAccess(asEnrollment({...row,access_status:status}))).toBe(false);
  if (status !== 'withdrawn') expect(hasLmsAccess(asEnrollment({...row,[status+'_at']:row.access_granted_at}))).toBe(false);
});

// Auth errors can contain private response payloads. Expose only the page,
// numerical HTTP classification and known GoTrue error code, never the body.
function authInventoryError(page:number,error:{status?:number;code?:string}) {
  const known = new Set(['not_admin','bad_jwt','invalid_jwt','unexpected_failure','over_request_rate_limit','request_timeout','user_not_found','validation_failed']);
  const status = typeof error.status==='number' && Number.isInteger(error.status) && error.status>=100 && error.status<=599 ? error.status : 'unknown';
  const code = typeof error.code==='string' && known.has(error.code) ? error.code : 'unknown';
  return Error(`Auth inventory query failed (page=${page}; status=${status}; code=${code})`);
}
it('Auth inventory diagnostics redact response bodies and unknown codes',()=>{
  const hostile={status:403,code:'not_admin',message:'private@example.invalid'};
  expect(authInventoryError(1,hostile).message).toBe('Auth inventory query failed (page=1; status=403; code=not_admin)');
  expect(authInventoryError(2,{status:500,code:'private@example.invalid'}).message).toBe('Auth inventory query failed (page=2; status=500; code=unknown)');
});
