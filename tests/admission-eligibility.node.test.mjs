import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { isStateFunded } from '../lib/learner/approved-paid-admission.mjs';

// Exercise the approval pipeline with database/auth boundaries replaced, not a
// duplicate implementation of its admission or eligibility decisions.

// Build the SSN helpers from their real source (lib/security/ssn.ts) with the
// same extract-and-eval transforms used for every module in this harness: the
// identity assembler below imports them, so they must be the production
// implementations, not stand-ins. ssn.ts's own imports are crypto and logger;
// its remaining names (getSSNSalt, hashSSN, getSSNLast4, maskSSN) are
// module-internal and come along with the module source.
const ssnSource = readFileSync(new URL('../lib/security/ssn.ts', import.meta.url), 'utf8');
const ssnExecutable = stripTypeScriptTypes(ssnSource.replace(/^import .*;\n/gm, '')).replace(/^export /gm, '');
const { isValidSSN, prepareSSNForStorage } = new Function('crypto', 'logger',
  `${ssnExecutable}\nreturn { isValidSSN, prepareSSNForStorage };`)(
  crypto,
  { info() {}, warn() {}, error() {} },
);

// Build assembleApplicationIdentity from its real source
// (lib/identity/application-identity.ts) the same way. Its imports are logger
// plus the SSN helpers above; its other names (evaluateIdentityPacket,
// linkStagedIdentityDocuments, documentPart, IDENTITY_PARTS,
// APPLICATION_AUTO_VERIFICATION_PROVIDER) are module-internal and come along
// with the module source. approveApplication has called this since PR #3191,
// so the harness must supply it in the eval scope like every other import.
const identitySource = readFileSync(new URL('../lib/identity/application-identity.ts', import.meta.url), 'utf8');
const identityExecutable = stripTypeScriptTypes(identitySource.replace(/^import .*;\n/gm, '')).replace(/^export /gm, '');
const assembleApplicationIdentity = new Function('logger', 'isValidSSN', 'prepareSSNForStorage',
  `${identityExecutable}\nreturn assembleApplicationIdentity;`)(
  { info() {}, warn() {}, error() {} }, isValidSSN, prepareSSNForStorage,
);

// Execute the real tenant resolver after it was extracted from approve.ts.
// Keep the server environment boundary deterministic, not the ownership logic.
const tenantSource = readFileSync(new URL('../lib/enrollment/primary-tenant.ts', import.meta.url), 'utf8');
const tenantExecutable = stripTypeScriptTypes(tenantSource.replace(/^import .*;\n/gm, '')).replace(/^export /gm, '');
const primaryProfileTenant = new Function('resolveServerSupabaseRawEnv',
  `${tenantExecutable}\nreturn primaryProfileTenant;`)(
  () => ({ url: 'https://cuxzzpsyufcewtmicszk.supabase.co' }),
);

const source = readFileSync(new URL('../lib/enrollment/approve.ts', import.meta.url), 'utf8');
const executable = stripTypeScriptTypes(source.replace(/^import .*;\n/gm, '')).replace(/^export /gm, '');
const approve = new Function('logger', 'attachPartnerRouting', 'cachePortalTypeForEnrollment',
  'ensureDigitalBinder', 'randomBytes', 'primaryProfileTenant',
  'generateEnrollmentPasswordSetupLink', 'assembleApplicationIdentity', 'isStateFunded',
  'createApplicationPaymentLink', 'findPaidApplicationInvoice', 'isFundedFundingType',
  `${executable}\nreturn approveApplication;`)(
  { info() {}, warn() {}, error() {} }, async () => {}, async () => {},
  async () => ({ binderId: 'binder' }),
  () => Buffer.from('0123456789abcdef'),
  primaryProfileTenant,
  async () => 'https://app.elevateforhumanity.org/reset-password',
  assembleApplicationIdentity, isStateFunded,
  // Application payment gate helpers (lib/enrollment/application-payment.ts).
  // Every call in this harness bypasses the payment gate, so the link/lookup
  // stand-ins are never exercised here; isFundedFundingType runs on every
  // approval, so it mirrors the production funded-path list.
  async () => null,
  async () => null,
  (fundingType) => {
    const value = String(fundingType ?? '').toLowerCase();
    return ['wioa', 'wrg', 'workone', 'workforce', 'employer', 'agency', 'grant',
      'scholarship', 'dol', 'jri', 'apprenticeship', 'unsure'].some((funded) => value.includes(funded));
  },
);

