import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const sql = async (name) =>
  db.exec(await readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8'));
const admin = '11111111-1111-4111-8111-111111111111',
  reviewer = '55555555-5555-4555-8555-555555555555',
  proctor = '22222222-2222-4222-8222-222222222222',
  candidate = '33333333-3333-4333-8333-333333333333',
  stranger = '44444444-4444-4444-8444-444444444444';
const correctAnswer = (q) => Number(q.prompt.match(/(\d+)$/)[1]) % 2;
let checks = 0;
const check = (value, message) => {
  assert.ok(value, message);
  checks++;
};
const rejects = async (p, pattern) => {
  await assert.rejects(p, pattern);
  checks++;
};
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create function auth.uid() returns uuid language sql as 'select null::uuid'; create function auth.role() returns text language sql as 'select ''service_role''::text';
 create table profiles(id uuid primary key,email text,role text,is_active boolean default true,suspended boolean default false,tenant_id uuid);
 create type exam_result as enum ('pending','pass','fail','incomplete');
 create type exam_session_status as enum ('checked_in','in_progress','completed','voided','no_show');
 create table exam_sessions(id uuid primary key default gen_random_uuid(),tenant_id uuid,student_id uuid,student_name text,proctor_id uuid,proctor_name text,id_verified boolean,id_type text,status exam_session_status,result exam_result default 'pending',score numeric,delivery_method text default 'in_person',duration_min int default 180,started_at timestamptz,completed_at timestamptz,provider text,exam_name text,review_status text default 'clear',evidence_hash text,evidence_storage_key text,evidence_uploaded_at timestamptz,recording_url text,evidence_url text); alter table exam_sessions enable row level security;
 create table exam_session_events(id uuid default gen_random_uuid(),session_id uuid references exam_sessions(id) on delete cascade,event_type text,actor_id uuid,actor_role text,metadata jsonb,created_at timestamptz default now());
 create table exam_events(id uuid default gen_random_uuid(),exam_session_id uuid references exam_sessions(id));
 create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  await sql('20261103043526_native_epa_certification_pipeline.sql');
  await sql('20261103045335_native_epa_certification_pipeline.sql');
  await sql('20261230060000_epa608_readiness_controls.sql');
  const emptyReport=(await db.query("select epa_native_activity_report('2000-01-01','2200-01-01') p")).rows[0].p;
  check(emptyReport.length===4,'zero-activity report still lists all four certification types');
  check(emptyReport.every(r=>r.attempts===0 && r.pass_rate===null && r.fail_rate===null),'zero denominator is explicit and never divides by zero');
  await db.query(
    "insert into profiles(id,role,email) values($1,'admin','custodian@example.test'),($2,'admin','reviewer@example.test'),($3,'proctor','proctor@example.test'),($4,'student','candidate@example.test'),($5,'student','stranger@example.test')",
    [admin, reviewer, proctor, candidate, stranger],
  );
  check(
    (await db.query('select status from epa_certification_authority')).rows[0].status === 'pending',
    'migration must leave approval pending',
  );
  await rejects(
    db.exec(
      "update epa_certification_authority set status='approved',approved_at=current_date,approval_evidence_key=null",
    ),
    /epa_approval_document_required/,
  );
  const newSession = async (provider = 'other') =>
    (
      await db.query(
        "insert into exam_sessions(student_id,student_name,proctor_id,proctor_name,id_verified,id_type,status,provider,exam_name) values($1,'Synthetic Candidate',$2,'Synthetic Proctor',true,'passport','checked_in',$3,'Elevate EPA 608 — Universal') returning id",
        [candidate, proctor, provider],
      )
    ).rows[0].id;
  const rawStart = (session, type = 'universal') =>
    db.query('select epa_start_native_exam($1,$2,$3,$4,$5,$6,true) p', [
      proctor,
      session,
      type,
      'synthetic-v1',
      '123 Synthetic Street, IN 46204',
      'Indianapolis',
    ]);
  const session = await newSession();
  await rejects(rawStart(session), /Verified EPA approval/);
  // Explicitly simulated agency record exists only in this disposable in-memory database.
  await db.query(
    "update epa_certification_authority set status='approved',approved_at=current_date,approval_evidence_key='synthetic-only-letter',program_address='Synthetic Program Address',allowed_exam_types=array['type_i','type_ii','type_iii','universal'],approval_verified_by=$1,approval_verified_at=now()",
    [admin],
  );
  const site = (
    await db.query('select epa_configure_site($1,null,$2,$3,$4,true) id', [
      admin,
      'Synthetic Site',
      '123 Synthetic Street',
      'synthetic-f2-measurements',
    ])
  ).rows[0].id;
  await db.query('update epa_certification_authority set allowed_site_ids=array[$1::uuid]', [site]);
  await rejects(
    db.query('select epa_register_proctor($1,$2,$3,null,null,true)', [admin, proctor, site]),
    /evidence/,
  );
  await db.query('select epa_register_proctor($1,$2,$3,$4,$5,true)', [
    admin,
    proctor,
    site,
    'synthetic-f1-training',
    'synthetic-conflict',
  ]);
  await rejects(
    db.query('select epa_prepare_session($1,$2,$3)', [
      proctor,
      await newSession('esco_epa608'),
      site,
    ]),
    /vendor session/,
  );
  await db.query('select epa_prepare_session($1,$2,$3)', [proctor, session, site]);
  await rejects(rawStart(session), /active bank/);
  const blueprint = { core: { environment: 9, regulations: 8, industry: 8 } };
  for (const type of ['type_i', 'type_ii', 'type_iii'])
    blueprint[type] = { leak_detection: 5, recovery: 5, safety: 5, shipping: 5, disposal: 5 };
  const questions = [];
  for (const [section, topics] of Object.entries(blueprint))
    for (const [topic, quota] of Object.entries(topics))
      for (let n = 0; n < quota + 2; n++)
        questions.push({
          sourceReference: `synthetic-${section}-${topic}-${n}`,
          section,
          topic,
          prompt: `Synthetic item ${n}`,
          choices: ['A', 'B'],
          correctIndex: n % 2,
        });
  const manifest = {
    sourceReference: 'synthetic-only-authorized-receipt',
    receivedAt: new Date().toISOString(),
    custodyEvidenceKey: 'synthetic-custody-manifest',
    blueprint,
  };
  await rejects(
    db.query('select epa_import_question_bank($1,$2,$3)', [
      admin,
      'old-import',
      JSON.stringify(questions),
    ]),
    /custody manifest/,
  );
  await db.query('select epa_receive_question_bank($1,$2,$3,$4)', [
    admin,
    'synthetic-v1',
    JSON.stringify(manifest),
    JSON.stringify(questions),
  ]);
  await rejects(rawStart(session), /active bank/);
  await rejects(
    db.query('select epa_review_question_bank($1,$2,$3,true)', [
      admin,
      'synthetic-v1',
      'synthetic-review',
    ]),
    /Independent reviewer/,
  );
  await db.query('select epa_review_question_bank($1,$2,$3,true)', [
    reviewer,
    'synthetic-v1',
    'synthetic-independent-review',
  ]);
  await db.exec("update epa_certification_authority set allowed_exam_types=array['type_i']");
  await rejects(rawStart(session), /approval scope/);
  await db.exec("update epa_certification_authority set allowed_exam_types=array['type_i','type_ii','type_iii','universal']");
  const unapprovedSite=(await db.query('select epa_configure_site($1,null,$2,$3,$4,true)',[admin,'Unapproved Synthetic Site','999 Synthetic Street','synthetic-readiness'])).rows[0].epa_configure_site;
  const wrongSiteSession=await newSession();
  await db.query('select epa_prepare_session($1,$2,$3)',[proctor,wrongSiteSession,unapprovedSite]);
  await rejects(rawStart(wrongSiteSession), /approval scope/);
  await rejects(db.exec("update testing_private.epa_questions set prompt='changed after review' where bank_version='synthetic-v1'"), /new version/);
  await rejects(db.exec("insert into testing_private.epa_questions(bank_version,source_reference,section,topic,prompt,choices,correct_index) values ('synthetic-v1','extra-after-review','core','environment','synthetic','[\"A\",\"B\"]',0)"), /unreviewed bank/);
  const attempt = (await rawStart(session)).rows[0].p.attemptId;
  const unack = (await db.query('select epa_native_exam_payload($1,$2) p', [candidate, attempt]))
    .rows[0].p;
  check(unack.questions.length === 0, 'no questions before candidate acknowledgment');
  check(
    !!unack.notice.program && !!unack.notice.proctorContact && !!unack.notice.cardDue,
    'full post-test contact/date notice',
  );
  await rejects(
    db.query('select epa_native_exam_payload($1,$2)', [stranger, attempt]),
    /Candidate access/,
  );
  await db.query('select epa_acknowledge_native_exam($1,$2,true)', [candidate, attempt]);
  const payload = (await db.query('select epa_native_exam_payload($1,$2) p', [candidate, attempt]))
    .rows[0].p;
  check(payload.questions.length === 100, 'Universal is 100 items');
  check(
    !JSON.stringify(payload).includes('correct_index') &&
      !JSON.stringify(payload).includes('source_reference'),
    'no protected key or bank source in payload',
  );
  const topicCounts = (
    await db.query(
      'select section,topic,count(*)::int n from testing_private.epa_attempt_items where attempt_id=$1 group by section,topic',
      [attempt],
    )
  ).rows;
  check(
    topicCounts.every((r) => blueprint[r.section][r.topic] === r.n),
    'every required topic quota met',
  );
  const other = await newSession();
  await db.query('select epa_prepare_session($1,$2,$3)', [proctor, other, site]);
  await rejects(rawStart(other), /one-candidate/);
  await rejects(
    db.query("update epa_native_attempts set candidate_address='overwritten' where id=$1", [
      attempt,
    ]),
    /Permanent attempt identity/,
  );
  await rejects(
    db.query('update testing_private.epa_attempt_items set correct_index=1 where attempt_id=$1', [
      attempt,
    ]),
    /immutable/,
  );
  await rejects(
    db.query('delete from testing_private.epa_attempt_items where attempt_id=$1', [attempt]),
    /permanent/,
  );
  await rejects(
    db.query('select epa_checkpoint_native_exam($1,$2,$3)', [
      candidate,
      attempt,
      JSON.stringify([
        { position: 1, answer: 0 },
        { position: 1, answer: 0 },
      ]),
    ]),
    /Duplicate/,
  );
  await db.query('select epa_checkpoint_native_exam($1,$2,$3)', [
    candidate,
    attempt,
    JSON.stringify([{ position: 1, answer: correctAnswer(payload.questions[0]) }]),
  ]);
  check(
    (await db.query('select epa_native_exam_payload($1,$2) p', [candidate, attempt])).rows[0].p
      .questions[0].savedAnswer === correctAnswer(payload.questions[0]),
    'server checkpoint restores response',
  );
  await db.query('select epa_interrupt_native_exam($1,$2,$3)', [
    proctor,
    attempt,
    'Synthetic interruption',
  ]);
  await rejects(db.query('select epa_native_exam_payload($1,$2)', [candidate, attempt]), /held/);
  await db.query('select epa_resolve_interruption($1,$2,$3,true)', [
    reviewer,
    attempt,
    'Synthetic independent timing/security review',
  ]);
  let core = 0;
  const failedAnswers = payload.questions.map((q) => ({
    position: q.position,
    answer: q.section === 'core' && ++core > 17 ? 1 - correctAnswer(q) : correctAnswer(q),
  }));
  const failed = (
    await db.query('select epa_submit_native_exam($1,$2,$3) p', [
      candidate,
      attempt,
      JSON.stringify(failedAnswers),
    ])
  ).rows[0].p;
  check(
    !failed.passed && failed.sections.core.correct === 17,
    '17/25 Core fails despite high overall score',
  );
  await rejects(
    db.query('select epa_issue_native_certificate($1,$2)', [admin, attempt]),
    /passing exam/,
  );
  const allCorrect = payload.questions.map((q) => ({ position: q.position, answer: correctAnswer(q) }));
  check(
    !(
      await db.query('select epa_submit_native_exam($1,$2,$3) p', [
        candidate,
        attempt,
        JSON.stringify(allCorrect),
      ])
    ).rows[0].p.passed,
    'duplicate submit preserves original score',
  );
  const a2 = (await rawStart(other)).rows[0].p.attemptId;
  await db.query('select epa_acknowledge_native_exam($1,$2,false)', [candidate, a2]);
  const p2 = (await db.query('select epa_native_exam_payload($1,$2) p', [candidate, a2])).rows[0].p;
  let c2 = 0;
  const boundary = p2.questions.map((q) => ({
    position: q.position,
    answer: q.section === 'core' && ++c2 > 18 ? 1 - correctAnswer(q) : correctAnswer(q),
  }));
  check(
    (
      await db.query('select epa_submit_native_exam($1,$2,$3) p', [
        candidate,
        a2,
        JSON.stringify(boundary),
      ])
    ).rows[0].p.passed,
    '18/25 Core passes',
  );
  const cert = (await db.query('select epa_issue_native_certificate($1,$2) p', [admin, a2])).rows[0]
    .p;
  check(
    /^EFH-608-[A-F0-9]{32}$/.test(cert.certificateNumber),
    'non-SSN permanent credential identifier',
  );
  check(
    (await db.query('select epa_issue_native_certificate($1,$2) p', [admin, a2])).rows[0].p
      .certificateNumber === cert.certificateNumber,
    'one idempotent issuance',
  );
  await rejects(
    db.query('select epa_record_delivery($1,$2,$3,$4,now(),null)', [
      admin,
      a2,
      'replacement',
      'synthetic-receipt',
    ]),
    /replacement reason/,
  );
  await db.query('select epa_record_delivery($1,$2,$3,$4,now(),$5)', [
    admin,
    a2,
    'replacement',
    'synthetic-delivery-receipt',
    'Synthetic verified identity and replacement reason',
  ]);
  const report = (await db.query("select epa_native_activity_report('2000-01-01','2200-01-01') p"))
    .rows[0].p;
  check(
    report.find(r=>r.exam_type==='universal').pass_rate === 50 && report.find(r=>r.exam_type==='universal').fail_rate === 50 && report.find(r=>r.exam_type==='universal').certified === 1,
    'report rates and issuance reconcile',
  );
  check(
    (
      await db.query(
        'select count(*)::int n from testing_private.epa_record_history where actor_id is not null',
      )
    ).rows[0].n > 0,
    'actor-attributed retained history',
  );
  await rejects(db.exec('delete from testing_private.epa_record_history'), /permanent/);
  await db.exec('set role authenticated');
  await rejects(db.exec('select * from testing_private.epa_bank_versions'), /permission denied/);
  await rejects(
    db.query('select epa_checkpoint_native_exam($1,$2,$3)', [candidate, a2, '[]']),
    /permission denied/,
  );
  await db.exec('reset role');
  await rejects(db.exec('truncate table public.epa_native_attempts cascade'), /permanent/);
  check((await db.query("select has_table_privilege('service_role','public.epa_native_attempts','TRUNCATE') allowed")).rows[0].allowed===false,'routine service role cannot bulk-delete permanent records');
  for (const type of ['type_i','type_ii','type_iii']) {
    const singleSession=await newSession();
    await db.query('select epa_prepare_session($1,$2,$3)',[proctor,singleSession,site]);
    const singleAttempt=(await rawStart(singleSession,type)).rows[0].p.attemptId;
    await db.query('select epa_acknowledge_native_exam($1,$2,true)',[candidate,singleAttempt]);
    const singlePayload=(await db.query('select epa_native_exam_payload($1,$2) p',[candidate,singleAttempt])).rows[0].p;
    check(singlePayload.questions.length===50, `${type} has exactly 50 questions`);
    check(singlePayload.questions.every(q=>['core',type].includes(q.section)),`${type} includes only Core and its required technical section`);
    const singleAnswers=singlePayload.questions.map(q=>({position:q.position,answer:correctAnswer(q)}));
    check((await db.query('select epa_submit_native_exam($1,$2,$3) p',[candidate,singleAttempt,JSON.stringify(singleAnswers)])).rows[0].p.passed===true,`${type} objectively scores mixed keys`);
  }
  // Expiry preserves previously committed responses; fixture-only time travel changes the clock boundary.
  const timeoutSession = await newSession();
  await db.query('select epa_prepare_session($1,$2,$3)', [proctor, timeoutSession, site]);
  const timeoutAttempt = (await rawStart(timeoutSession)).rows[0].p.attemptId;
  await db.query('select epa_acknowledge_native_exam($1,$2,true)', [candidate, timeoutAttempt]);
  const timeoutPayload = (
    await db.query('select epa_native_exam_payload($1,$2) p', [candidate, timeoutAttempt])
  ).rows[0].p;
  await db.query('select epa_checkpoint_native_exam($1,$2,$3)', [
    candidate,
    timeoutAttempt,
    JSON.stringify(timeoutPayload.questions.map((q) => ({ position: q.position, answer: correctAnswer(q) }))),
  ]);
  await rejects(
    db.query("update exam_sessions set status='completed' where id=$1", [timeoutSession]),
    /audited native/,
  );
  await rejects(
    db.query('update exam_sessions set epa_site_id=null where id=$1', [timeoutSession]),
    /frozen/,
  );
  await db.exec('alter table epa_native_attempts disable trigger protect_epa_attempt');
  await db.query(
    "update epa_native_attempts set expires_at=now()-interval '1 second' where id=$1",
    [timeoutAttempt],
  );
  await db.exec('alter table epa_native_attempts enable trigger protect_epa_attempt');
  check(
    (await db.query('select epa_finalize_expired($1) n', [admin])).rows[0].n === 1,
    'maintenance finalizes abandoned expired saved attempts',
  );
  check(
    (await db.query('select passed from epa_native_attempts where id=$1', [timeoutAttempt])).rows[0]
      .passed === true,
    'saved answers before expiry are retained',
  );
  check(
    (await db.query('select epa_finalize_expired($1) n', [admin])).rows[0].n === 0,
    'expiry maintenance is idempotent',
  );
  // Service-role operation exercises the same SQL invoker grants used by HTTP handlers.
  await db.exec(
    'grant usage on schema public,auth,storage to service_role; grant select on profiles to service_role; grant select,insert,update on exam_sessions,exam_session_events to service_role; grant execute on function auth.uid(),auth.role() to service_role; set role service_role',
  );
  check(
    (await db.query('select epa_native_exam_payload($1,$2) p', [candidate, timeoutAttempt])).rows[0]
      .p.passed === true,
    'real service-role invocation can read completed candidate payload',
  );
  await db.exec('reset role');
  await db.query('select epa_interrupt_native_exam($1,$2,$3)',[proctor,timeoutAttempt,'Synthetic completed-result concern with F4 evidence']);
  await rejects(db.query('select epa_native_exam_payload($1,$2)',[candidate,timeoutAttempt]),/held/);
  await rejects(db.query('select epa_resolve_interruption($1,$2,$3,true)',[proctor,timeoutAttempt,'Self review must fail']),/Authorized|Independent/);
  await db.query('select epa_resolve_interruption($1,$2,$3,true)',[reviewer,timeoutAttempt,'Synthetic independent F4 review clears original result']);
  check((await db.query('select epa_native_exam_payload($1,$2) p',[candidate,timeoutAttempt])).rows[0].p.passed===true,'completed review preserves original score and does not reopen an expired examination');
  const retireSession=await newSession();
  await db.query('select epa_prepare_session($1,$2,$3)',[proctor,retireSession,site]);
  const retireAttempt=(await rawStart(retireSession)).rows[0].p.attemptId;
  await db.query('select epa_review_question_bank($1,$2,$3,false)', [
    reviewer,
    'synthetic-v1',
    'synthetic-compromise-review',
  ]);
  check((await db.query('select epa_native_exam_payload($1,$2) p',[candidate,timeoutAttempt])).rows[0].p.passed===true,'retiring a bank does not invalidate completed historical results');
  await rejects(db.query('select epa_native_exam_payload($1,$2)',[candidate,retireAttempt]),/held/);
  await rejects(db.query('select epa_resolve_interruption($1,$2,$3,true)',[reviewer,retireAttempt,'Cannot resume retired bank']),/Authorized proctor, bank/);
  await db.query('select epa_resolve_interruption($1,$2,$3,false)',[reviewer,retireAttempt,'Synthetic retirement review requires a new authorized form']);
  const retiredNewSession=await newSession();
  await db.query('select epa_prepare_session($1,$2,$3)',[proctor,retiredNewSession,site]);
  await rejects(rawStart(retiredNewSession),/active bank/);
  console.log(
    `PASS: ${checks} EPA readiness assertions; only synthetic in-memory records and nonofficial questions used.`,
  );
} finally {
  await db.close();
}
