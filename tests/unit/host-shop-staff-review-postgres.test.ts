// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

const reviewer = randomUUID();
const application = randomUUID();
const queue = randomUUID();
const migration = readFileSync(
  'supabase/migrations/20261214051500_host_shop_staff_review.sql',
  'utf8',
);
const db = new PGlite();

beforeAll(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema storage;
    create table storage.objects(bucket_id text, name text);
    create table profiles(id uuid, role text, tenant_id uuid);
    create table review_queue (
      id uuid, queue_type text, subject_type text, subject_id uuid, assigned_to uuid,
      status text, resolved_by uuid, resolved_at timestamptz, resolution text
    );
    create table host_shop_applications (
      id uuid, email text, status text, approved_by text, application_fee_status text,
      intake jsonb, license_info jsonb, approved_at timestamptz, rejected_reason text,
      rejected_at timestamptz, updated_at timestamptz
    );
    create table partners (
      id uuid, partner_application_id uuid, contact_email text, approval_status text,
      status text, account_status text, license_number text, supervisor_name text,
      supervisor_license_number text, supervisor_years_licensed int,
      has_general_liability bool, can_supervise_and_verify bool, workers_comp_status text,
      verification_status text, documents_verified bool, verification_details jsonb,
      approved_by uuid, approved_at timestamptz, updated_at timestamptz
    );
    create table host_shop_partnerships (
      partner_id uuid, application_id uuid, shop_id uuid, owner_id uuid, id uuid, status text,
      metadata jsonb, portal_access_enabled bool, updated_at timestamptz
    );
    create table partner_users(partner_id uuid, user_id uuid, role text, status text);
    create table shops(id uuid, partner_id uuid, tenant_id uuid);
    create table partner_documents (
      partner_id uuid, document_type text, file_url text, status text, storage_bucket text,
      expiration_date date
    );

    ${migration}
  `);
}, 30_000);

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.exec(`
    truncate profiles,review_queue,host_shop_applications,partners,host_shop_partnerships,
      partner_users,shops,partner_documents,storage.objects;

    do $$
    declare
      reviewer uuid:='${reviewer}';
      tenant uuid:=gen_random_uuid();
      owner_id uuid:=gen_random_uuid();
      shop uuid:=gen_random_uuid();
      partner uuid:=gen_random_uuid();
      application uuid:='${application}';
      queue uuid:='${queue}';
    begin
      insert into profiles values(reviewer,'admin',tenant);
      insert into review_queue values(queue,'host_shop_review','host_shop_application',application,null,'open');
      insert into host_shop_applications values(
        application,'fixture','submitted',null,'not_required',
        '{"acknowledgements":{"mou":true,"verificationConsent":true,"signatureCertification":true},
          "authorizedSigner":{"name":"test","signedAt":"2026-12-13T13:00:00Z"}}',
        '{"shopLicenseDocument":"1","liabilityInsuranceDocument":"2","workersCompDocument":"3",
          "supervisor":{"licenseDocument":"4"},"einDocument":"5"}'
      );
      insert into partners values(
        partner,application,'fixture','pending','active','conditional_access',
        'x','x','x',1,true,true,'covered'
      );
      insert into host_shop_partnerships values(partner,application,shop,owner_id,gen_random_uuid(),'pending');
      insert into shops values(shop,partner,tenant);
      insert into partner_users values(partner,owner_id,'partner_admin','active');
      insert into partner_documents select partner,doc,n::text,'pending','documents'
        from unnest(array[
          'barbershop_license','liability_insurance','workers_comp','supervisor_license','ein_letter'
        ]) with ordinality t(doc,n);

      insert into storage.objects select 'documents',generate_series(1,5)::text;
    end;
    $$;
  `);
});

async function decide(checked: boolean | null = true, reason: string | null = null) {
  const result = await db.query("select resolve_host_shop_review($1,$2,'approve',$3,$4) as id", [
    queue,
    reviewer,
    reason,
    checked,
  ]);
  return result.rows;
}

// Include all rows, server timestamps and tuple versions. Rewriting a record
// to the same values, duplicating it or silently deleting it all fail equality.
async function snapshot() {
  const tables = [
    'review_queue',
    'host_shop_applications',
    'partners',
    'host_shop_partnerships',
    'shops',
    'partner_users',
    'partner_documents',
    'storage.objects',
  ];
  const rows: Record<string, unknown[]> = {};
  for (const table of tables) {
    rows[table] = (
      await db.query(`select xmin::text as version, * from ${table} order by ctid`)
    ).rows;
  }
  return rows;
}

async function expectBlocked(
  error: RegExp,
  checked: boolean | null = true,
  reason: string | null = null,
) {
  const before = await snapshot();
  await expect(decide(checked, reason)).rejects.toThrow(error);
  expect(await snapshot()).toEqual(before);
}

it('only prepares the record for review when all five documents arrive', async () => {
  await db.exec('select evaluate_host_shop_verification(id) from partners');
  const rows = await snapshot();
  expect(rows.partners).toMatchObject([
    {
      approval_status: 'pending',
      account_status: 'conditional_access',
      verification_status: 'ready_for_review',
    },
  ]);
  expect(rows.host_shop_applications).toMatchObject([{ status: 'submitted', approved_by: null }]);
  expect(rows.review_queue).toMatchObject([{ status: 'open', resolved_by: null }]);
  expect(rows.host_shop_partnerships).toMatchObject([{ status: 'pending' }]);
});

const categories = [
  'barbershop_license',
  'liability_insurance',
  'workers_comp',
  'supervisor_license',
  'ein_letter',
];
for (const category of categories) {
  it(`blocks a missing ${category} document row`, async () => {
    await db.query('delete from partner_documents where document_type=$1', [category]);
    await expectBlocked(/Incomplete host shop evidence/);
  });

  it(`blocks a missing ${category} storage object`, async () => {
    await db.query(
      'delete from storage.objects where name=(select file_url from partner_documents where document_type=$1)',
      [category],
    );
    await expectBlocked(/Missing or expired host documents/);
  });

  it(`blocks an expired ${category}`, async () => {
    await db.query(
      'update partner_documents set expiration_date=current_date-1 where document_type=$1',
      [category],
    );
    await expectBlocked(/Missing or expired host documents/);
  });

  it(`blocks a different stored file substituted for ${category}`, async () => {
    await db.exec("insert into storage.objects values('documents','different-file')");
    await db.query(
      "update partner_documents set file_url='different-file' where document_type=$1",
      [category],
    );
    await expectBlocked(/Missing or expired host documents/);
  });
}

it.each([
  ['supervision', 'update partners set can_supervise_and_verify=false'],
  ['license number', "update partners set license_number=''"],
  ['supervisor name', 'update partners set supervisor_name=null'],
  ['supervisor license', 'update partners set supervisor_license_number=null'],
  ['experience', 'update partners set supervisor_years_licensed=0'],
  ['insurance', 'update partners set has_general_liability=false'],
  ['workers compensation', 'update partners set workers_comp_status=null'],
  ['signature', "update host_shop_applications set intake=intake-'authorizedSigner'"],
  ['signature time', "update host_shop_applications set intake=intake #- '{authorizedSigner,signedAt}'"],
  ['acknowledgements', "update host_shop_applications set intake=intake-'acknowledgements'"],
  ['unpaid fee', "update host_shop_applications set application_fee_status='pending'"],
])('blocks incomplete business evidence for %s', async (_, sql) => {
  await db.exec(sql);
  await expectBlocked(/Incomplete host shop evidence/);
});

it('requires an explicit and unambiguous reviewer decision', async () => {
  await expectBlocked(/Explicit staff decision required/, false);
  await expectBlocked(/Explicit staff decision required/, null);
  await expectBlocked(/Explicit staff decision required/, true, 'conflicting rejection');
});

it.each([
  ['non-staff actor', "update profiles set role='student'"],
  ['other tenant', 'update shops set tenant_id=gen_random_uuid()'],
  ['another assignee', 'update review_queue set assigned_to=gen_random_uuid()'],
  ['inactive owner', "update partner_users set status='inactive'"],
  ['unlinked application', 'update partners set partner_application_id=null'],
])('rejects %s', async (_, sql) => {
  await db.exec(sql);
  await expectBlocked(/query returned no rows/);
});

it('commits one staff decision and preserves every row on an exact retry in a separate transaction', async () => {
  expect(await decide()).toEqual([{ id: application }]);
  const approved = await snapshot();
  expect(approved.review_queue).toMatchObject([
    { status: 'resolved', resolved_by: reviewer, resolved_at: expect.any(Date) },
  ]);
  expect(approved.host_shop_applications).toMatchObject([
    { status: 'approved', approved_by: reviewer, approved_at: expect.any(Date) },
  ]);
  expect(approved.partners).toMatchObject([
    {
      approval_status: 'approved',
      approved_by: reviewer,
      account_status: 'active',
      approved_at: expect.any(Date),
    },
  ]);
  expect(approved.host_shop_partnerships).toMatchObject([{ status: 'active' }]);
  expect(await decide()).toEqual([{ id: application }]);
  expect(await snapshot()).toEqual(approved);
  await expectBlocked(/Host shop review changed/, false);
  await expectBlocked(/Host shop review changed/, true, 'wrong reason');
  await db.exec("update host_shop_partnerships set status='suspended'");
  await expectBlocked(/Host shop review changed/);
});
