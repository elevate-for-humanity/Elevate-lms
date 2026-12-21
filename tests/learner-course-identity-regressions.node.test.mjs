import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

function load(path, start, end, name, deps) {
  const raw = readFileSync(new URL(path, import.meta.url), 'utf8');
  const a = raw.indexOf(start);
  const b = end ? raw.indexOf(end, a) : raw.length;
  assert.ok(a >= 0 && b > a, 'production function anchors must exist');
  const code = stripTypeScriptTypes(raw.slice(a, b).replace(/^export\s+/gm, ''));
  return new Function(...Object.keys(deps), `${code}\nreturn ${name};`)(...Object.values(deps));
}
const logger = { info() {}, warn() {}, error() {} };
const resolve = load('../lib/course-builder/program-resolver.ts', 'async function resolveProgramId', 'export async function listProgramCourseMappings', 'resolveCourseIdFromDb', { logger });
const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const slug = 'cosmetology-apprenticeship';
const target = 'direct-published';
function fixture({ mappingError = false, targetError = false, directError = false, published = true, active = true, hasLessons = true, mapped = false, archived = false } = {}) {
  const reads = [];
  const error = { message: 'isolated read error' };
  const db = { from(table) {
    let filters = {}, disjunction = '', ids;
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq(key, value) { filters[key] = value; return q; },
      in(key, value) {
        if (key === 'id') ids = value;
        else filters[key] = value;
        return q;
      },
      or(value) { disjunction = value; return q; },
      async range() { reads.push([table, filters]); return { data: mapped ? [{ course_id: 'mapped' }] : [], error: mappingError ? error : null }; },
      async maybeSingle() {
        reads.push([table, filters, disjunction]);
        if (table === 'programs') return { data: filters.id === id || filters.slug === slug ? { id } : null, error: null };
        if (table !== 'courses') return { data: null, error: null };
        const eligible = published && active && hasLessons && filters.is_active === true && filters.status === 'published' && filters['course_lessons.is_published'] === true;
        return { data: eligible && disjunction === `program_id.eq.${id},slug.eq.${slug}` ? { id: target } : null, error: directError ? error : null };
      },
      then(accept, reject) {
        reads.push([table, filters, ids]);
        const status = archived ? 'archived' : published ? 'published' : 'draft';
        const eligible = disjunction === 'status.eq.draft,and(status.eq.published,is_active.eq.true)'
          ? status === 'draft' || (status === 'published' && active)
          : filters.status === status && active && hasLessons;
        const data = mapped && ids?.includes('mapped') && eligible ? [{ id: 'mapped' }] : [];
        return Promise.resolve({ data, error: targetError ? error : null }).then(accept, reject);
      },
    };
    return q;
  } };
  return { db, reads };
}

test('authoritative program UUID and real slug are both retained for a published direct course', async () => {
  const { db, reads } = fixture();
  assert.equal(await resolve(db, slug, 'learner', id), target);
  assert.deepEqual(reads[0], ['programs', {id}, '']);
});
test('only a verified preview resolves an explicitly mapped draft without published lessons', async () => {
  const { db } = fixture({ published: false, active: false, hasLessons: false, mapped: true });
  assert.equal(await resolve(db, slug, 'learner', id), null);
  assert.equal(await resolve(db, slug, 'verified-preview', id), 'mapped');
  for (const unavailable of [{ published: true, active: false }, { archived: true, active: false }]) {
    const course = fixture({ ...unavailable, mapped: true });
    assert.equal(await resolve(course.db, slug, 'verified-preview', id), null);
  }
  const unassigned = fixture({ published: false, hasLessons: false, mapped: false });
  assert.equal(await resolve(unassigned.db, slug, 'verified-preview', id), null);
});

for (const options of [{mappingError:true}, {targetError:true,mapped:true}]) {
  test(`failed ${options.mappingError?'mapping':'mapped target'} read uses only published direct fallback`, async () => {
    const {db} = fixture(options);
    assert.equal(await resolve(db, slug, 'learner', id), target);
  });
}
for (const options of [{mappingError:true, published:false}, {mappingError:true,active:false}, {mappingError:true,hasLessons:false}, {mappingError:true,directError:true}]) {
  test(`failed mapping never exposes an unavailable direct course: ${JSON.stringify(options)}`, async () => {
    assert.equal(await resolve(fixture(options).db, slug, 'learner', id), null);
  });
}

test('runtime passes the stored program ID independently from the actual slug', async () => {
  const { db, reads } = fixture();
  const runtimeDb = { from(table) {
    if (table !== 'program_enrollments' && table !== 'apprentice_placements') return db.from(table);
    const q = {select:()=>q,eq:()=>q,or:()=>q,in:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:table==='program_enrollments'?{id:'enroll',user_id:'learner',program_id:id,program_slug:slug,course_id:null}:null,error:null})};
    return q;
  } };
  const runtime = load('../lib/apprenticeship/runtime-context.ts', 'export async function resolveApprenticeshipRuntimeContext', 'export function assertOperationalPlacement', 'resolveApprenticeshipRuntimeContext', { OPERATIONAL_ENROLLMENT_STATUSES:['active'], resolveCourseIdFromDb:resolve, resolveRegisteredProgramContract:async()=>null });
  assert.equal((await runtime(runtimeDb,{userId:'learner',requireRegisteredStandard:false})).enrollment.course_id,target);
  assert.deepEqual(reads[0],['programs',{id},'']);
});

for (const assigned of ['individual', null]) {
  test(`dashboard ${assigned?'keeps individual course and never calls mapping':'uses mapping only without an assignment'}`, async () => {
    const lookedUp = [];
    let mappingCalls = 0;
    const db = {auth:{getUser:async()=>({data:{user:{id:'learner'}}})},from(table){const q={select:()=>q,eq(k,v){lookedUp.push([table,k,v]);return q;},maybeSingle:async()=>({data:null,error:null})};return q;}};
    const dashboard = load('../lib/apprenticeship/load-apprenticeship-dashboard.ts', 'export async function loadApprenticeshipDashboard', null, 'loadApprenticeshipDashboard', {
      loadApprenticePortalData:async()=>({enrollment:{course_id:assigned,program_id:id},config:{label:'Course'}}), getProgramDashboardExtras:()=>({}), complianceLinksForProgram:()=>[], createClient:async()=>db,
      getVerifiedUser:async(client)=>{ const { data } = await client.auth.getUser(); return { status: data?.user ? 'authenticated' : 'unauthenticated', user: data?.user ?? null, error: null, refreshed: false }; },
      resolveCourseIdFromDb:async()=>{mappingCalls++;return 'mapped';},
      loadPublishedLessonProgress:async(_db,course,user)=>{lookedUp.push(['progress',course,user]);return {totalLessons:3,completedLessons:2,percent:67};},
      resolveCourseEntryLinks:async(_db,course,user)=>{lookedUp.push(['links',course,user]);return {courseHref:`/lms/courses/${course}`,workbookHref:'/workbook',continueHref:'/lesson'};},
    });
    const expected = assigned ?? 'mapped';
    const result = await dashboard(slug);
    assert.equal(result.rti.courseId,expected);
    assert.equal(result.rti.courseHref,`/lms/courses/${expected}`);
    assert.equal(result.rti.progressPercent,67);
    assert.equal(mappingCalls,assigned?0:1);
    assert.ok(lookedUp.some(row=>row.join('|')===`lms_progress|course_id|${expected}`));
    assert.ok(lookedUp.some(row=>row.join('|')===`progress|${expected}|learner`));
    assert.ok(lookedUp.some(row=>row.join('|')===`links|${expected}|learner`));
  });
}
