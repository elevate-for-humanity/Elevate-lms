/**
 * Cleanup receipt for the learner/program-holder QA fixtures.
 *
 * The journal (the checkpointed state written at provision time) is the
 * authority for teardown: it names every fixture by id, and cleanup only
 * ever deletes journaled ids. Verification therefore uses targeted
 * per-fixture Auth lookups (auth.admin.getUserById — the same pattern
 * cleanup itself uses) instead of enumerating the Auth inventory.
 *
 * The previous implementation scanned the ENTIRE production Auth user
 * list to find ~6 fixtures. That scan paged past 23,000 users and died
 * deterministically on a single poisoned page (page 232, HTTP 500), and
 * because it ran before any deletion, every failure stranded the run's
 * fixtures and lengthened the inventory the next run had to scan.
 * Targeted lookups are O(fixtures), cannot be poisoned by unrelated
 * records, and keep verification meaningful at any inventory size.
 *
 * What targeted verification cannot see is a second Auth user carrying a
 * journaled email under a different id. Cleanup never deletes by email —
 * only by journaled id, after the per-id binding checks in
 * provision-learner-program-holder-e2e.mjs — so an unjournaled duplicate
 * is never a deletion risk; it is an orphan for manual reconciliation,
 * not something a receipt scan should gate teardown on.
 */
const baseRoles = [['learner','learner','student'], ['programHolder','program-holder','program_holder'], ['holderStudent','holder-student','student'], ['apprentice','apprentice','apprentice']];
const rosterKinds = ['holder-active-student','holder-completed-student'];
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/**
 * Validate the journaled receipt (run binding, fixture shape, dependent
 * ids) and return its entries. Pure state validation — no Auth access —
 * so cleanup can derive the exact deletion set before any mutation and
 * reserve Auth verification for after deletion.
 */
export function parseLearnerHolderReceipt({state,runId}) {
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
  for (const field of ['bookkeepingEnrollmentId','bookkeepingProgramId','bookkeepingSectionId','hvacEnrollmentId','apprenticeEnrollmentId','holderEnrollmentId','holderProgramId','holderId','qaProgramId'])
    if (state[field] != null && !uuid(state[field])) throw new Error('QA cleanup invalid dependent receipt');
  for (const {fixture} of entries) if (fixture.enrollmentId != null && !uuid(fixture.enrollmentId)) throw new Error('QA cleanup invalid roster enrollment receipt');
  return entries;
}

const authMissing = error => error?.status === 404 || error?.code === 'user_not_found';

/**
 * Verify every journaled fixture against Auth by id. An absent identity
 * (404) or a soft-deleted one reconciles with the journal — teardown may
 * already have removed it, and soft deletion redacts the metadata that
 * could be checked. A present, active identity must match the journal
 * exactly: email, qa_e2e flag, owning run and role.
 */
export async function verifyLearnerHolderReceipt({db,state,runId}) {
  const entries = parseLearnerHolderReceipt({state,runId});
  for (const entry of entries) {
    const { data, error } = await db.auth.admin.getUserById(entry.fixture.id);
    if (error) {
      if (authMissing(error)) continue;
      const status = Number.isInteger(error?.status) ? error.status : 'unknown';
      throw new Error(`QA cleanup could not verify Auth identity (${entry.kind}, status=${status})`);
    }
    const user = data?.user;
    if (!user || user.deleted_at) continue;
    if (user.id !== entry.fixture.id || String(user.email || '').toLowerCase() !== entry.fixture.email ||
        user.app_metadata?.qa_e2e !== true || String(user.app_metadata?.qa_run_id) !== runId ||
        user.app_metadata?.role !== entry.role)
      throw new Error('QA cleanup unjournaled or mismatched Auth identity; exact-run reconciliation required');
  }
  return entries;
}
