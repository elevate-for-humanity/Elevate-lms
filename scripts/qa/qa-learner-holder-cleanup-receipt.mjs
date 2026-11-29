import { validateQaAuthInventoryPage } from './qa-auth-inventory-pagination.mjs';

const baseRoles = [['learner','learner','student'], ['programHolder','program-holder','program_holder'], ['holderStudent','holder-student','student'], ['apprentice','apprentice','apprentice']];
const rosterKinds = ['holder-active-student','holder-completed-student'];
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export async function verifyLearnerHolderReceipt({db,state,runId}) {
  if (!/^[0-9]+(?:-[a-z0-9]+)*$/i.test(runId) || state?.runId !== runId || state.marker !== `qa-portal-e2e-${runId}`)
    throw new Error('QA cleanup rejected mismatched run receipt');
  if (state.holderRoster != null && !Array.isArray(state.holderRoster)) throw new Error('QA cleanup invalid roster receipt');
  const entries=baseRoles.flatMap(([key,kind,role])=>state[key] ? [{key,kind,role,fixture:state[key]}] : []);
  for (const fixture of state.holderRoster ?? []) {
    if (!rosterKinds.includes(fixture?.kind)) throw new Error('QA cleanup missing or invalid roster kind; exact-run reconciliation required');
    entries.push({key:fixture.kind,kind:fixture.kind,role:'student',fixture});
  }
  const ids=new Set(), kinds=new Set();
  for (const {kind,fixture} of entries) {
    if (!uuid(fixture.id) || fixture.email !== `${state.marker}-${kind}@qa.invalid` || ids.has(fixture.id) || kinds.has(kind))
      throw new Error('QA cleanup invalid or duplicate fixture receipt');
    ids.add(fixture.id); kinds.add(kind);
  }
  for (const field of ['hvacEnrollmentId','apprenticeEnrollmentId','holderEnrollmentId','holderProgramId','holderId','qaProgramId'])
    if (state[field] != null && !uuid(state[field])) throw new Error('QA cleanup invalid dependent receipt');
  for (const {fixture} of entries) if (fixture.enrollmentId != null && !uuid(fixture.enrollmentId)) throw new Error('QA cleanup invalid roster enrollment receipt');
  const allowed = new Set([...baseRoles.map(([,kind])=>kind),...rosterKinds].map(kind=>`${state.marker}-${kind}@qa.invalid`));
  const byEmail = new Map(entries.map(entry=>[entry.fixture.email,entry]));
  const observed=new Set();
  const perPage=100;
  const seenPages = new Set();
  for (let page=1;page<=250;page++) {
    const {data,error}=await db.auth.admin.listUsers({page,perPage});
    if (error || !Array.isArray(data?.users)) throw new Error('QA cleanup could not verify Auth inventory');
    for (const user of data.users) {
      const email=String(user.email||'').toLowerCase();
      if (user.deleted_at || !allowed.has(email)) continue;
      const entry=byEmail.get(email);
      if (!entry || user.id !== entry.fixture.id || observed.has(email) || user.app_metadata?.qa_e2e !== true ||
          String(user.app_metadata?.qa_run_id) !== runId || user.app_metadata?.role !== entry.role)
        throw new Error('QA cleanup unjournaled or mismatched Auth identity; exact-run reconciliation required');
      observed.add(email);
    }
    if (validateQaAuthInventoryPage(data, page, perPage, seenPages)) return entries;
  }
  throw new Error('QA cleanup Auth inventory exceeded bounded verification limit');
}
