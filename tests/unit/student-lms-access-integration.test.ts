/**
 * Read-only integration against the auth and REST APIs. Opt in only in a
 * trusted environment. Never expose an admin key to pull request code.
 * The companion SQL audit checks the same population without exporting IDs.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { hasLmsAccess } from '@/lib/enrollment/resolver';

const live = process.env.LIVE_DB_INTEGRATION === '1';
const blocked = ['paused','withdrawn','revoked','rejected','suspended','cancelled','canceled','refunded','blocked','denied'];

describe.skipIf(!live)('DB: profiles, enrollment and LMS access', () => {
  let db: import('@supabase/supabase-js').SupabaseClient;
  beforeAll(async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url?.startsWith('https://') || !key) throw Error('LIVE_DB_INTEGRATION requires a trusted project URL and service key');
    const {createClient} = await import('@supabase/supabase-js');
    db = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  });

  it('each non-deleted auth user has a profile with the same ID', async () => {
    let checked = 0;
    let missing = 0;
    for (let page = 1; ; page++) {
      const {data,error} = await db.auth.admin.listUsers({page,perPage:100});
      if (error) throw error;
      if (!('nextPage' in data)) throw Error('Auth pagination unavailable');
      const ids = data.users.filter(u=>!u.deleted_at).map(u=>u.id);
      if (ids.length) {
        const profiles = await db.from('profiles').select('id',{count:'exact',head:true}).in('id',ids);
        expect(profiles.error).toBeNull();
        if (profiles.count === null) throw Error('Profile count unavailable');
        checked += ids.length;
        missing += ids.length - profiles.count;
      }
      if (!data.nextPage) break;
    }
    expect(checked).toBeGreaterThan(0);
    expect(missing).toBe(0);
  }, 90000);

  it('no profile has a null role', async () => {
    const {count,error}=await db.from('profiles').select('id',{count:'exact',head:true}).is('role',null);
    expect(error).toBeNull();
    expect(count).toBe(0);
  });

  it('no enrollment uses a removed state', async () => {
    const {count,error}=await db.from('program_enrollments').select('id',{count:'exact',head:true})
      .in('enrollment_state',['documents_complete','confirmed','orientation_complete']);
    expect(error).toBeNull();
    expect(count).toBe(0);
  });

  it('active or enrolled rows without a grant cannot authorize access', async () => {
    // A state alone never authorizes access. Never backfill a grant from updated_at.
    const {data,error}=await db.from('program_enrollments').select('enrollment_state,access_granted_at,status')
      .in('enrollment_state',['active','enrolled']).is('access_granted_at',null);
    expect(error).toBeNull();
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
      expect(error).toBeNull();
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

// Exercise grant checks in ordinary CI too. Real account checks stay explicit.
it.each(['paused','revoked','suspended','withdrawn','refunded','cancelled'])('active state cannot override %s', status=>{
  const row={enrollment_state:'active',status:'active',access_granted_at:'2026-12-01T00:00:00Z'};
  expect(hasLmsAccess(asEnrollment(row))).toBe(true);
  expect(hasLmsAccess(asEnrollment({...row,status}))).toBe(false);
  expect(hasLmsAccess(asEnrollment({...row,access_status:status}))).toBe(false);
  if (status !== 'withdrawn') expect(hasLmsAccess(asEnrollment({...row,[status+'_at']:row.access_granted_at}))).toBe(false);
});
