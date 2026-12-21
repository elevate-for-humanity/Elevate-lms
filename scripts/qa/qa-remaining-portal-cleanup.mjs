import { verifyRetiredAuth } from './verify-retired-auth.mjs';
import { validateQaAuthInventoryPage } from './qa-auth-inventory-pagination.mjs';

export async function cleanupRemainingPortalFixtures({db,state,runId,isolatedQa}) {
  const roleByKind = { admin:'admin', employer:'employer', instructor:'instructor', staff:'staff', 'case-manager':'case_manager' };
  const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const requireBinding = (condition,label) => { if (!condition) throw new Error(`QA cleanup rejected ${label}`); };
  const marker = `qa-portal-e2e-${runId}`;
  requireBinding(typeof runId === 'string' && /^[0-9]+(?:-[a-z0-9]+)*$/i.test(runId) && state?.runId === runId && Array.isArray(state.users), 'invalid or mismatched run receipt');
  const seenIds = new Set(), seenKinds = new Set();
  for (const u of state.users) {
    requireBinding(u && Object.hasOwn(roleByKind,u.kind) && u.role === roleByKind[u.kind] && uuid(u.id) && u.email === `${marker}-${u.kind}@qa.invalid` && !seenIds.has(u.id) && !seenKinds.has(u.kind), 'non-fixture or duplicate identity');
    seenIds.add(u.id); seenKinds.add(u.kind);
    if (u.kind === 'employer') {
      requireBinding((!u.employerId && !u.documentId && !u.objectPath) || (uuid(u.employerId) && uuid(u.documentId) && u.objectPath === `${u.id}/qa/${runId}.pdf`), 'employer fixture receipt');
    } else requireBinding(!u.employerId && !u.documentId && !u.objectPath, 'unexpected employer fields');
    if (u.kind === 'case-manager') requireBinding(!u.applicationId || uuid(u.applicationId), 'case manager application receipt');
    else requireBinding(!u.applicationId, 'unexpected case manager fields');
  }

  // Auth creation can succeed remotely before its local receipt is written.
  // A partial journal must never certify cleanup without checking for those
  // deterministic identities. Complete journals already cover every role.
  const missingEmails = new Set(Object.keys(roleByKind)
    .filter(kind => !seenKinds.has(kind))
    .map(kind => `${marker}-${kind}@qa.invalid`));
  if (missingEmails.size) {
    const perPage = 100;
    let exhausted = false;
    const seenPages = new Set();
    for (let page = 1; page <= 250; page++) {
      const {data,error} = await db.auth.admin.listUsers({page,perPage});
      if (error || !Array.isArray(data?.users)) {
        throw new Error('QA cleanup could not verify incomplete Auth receipt inventory');
      }
      if (data.users.some(user => !user.deleted_at && missingEmails.has(String(user.email || '').toLowerCase()))) {
        throw new Error('QA cleanup incomplete: unjournaled remaining-portal Auth identity; exact-run reconciliation required');
      }
      if (validateQaAuthInventoryPage(data, page, perPage, seenPages)) {
        exhausted = true;
        break;
      }
    }
    if (!exhausted) throw new Error('QA cleanup Auth inventory exceeded its bounded verification limit');
  }

  const checked = async (promise,label,optional=false) => {
    const result=await promise;
    if (result?.error) {
      if (optional && isolatedQa && ['PGRST205','42P01'].includes(String(result.error.code))) return [];
      throw new Error(`QA cleanup ${label}: ${result.error.message || result.error.code || 'unknown error'}`);
    }
    return result?.data;
  };
  const read=(table,key,value,columns='*')=>checked(db.from(table).select(columns).eq(key,value).maybeSingle(),`read ${table}`);
  const authMissing=error=>error?.status===404||error?.code==='user_not_found';
  const getAuth=async id=>{const {data,error}=await db.auth.admin.getUserById(id); if(error&&!authMissing(error))throw new Error(`QA cleanup read Auth: ${error.message}`);return data?.user||null;};
  const scopes=[];
  // Complete ownership preflight for every receipt before issuing any delete.
  for (const u of state.users) {
    const auth=await getAuth(u.id);
    if(auth) {
      requireBinding(auth.id===u.id,'Auth ID');
      if(!auth.deleted_at) requireBinding(auth.email===u.email && auth.app_metadata?.qa_e2e===true && String(auth.app_metadata?.qa_run_id)===runId && auth.app_metadata?.role===u.role,'Auth run ownership');
    }
    const profile=await read('profiles','id',u.id,'id,email,role');
    if(profile) requireBinding(profile.email===u.email&&profile.role===u.role,'profile ownership');
    if(u.employerId) {
      const employer=await read('employers','id',u.employerId,'id,owner_user_id,email,notes,company_name');
      // The employer-onboarding acceptance test renames the provisioned company to '[QA E2E] Employer workflow'
      // and saves it through the UI; teardown ownership stays pinned by owner_user_id + email + the immutable
      // run marker in notes, and the company name must be the provisioned QA name or that one legitimate rename.
      if(employer) requireBinding(employer.owner_user_id===u.id&&employer.email===u.email&&employer.notes===`Disposable employer workflow fixture ${marker}`&&(employer.company_name===`[QA E2E] ${marker}`||employer.company_name==='[QA E2E] Employer workflow'),'employer ownership');
      const doc=await read('documents','id',u.documentId,'id,user_id,owner_id,owner_type,storage_path,metadata');
      if(doc) requireBinding(doc.user_id===u.id&&doc.owner_id===u.employerId&&doc.owner_type==='employer'&&doc.storage_path===u.objectPath&&String(doc.metadata?.qa_run_id)===runId,'document ownership');
      const progress=await checked(db.from('employer_onboarding_progress').select('user_id,employer_id').eq('employer_id',u.employerId),'read employer progress');
      requireBinding((progress||[]).every(row=>row.user_id===u.id),'employer progress ownership');
    }
    if(u.kind==='case-manager') {
      const manager=await read('case_managers','id',u.id,'id,email');
      if(manager) requireBinding(manager.email===u.email,'case manager ownership');
      const assignments=await checked(db.from('case_manager_assignments').select('application_id,case_manager_id').eq('case_manager_id',u.id),'read case manager assignments');
      requireBinding((assignments||[]).every(row=>row.application_id===u.applicationId),'case manager assignment ownership');
      if(u.applicationId) {
        const app=await read('applications','id',u.applicationId,'id,email');
        if(app) requireBinding(app.email===`${marker}-participant@qa.invalid`,'application ownership');
        const owners=await checked(db.from('case_manager_assignments').select('application_id,case_manager_id').eq('application_id',u.applicationId),'read application assignments');
        requireBinding((owners||[]).every(row=>row.case_manager_id===u.id),'application assignment ownership');
      }
    }
    scopes.push({u,active:!!auth&&!auth.deleted_at});
  }
  const assertGone=async (query,label,optional=false)=>{const data=await checked(query.limit(1),`verify ${label}`,optional);if((data||[]).length)throw new Error(`QA cleanup incomplete: ${label}`);};
  for(const {u,active} of scopes) {
    if(u.employerId) {
      await checked(db.from('documents').delete().eq('id',u.documentId).eq('user_id',u.id).eq('owner_id',u.employerId),'delete employer document');
      const folder=`${u.id}/qa`, filename=`${runId}.pdf`, storage=db.storage.from('documents');
      const existing=await checked(storage.list(folder,{search:filename}),'list employer fixture object');
      if((existing||[]).some(row=>row.name===filename)) await checked(storage.remove([u.objectPath]),'remove employer fixture object');
      const remaining=await checked(storage.list(folder,{search:filename}),'verify employer fixture object');
      if((remaining||[]).some(row=>row.name===filename))throw new Error('QA cleanup incomplete: employer storage object');
      await checked(db.from('employer_onboarding_progress').delete().eq('user_id',u.id).eq('employer_id',u.employerId),'delete employer progress');
      await checked(db.from('employer_onboarding').delete().eq('employer_id',u.employerId),'delete employer onboarding');
      await checked(db.from('employers').delete().eq('id',u.employerId).eq('owner_user_id',u.id),'delete employer');
      await assertGone(db.from('documents').select('id').eq('id',u.documentId),'employer document');
      await assertGone(db.from('employer_onboarding_progress').select('employer_id').eq('employer_id',u.employerId),'employer progress');
      await assertGone(db.from('employer_onboarding').select('employer_id').eq('employer_id',u.employerId),'employer onboarding');
      await assertGone(db.from('employers').select('id').eq('id',u.employerId),'employer');
    }
    if(u.kind==='case-manager') {
      if(u.applicationId) {
        await checked(db.from('case_manager_assignments').delete().eq('case_manager_id',u.id).eq('application_id',u.applicationId),'delete case manager assignment');
        await checked(db.from('applications').delete().eq('id',u.applicationId).eq('email',`${marker}-participant@qa.invalid`),'delete case manager application');
        await checked(db.from('platform_events').delete().eq('event_type','application.submitted').eq('subject_type','application').eq('subject_id',u.applicationId),'delete application event',true);
        await assertGone(db.from('applications').select('id').eq('id',u.applicationId),'case manager application');
        await assertGone(db.from('platform_events').select('id').eq('event_type','application.submitted').eq('subject_type','application').eq('subject_id',u.applicationId),'application event',true);
      }
      await checked(db.from('case_managers').delete().eq('id',u.id).eq('email',u.email),'delete case manager');
      await assertGone(db.from('case_manager_assignments').select('application_id').eq('case_manager_id',u.id),'case manager assignment');
      await assertGone(db.from('case_managers').select('id').eq('id',u.id),'case manager');
    }
    if(active) {
      const {error}=await db.auth.admin.deleteUser(u.id,true);
      if(error&&!authMissing(error))throw new Error(`QA cleanup soft-delete Auth: ${error.message}`);
    }
    await verifyRetiredAuth(db.auth.admin, u.id);
    await checked(db.from('profiles').delete().eq('id',u.id).eq('email',u.email).eq('role',u.role),'delete fixture profile');
    await assertGone(db.from('profiles').select('id').eq('id',u.id),'fixture profile');
    const auth=await getAuth(u.id);
    if(auth&&!auth.deleted_at)throw new Error('QA cleanup incomplete: Auth identity remains active');
  }
}