for (const eligibility of ['incomplete', 'conditional_review', 'eligible', 'ineligible', null]) {
  for (const fundingType of ['self_pay', 'wioa']) {
    test(`${fundingType} admission preserves independently reviewed eligibility: ${eligibility}`, async () => {
      const application = {
        id: 'application', status: 'under_review', email: 'learner@example.test',
        program_id: 'program', program_slug: 'bookkeeping', eligibility_status: eligibility,
        funding_verified: false, has_workone_approval: false,
      };
      const writes = [];
      const db = { from(table) {
        let operation;
        const query = {
          select() { return query; }, eq() { return query; }, in() { return query; },
          is() { return query; }, order() { return query; }, limit() { return query; },
          update(payload) { operation = payload; writes.push({ table, payload }); return query; },
          upsert(payload) { operation = payload; writes.push({ table, payload }); return query; },
          maybeSingle() { return Promise.resolve({ data: table === 'applications' ? application :
            table === 'profiles' ? { id: 'learner', tenant_id: 'tenant' } :
            table === 'programs' ? { slug: 'bookkeeping', tenant_id: 'tenant' } :
            { id: 'enrollment' }, error: null }); },
          then(resolve, reject) {
            if (table === 'applications' && operation) Object.assign(application, operation);
            return Promise.resolve({ data: [], error: null }).then(resolve, reject);
          },
        };
        return query;
      } };
      const result = await approve(db, { applicationId: application.id, programId: 'program', fundingType, bypassPaymentGate: true });
      assert.equal(result.success, true);
      assert.equal(result.enrollmentId, 'enrollment');
      assert.equal(application.status, 'approved');
      assert.equal(application.eligibility_status, eligibility);
      assert.equal(application.funding_verified, false);
      assert.equal(application.has_workone_approval, false);
      const enrollment = writes.find(write => write.table === 'program_enrollments').payload;
      assert.equal(enrollment.enrollment_state, fundingType === 'wioa' ? 'pending_funding_verification' : 'active');
      assert.equal(enrollment.funding_verified, false);
      assert.ok(writes.some(write => write.table === 'profiles' && write.payload.enrollment_status === 'active'));
    });
  }
}


test('new learner profile inherits canonical program tenant before enrollment', async () => {
  const application = {
    id: 'application',
    status: 'under_review',
    email: 'new-learner@example.test',
    first_name: 'New',
    last_name: 'Learner',
    program_id: 'program',
    program_slug: 'stale-slug',
    funding_verified: false,
    has_workone_approval: false,
  };
  const writes = [];
  let authCreateCount = 0;
  let authCreateInput;
  const atomicCalls = [];
  const db = {
    auth: {
      admin: {
        async listUsers() {
          return { data: { users: [] }, error: null };
        },
        async createUser(input) {
          authCreateCount += 1;
          authCreateInput = input;
          return { data: { user: { id: 'new-learner' } }, error: null };
        },
        async generateLink() {
          return { data: { properties: { action_link: 'https://example.test/recover' } }, error: null };
        },
        async deleteUser() {
          return { error: null };
        },
      },
    },
    from(table) {
      let operation;
      const query = {
        select() { return query; },
        eq() { return query; },
        in() { return query; },
        is() { return query; },
        order() { return query; },
        limit() { return query; },
        update(payload) {
          operation = payload;
          writes.push({ table, operation: 'update', payload });
          return query;
        },
        upsert(payload) {
          operation = payload;
          writes.push({ table, operation: 'upsert', payload });
          return query;
        },
        maybeSingle() {
          if (table === 'applications') return Promise.resolve({ data: application, error: null });
          if (table === 'profiles') return Promise.resolve({ data: null, error: null });
          if (table === 'programs') {
            return Promise.resolve({
              data: { slug: 'cna', tenant_id: 'tenant-qa' },
              error: null,
            });
          }
          if (table === 'program_enrollments') {
            return Promise.resolve({ data: { id: 'enrollment' }, error: null });
          }
          if (table === 'provider_sessions_staging') {
            return Promise.resolve({ data: null, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          if (table === 'applications' && operation) Object.assign(application, operation);
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name, args) {
      atomicCalls.push({ name, args });
      return { data: { status: 'approved' }, error: null };
    },
  };

  const result = await approve(db, {
    applicationId: application.id,
    programId: 'program',
    bypassPaymentGate: true,
  });

  assert.equal(result.success, true);
  assert.equal(authCreateCount, 1);
  assert.deepEqual(authCreateInput.app_metadata, {
    tenant_id: 'tenant-qa',
    role: 'student',
  });
  assert.equal(application.program_slug, 'cna');
  assert.deepEqual(atomicCalls, [
    {
      name: 'approve_application_and_grant_access_atomic',
      args: { p_application_id: application.id, p_actor_user_id: 'new-learner' },
    },
  ]);
  const profileWrite = writes.find(
    (write) => write.table === 'profiles' && write.operation === 'upsert',
  );
  assert.equal(profileWrite.payload.tenant_id, 'tenant-qa');
  assert.equal(profileWrite.payload.id, 'new-learner');
  assert.ok(
    writes.some(
      (write) =>
        write.table === 'program_enrollments' &&
        write.payload.program_id === 'program' &&
        write.payload.user_id === 'new-learner',
    ),
  );
});


test('nonstudent approval without a program uses the authorized primary tenant', async () => {
  const application = {
    id: 'employer-application',
    status: 'under_review',
    email: 'employer@example.test',
    first_name: 'Test',
    last_name: 'Employer',
    funding_verified: false,
    has_workone_approval: false,
  };
  const writes = [];
  let authCreateInput;
  const db = {
    auth: {
      admin: {
        async listUsers() {
          return { data: { users: [] }, error: null };
        },
        async createUser(input) {
          authCreateInput = input;
          return { data: { user: { id: 'new-employer' } }, error: null };
        },
        async generateLink() {
          return { data: { properties: { action_link: 'https://example.test/recover' } }, error: null };
        },
        async deleteUser() {
          return { error: null };
        },
      },
    },
    from(table) {
      let operation;
      const query = {
        select() { return query; },
        eq(column, value) {
          if (table === 'tenants') assert.deepEqual([column, value], ['slug', 'elevate-for-humanity']);
          return query;
        },
        in() { return query; },
        is() { return query; },
        order() { return query; },
        limit() { return query; },
        update(payload) {
          operation = payload;
          writes.push({ table, operation: 'update', payload });
          return query;
        },
        upsert(payload) {
          operation = payload;
          writes.push({ table, operation: 'upsert', payload });
          return query;
        },
        maybeSingle() {
          if (table === 'applications') return Promise.resolve({ data: application, error: null });
          if (table === 'tenants') {
            return Promise.resolve({ data: { id: 'primary-tenant' }, error: null });
          }
          if (table === 'profiles' || table === 'provider_sessions_staging') {
            return Promise.resolve({ data: null, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then(resolve, reject) {
          if (table === 'applications' && operation) Object.assign(application, operation);
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const result = await approve(db, {
    applicationId: application.id,
    role: 'employer',
    bypassPaymentGate: true,
  });

  assert.equal(result.success, true);
  assert.equal(result.enrollmentId, null);
  assert.deepEqual(authCreateInput.app_metadata, {
    tenant_id: 'primary-tenant',
    role: 'employer',
  });
  const profileWrite = writes.find(
    (write) => write.table === 'profiles' && write.operation === 'upsert',
  );
  assert.equal(profileWrite.payload.tenant_id, 'primary-tenant');
  assert.equal(profileWrite.payload.role, 'employer');
  assert.equal(
    writes.some((write) => write.table === 'program_enrollments'),
    false,
  );
});


// Identity-packet coverage (Dec 7, 2026 line-by-line audit): every approval
// calls assembleApplicationIdentity, and the Dec 7 owner rule is that a
// complete application packet auto-approves identity — no manual review.
// The recording database below answers the staged-document lookups (by
// application id, or unlinked rows) with nothing and the packet lookup (by
// user) with the rows each test sets, so the assembly path runs end to end
// instead of dying silently on a missing mock method.
function identityDb({ application, profile, packetDocuments, ssnLast4 }) {
  const writes = [];
  const db = { from(table) {
    const filters = [];
    let operation;
    let opPayload;
    const query = {
      select() { return query; },
      eq(col, val) { filters.push([col, val]); return query; },
      in(col, vals) { filters.push([col, vals]); return query; },
      is(col, val) { filters.push([col, val]); return query; },
      order() { return query; },
      limit() { return query; },
      update(payload) { operation = 'update'; opPayload = payload; writes.push({ table, operation, payload }); return query; },
      upsert(payload) { operation = 'upsert'; opPayload = payload; writes.push({ table, operation, payload }); return query; },
      insert(payload) { operation = 'insert'; opPayload = payload; writes.push({ table, operation, payload }); return query; },
      maybeSingle() {
        if (table === 'applications') return Promise.resolve({ data: application, error: null });
        if (table === 'profiles') return Promise.resolve({ data: profile, error: null });
        if (table === 'programs') return Promise.resolve({ data: { slug: 'bookkeeping', tenant_id: 'tenant' }, error: null });
        if (table === 'secure_identity') return Promise.resolve({ data: ssnLast4 ? { ssn_last4: ssnLast4 } : null, error: null });
        if (table === 'program_enrollments') return Promise.resolve({ data: { id: 'enrollment' }, error: null });
        return Promise.resolve({ data: null, error: null });
      },
      then(resolve, reject) {
        if (table === 'applications' && operation === 'update') Object.assign(application, opPayload);
        if (table === 'documents') {
          const byUser = filters.some(([col, val]) => col === 'user_id' && val === 'learner');
          return Promise.resolve({ data: byUser ? packetDocuments : [], error: null }).then(resolve, reject);
        }
        return Promise.resolve({ data: [], error: null }).then(resolve, reject);
      },
    };
    return query;
  } };
  return { db, writes };
}

function identityApplication() {
  return {
    id: 'application', status: 'under_review', email: 'learner@example.test',
    first_name: 'Ada', last_name: 'Learner',
    date_of_birth: '1990-04-12', address: '10 Main St', city: 'Indianapolis', state: 'IN', zip: '46204',
    program_id: 'program', program_slug: 'bookkeeping', eligibility_status: 'eligible',
    funding_verified: false, has_workone_approval: false,
  };
}

function identityProfile() {
  return {
    id: 'learner', tenant_id: 'tenant',
    date_of_birth: null, address: null, city: null, state: null, zip: null, verified: false,
  };
}

function packetDoc(id, part, idType) {
  return {
    id, status: 'pending', verification_status: 'pending', verified: false,
    metadata: { identity_part: part, ...(idType ? { id_type: idType } : {}) },
  };
}

test('complete identity packet auto-approves identity at approval', async () => {
  const application = identityApplication();
  const { db, writes } = identityDb({
    application,
    profile: identityProfile(),
    packetDocuments: [
      packetDoc('doc-front', 'front', 'drivers_license'),
      packetDoc('doc-back', 'back'),
      packetDoc('doc-selfie', 'selfie'),
    ],
    ssnLast4: '6789',
  });

  const result = await approve(db, { applicationId: application.id, programId: 'program', bypassPaymentGate: true });

  assert.equal(result.success, true);
  // The profile is filled from the application packet where it was blank.
  const fill = writes.find((write) => write.table === 'profiles' && write.operation === 'update' && write.payload.date_of_birth);
  assert.ok(fill, 'expected a profile fill update carrying the application DOB');
  assert.equal(fill.payload.address, '10 Main St');
  assert.equal(fill.payload.city, 'Indianapolis');
  assert.equal(fill.payload.state, 'IN');
  assert.equal(fill.payload.zip, '46204');
  // The packet documents flip to approved.
  const docApproval = writes.find((write) => write.table === 'documents' && write.operation === 'update' && write.payload.status === 'approved');
  assert.ok(docApproval, 'expected the packet documents to be approved');
  assert.equal(docApproval.payload.verification_status, 'approved');
  assert.equal(docApproval.payload.verified, true);
  // An automatic verification record is created — application_auto, no manual review.
  const verification = writes.find((write) => write.table === 'id_verifications' && write.operation === 'insert');
  assert.ok(verification, 'expected an id_verifications insert');
  assert.equal(verification.payload.status, 'approved');
  assert.equal(verification.payload.provider, 'application_auto');
  assert.equal(verification.payload.id_type, 'drivers_license');
  assert.equal(verification.payload.metadata.auto_approved, true);
  assert.equal(verification.payload.metadata.application_id, 'application');
  // And the profile is marked verified.
  assert.ok(
    writes.some((write) => write.table === 'profiles' && write.operation === 'update' && write.payload.verified === true),
    'expected the profile verified flag to be set',
  );
});

test('incomplete identity packet fills the profile but does not auto-approve', async () => {
  const application = identityApplication();
  const { db, writes } = identityDb({
    application,
    profile: identityProfile(),
    packetDocuments: [
      packetDoc('doc-front', 'front', 'drivers_license'),
      packetDoc('doc-selfie', 'selfie'),
    ],
    ssnLast4: '6789',
  });

  const result = await approve(db, { applicationId: application.id, programId: 'program', bypassPaymentGate: true });

  // Admission itself is never blocked by an incomplete identity packet.
  assert.equal(result.success, true);
  // The profile fill still happens (assembly ran end to end).
  assert.ok(
    writes.some((write) => write.table === 'profiles' && write.operation === 'update' && write.payload.date_of_birth === '1990-04-12'),
    'expected the profile fill update',
  );
  // But nothing is approved: no verification record, no document approval,
  // no verified flag — the missing back of the license keeps it incomplete.
  assert.equal(writes.some((write) => write.table === 'id_verifications' && write.operation === 'insert'), false);
  assert.equal(writes.some((write) => write.table === 'documents' && write.operation === 'update' && write.payload.status === 'approved'), false);
  assert.equal(writes.some((write) => write.table === 'profiles' && write.operation === 'update' && write.payload.verified === true), false);
});

test('passport packet auto-approves without a back image', async () => {
  const application = identityApplication();
  const { db, writes } = identityDb({
    application,
    profile: identityProfile(),
    packetDocuments: [
      packetDoc('doc-front', 'front', 'passport'),
      packetDoc('doc-selfie', 'selfie'),
    ],
    ssnLast4: '6789',
  });

  const result = await approve(db, { applicationId: application.id, programId: 'program', bypassPaymentGate: true });

  assert.equal(result.success, true);
  const verification = writes.find((write) => write.table === 'id_verifications' && write.operation === 'insert');
  assert.ok(verification, 'expected an id_verifications insert for the passport packet');
  assert.equal(verification.payload.id_type, 'passport');
  assert.ok(
    writes.some((write) => write.table === 'profiles' && write.operation === 'update' && write.payload.verified === true),
    'expected the profile verified flag to be set',
  );
});
