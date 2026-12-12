// @vitest-environment node
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  checkHvacAnswers,
  getHvacPracticalRubric,
  hvacWrittenKey,
} from '@/lib/lms/hvac-workbook-practicals';
import { checkCompetencyGate, requiredPracticalBlockers } from '@/lib/lms/competency-gate';
import { practicalReviewPasses } from '@/lib/lms/course-practical-policy';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';

const db = new PGlite();
const student = randomUUID(),
  instructor = randomUUID(),
  other = randomUUID(),
  cohort = randomUUID(),
  acceptance = randomUUID();
const hash = 'd969dfd31f8f9ddd4de610ecd2e3e559113eb6446558fae35e45936964a4a926';
const migration = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8');
const change = migration('20261210160500_protect_hvac_workbook_attempts');

beforeAll(async () => {
  await db.exec(`
  CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA rpc_private;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${student}'::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('role',true) $$;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  INSERT INTO auth.users VALUES ('${student}'),('${instructor}'),('${other}');
  CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,is_active boolean,suspended boolean);
  INSERT INTO profiles VALUES('${student}','student',true,false),('${instructor}','instructor',true,false),('${other}','program_holder',true,false);
  CREATE TABLE public.courses(id uuid PRIMARY KEY,program_id uuid,is_active boolean,status text);
  INSERT INTO courses VALUES('${HVAC_COURSE_ID}',gen_random_uuid(),true,'published');
  CREATE TABLE public.course_lessons(id uuid PRIMARY KEY,course_id uuid,is_published boolean,practical_required boolean,requires_verification boolean,requires_instructor_signoff boolean,content_json jsonb,status text DEFAULT 'published');
  CREATE TABLE public.program_enrollments(user_id uuid,student_id uuid,course_id uuid,program_id uuid,cohort_id uuid,status text,enrollment_state text,access_granted_at timestamptz,revoked_at timestamptz,suspended_at timestamptz,cancelled_at timestamptz);
  INSERT INTO program_enrollments SELECT '${student}',null,id,program_id,'${cohort}','active','active',now(),null,null,null FROM courses;
  CREATE TABLE public.instructor_assignments(instructor_id uuid,course_id uuid,cohort_id uuid,active boolean);
  INSERT INTO instructor_assignments VALUES('${instructor}','${HVAC_COURSE_ID}','${cohort}',true),('${other}','${HVAC_COURSE_ID}',null,true);
  CREATE TABLE public.instructor_curriculum_licenses(user_id uuid,agreement_type text,agreement_version text,agreement_hash text,status text,revoked_at timestamptz,signature_receipt jsonb);
  INSERT INTO instructor_curriculum_licenses VALUES('${instructor}','instructor_curriculum_ip','2.0','${hash}','active',null,'{"acceptanceId":"${acceptance}"}');
  CREATE TABLE public.agreement_versions(agreement_type text,version text,current_version text,document_hash text,is_current boolean);
  INSERT INTO agreement_versions VALUES('instructor_curriculum_ip','2.0','2.0','${hash}',true);
  CREATE TABLE public.license_agreement_acceptances(id uuid,user_id uuid,agreement_type text,document_version text);
  INSERT INTO license_agreement_acceptances VALUES('${acceptance}','${instructor}','instructor_curriculum_ip','2.0');
  CREATE TABLE programs(id uuid PRIMARY KEY,tenant_id uuid,is_active boolean);
  INSERT INTO programs SELECT program_id,gen_random_uuid(),true FROM courses;
  ALTER TABLE profiles ADD COLUMN tenant_id uuid;
  ALTER TABLE profiles ADD COLUMN full_name text;
  UPDATE profiles SET full_name='Sample learner' WHERE id='${student}';
  UPDATE profiles SET tenant_id=(SELECT tenant_id FROM programs);
  ALTER TABLE instructor_assignments ADD COLUMN role text DEFAULT 'instructor';
  ALTER TABLE instructor_assignments ADD COLUMN program_id uuid;
  UPDATE instructor_assignments SET program_id=(SELECT id FROM programs);
  CREATE TABLE user_roles(user_id uuid,role_id uuid,tenant_id uuid,role text,assigned_at timestamptz,expires_at timestamptz);
  CREATE TABLE roles(id uuid PRIMARY KEY,name text);
  CREATE TABLE program_instructors(instructor_id uuid,program_id uuid);
  CREATE TABLE program_holders(user_id uuid,status text,suspended_at timestamptz,terminated_at timestamptz,mou_terminated boolean,mou_signed boolean);
  CREATE FUNCTION public.can_access_lesson(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  ${migration('20260911090000_universal_practical_verification')}
  ${migration('20261031074025_practical_submission_authorization')}
  GRANT USAGE ON SCHEMA auth,rpc_private,public TO authenticated,service_role;
  GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
  GRANT SELECT,INSERT,UPDATE ON public.course_practical_submissions TO authenticated;
  GRANT SELECT ON public.profiles,public.program_enrollments,public.course_lessons,public.courses TO authenticated;
  GRANT INSERT, UPDATE, DELETE ON public.course_practical_reviews TO authenticated;
  `);
  for (const n of [8, 9, 10, 12]) {
    const row = getHvacPracticalRubric(n)!;
    await db.query('insert into course_lessons values($1,$2,true,true,true,false,$3::jsonb)', [
      row.lessonId,
      HVAC_COURSE_ID,
      JSON.stringify({ experience: { practicalTask: { competencyKeys: [hvacWrittenKey(n)] } } }),
    ]);
  }
  await db.exec(`
    CREATE TABLE public.interaction_progress(learner_id uuid, course_id uuid, lesson_id uuid,
      interaction_type text, interaction_id text);
    ALTER TABLE public.interaction_progress ENABLE ROW LEVEL SECURITY;
    CREATE FUNCTION rpc_private.can_review_hvac_simulation(uuid,uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.hvac_simulation_session_ready() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
  `);
  await db.exec(change);
  await db.exec(change);
  await db.exec('SET ROLE service_role');
}, 60000);
afterAll(async () => db.close());

async function rpc(actor: string, action: string, body: object) {
  const { rows } = await db.query<{ result: unknown }>(
    'select public.hvac_workbook_attempts($1,$2,$3::jsonb) result',
    [actor, action, JSON.stringify(body)],
  );
  return rows[0].result;
}
const values: Record<number, Record<string, string>> = {
  8: { running: '9', stopped: '8' },
  9: { vacuum: '10' },
  10: { microns: '25000' },
  12: { superheat: '15' },
};
const caseInput = (chapter: number, wrong = false, previousAttemptId: string | null = null) => {
  const rubric = getHvacPracticalRubric(chapter)!;
  const answers = Object.fromEntries(
    rubric.fields.map((f) => [
      f.key,
      f.kind === 'number'
        ? wrong
          ? '17'
          : values[chapter][f.key]
        : 'Detailed reasoning for the simulated record.',
    ]),
  );
  return {
    lessonId: rubric.lessonId,
    answers,
    previousAttemptId,
    learnerAttestation: true,
    checks: checkHvacAnswers(chapter, answers),
  };
};
const observation = {
  classification: true,
  measurement: true,
  disconnection: true,
  observedOn: new Date().toISOString().slice(0, 10),
  reference: 'LAB-1234',
};
const observedFlags = {
  'hvac.8.observed.classification': true,
  'hvac.8.observed.measurement': true,
  'hvac.8.observed.disconnection': true,
};
const review = (chapter: number, submissionId: string, decision = 'approved') => ({
  ...(chapter === 8 && decision === 'approved' ? { observation } : {}),
  submissionId,
  decision,
  comments: 'I reviewed the calculation and reasoning.',
  competencyResults: Object.fromEntries(
    getHvacPracticalRubric(chapter)!.competencies.map((c) => [c.key, true]),
  ),
});

it('denies direct writes to covered lessons and direct browser RPC calls', async () => {
  await db.exec('SET ROLE authenticated');
  try {
    await expect(rpc(student, 'submit', caseInput(8))).rejects.toThrow(/permission denied/);
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      const { rows } = await db.query(
        "select has_table_privilege('authenticated','public.course_practical_reviews',$1) as permit",
        [operation],
      );
      expect(rows[0].permit).toBe(false);
    }
    await expect(
      db.query(
        "insert into course_practical_reviews(submission_id,reviewer_id,decision,comments) values(gen_random_uuid(),$1,'approved','spoof')",
        [student],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.query(
        "insert into course_practical_submissions(learner_id,course_id,lesson_id,interaction_id,learner_attestation,competency_keys,evidence)values($1,$2,$3,'alternate',true,ARRAY['correct'],'[{}]'::jsonb)",
        [student, HVAC_COURSE_ID, caseInput(8).lessonId],
      ),
    ).rejects.toThrow(/row-level security/);
  } finally {
    await db.exec('SET ROLE service_role');
  }
});

it('permits a properly licensed teaching preview while denying unlicensed holders and retired receipts', async () => {
  expect(await rpc(instructor, 'preview', {})).toBe(true);
  await expect(rpc(other, 'preview', {})).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
  await db.query("UPDATE profiles SET role='program_holder' where id=$1", [instructor]);
  try {
    expect(await rpc(instructor, 'preview', {})).toBe(true);
    await expect(rpc(instructor, 'can_review', {})).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
    await expect(rpc(instructor, 'queue', {})).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
  } finally {
    await db.query("UPDATE profiles SET role='instructor' where id=$1", [instructor]);
  }
  await db.exec("update agreement_versions set current_version='1.0'");
  await expect(rpc(instructor, 'preview', {})).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
  await db.exec("update agreement_versions set current_version='2.0'");
});

it('rejects observation data from a learner or from unrelated actions', async () => {
  for (const action of ['submit', 'read', 'queue', 'preview', 'can_review']) {
    await expect(rpc(student, action, { ...caseInput(8), observation })).rejects.toThrow(
      'HVAC_OBSERVATION_UNEXPECTED',
    );
  }
});

it('requires a valid retained observation on top of all three written marks in chapter 8', async () => {
  await db.exec('BEGIN');
  try {
    const original = (await rpc(student, 'submit', caseInput(8))) as { id: string };
    const valid = review(8, original.id);
    for (const invalid of [
      undefined,
      null,
      true,
      [],
      {},
      { ...observation, classification: false },
      { ...observation, measurement: 'true' },
      { ...observation, disconnection: undefined },
      { ...observation, reviewerId: other },
      { ...observation, observedOn: '2025-02-29' },
      { ...observation, observedOn: '0000-01-01' },
      { ...observation, observedOn: '2024-1-01' },
      { ...observation, observedOn: '9999-01-01' },
      ...[1234, 'A123\n', 'B'.repeat(81), 'TAB', '-BAD', 'R#23', 'Lab 1234', 'Ä1234'].map(
        (reference) => ({ ...observation, reference }),
      ),
    ]) {
      await db.exec('SAVEPOINT invalid');
      await expect(rpc(instructor, 'review', { ...valid, observation: invalid })).rejects.toThrow(
        'HVAC_OBSERVATION_INVALID',
      );
      await db.exec('ROLLBACK TO SAVEPOINT invalid');
    }
    for (const decision of ['revision_required', 'rejected']) {
      await db.exec('SAVEPOINT invalid');
      await expect(rpc(instructor, 'review', { ...valid, decision })).rejects.toThrow(
        'HVAC_OBSERVATION_UNEXPECTED',
      );
      await db.exec('ROLLBACK TO SAVEPOINT invalid');
    }
    expect(await rpc(student, 'read', { lessonId: caseInput(8).lessonId })).toMatchObject([
      { id: original.id, status: 'submitted', review: null },
    ]);
    expect(
      (
        await db.query(
          "select id from learning_action_events where action='record_mastery' and lesson_id=$1",
          [caseInput(8).lessonId],
        )
      ).rows,
    ).toEqual([]);
  } finally {
    await db.exec('ROLLBACK');
  }
});

it.each([8, 9, 10, 12])(
  'preserves both attempts and requires a verified instructor review for chapter %i',
  async (chapter) => {
    const invalid = caseInput(chapter, true);
    const original = (await rpc(student, 'submit', invalid)) as { id: string };
    await db.exec('SET ROLE authenticated');
    try {
      const spoof = await db.query(
        "update course_practical_submissions set evidence='[{}]' where id=$1 returning id",
        [original.id],
      );
      expect(spoof.rows).toEqual([]);
    } finally {
      await db.exec('SET ROLE service_role');
    }
    await expect(rpc(student, 'submit', invalid)).rejects.toThrow('HVAC_REVISION_CONFLICT');
    await expect(rpc(other, 'queue', {})).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
    await expect(rpc(student, 'review', review(chapter, original.id))).rejects.toThrow(
      'HVAC_REVIEW_FORBIDDEN',
    );
    await expect(rpc(instructor, 'review', review(chapter, original.id))).rejects.toThrow(
      'HVAC_APPROVAL_INVALID',
    );
    await db.exec('UPDATE instructor_assignments SET cohort_id=gen_random_uuid()');
    expect(await rpc(instructor, 'queue', {})).toEqual([]);
    expect(await rpc(instructor, 'queue', { reviewed: true })).toEqual([]);
    await expect(
      rpc(instructor, 'review', review(chapter, original.id, 'revision_required')),
    ).rejects.toThrow('HVAC_REVIEW_CONFLICT');
    await db.query('UPDATE instructor_assignments SET cohort_id=$1', [cohort]);
    await rpc(instructor, 'review', review(chapter, original.id, 'revision_required'));
    await expect(
      rpc(student, 'submit', { ...invalid, previousAttemptId: original.id }),
    ).rejects.toThrow('HVAC_REVISION_CONFLICT');
    const corrected = (await rpc(student, 'submit', caseInput(chapter, false, original.id))) as {
      id: string;
    };
    const rows = (await rpc(instructor, 'queue', { submissionId: corrected.id })) as {
      id: string;
    }[];
    expect(rows.map((row) => row.id)).toEqual([corrected.id, original.id]);
    await expect(
      rpc(instructor, 'review', { ...review(chapter, corrected.id), competencyResults: {} }),
    ).rejects.toThrow('HVAC_APPROVAL_INVALID');
    await db.exec('UPDATE instructor_curriculum_licenses SET revoked_at=now()');
    await expect(rpc(instructor, 'review', review(chapter, corrected.id))).rejects.toThrow(
      'HVAC_REVIEW_FORBIDDEN',
    );
    await db.exec('UPDATE instructor_curriculum_licenses SET revoked_at=null');
    const proposed = review(chapter, corrected.id);
    await expect(
      rpc(instructor, 'review', {
        ...proposed,
        competencyResults: { ...proposed.competencyResults, ...observedFlags },
      }),
    ).rejects.toThrow('HVAC_REVIEW_INVALID');
    if (chapter !== 8) {
      await expect(rpc(instructor, 'review', { ...proposed, observation })).rejects.toThrow(
        'HVAC_OBSERVATION_UNEXPECTED',
      );
    }
    await rpc(instructor, 'review', proposed);
    await expect(rpc(instructor, 'review', review(chapter, corrected.id))).rejects.toThrow(
      'HVAC_REVIEW_CONFLICT',
    );
    const archived = (await rpc(instructor, 'queue', { reviewed: true })) as {
      id: string;
      lessonId: string;
    }[];
    expect(archived.filter((x) => x.lessonId === invalid.lessonId)).toMatchObject([
      { id: corrected.id, learnerName: 'Sample learner', status: 'approved' },
      { id: original.id, learnerName: 'Sample learner', status: 'revision_required' },
    ]);
    await expect(rpc(other, 'queue', { reviewed: true })).rejects.toThrow('HVAC_REVIEW_FORBIDDEN');
    const history = await rpc(student, 'read', { lessonId: invalid.lessonId });
    expect(history).toMatchObject([
      {
        id: corrected.id,
        status: 'approved',
        review: { decision: 'approved', observation: chapter === 8 ? observation : null },
      },
      {
        id: original.id,
        answers: invalid.answers,
        status: 'revision_required',
        review: { comments: review(chapter, original.id).comments, observation: null },
      },
    ]);
    await expect(
      db.query("update course_practical_submissions set evidence='[]' where id=$1", [original.id]),
    ).rejects.toThrow('HVAC_ATTEMPT_IMMUTABLE');
    await expect(
      db.query("update course_practical_reviews set comments='changed' where submission_id=$1", [
        corrected.id,
      ]),
    ).rejects.toThrow('HVAC_REVIEW_IMMUTABLE');
    await expect(
      db.query('delete from course_practical_reviews where submission_id=$1', [corrected.id]),
    ).rejects.toThrow('HVAC_REVIEW_IMMUTABLE');
    const actual = await db.query(
      `select s.*,jsonb_agg(to_jsonb(r)) course_practical_reviews from course_practical_submissions s
    join course_practical_reviews r on r.submission_id=s.id where s.id=$1 group by s.id`,
      [corrected.id],
    );
    expect(practicalReviewPasses(actual.rows[0], hvacWrittenKey(chapter))).toBe(true);
    // Feed the actual PostgreSQL review into both consumers, with a legacy pass
    // present to prove it cannot override missing or incomplete rubric evidence.
    const key = hvacWrittenKey(chapter);
    const lessonId = invalid.lessonId;
    const records: Record<string, unknown>[] = [...actual.rows] as Record<string, unknown>[];
    const client = {
      from(table: string) {
        const result = {
          data: table === 'step_submissions' ? [{ competency_key: key }] : records,
          error: null,
        };
        const chain = {
          eq: () => chain,
          select: () => chain,
          in: () => result,
          like: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: () => ({
            data: table === 'course_practical_submissions' ? records[0] ?? null : {
              course_id: HVAC_COURSE_ID,
              is_required: true,
              is_published: true,
              practical_required: true,
              requires_verification: true,
              requires_instructor_signoff: false,
              content_json: { experience: { practicalTask: { competencyKeys: [key] } } },
            },
            error: null,
          }),
        };
        return chain;
      },
    } as unknown as Parameters<typeof checkCompetencyGate>[0];
    const lesson = () => checkCompetencyGate(client, { userId: student, lessonId });
    const certificate = () => requiredPracticalBlockers(client, student, [lessonId]);
    expect((await lesson()).allowed).toBe(true);
    expect(await certificate()).toEqual([]);
    const canonical = records[0];
    for (const invalid of [
      { ...canonical, interaction_id: 'legacy' },
      { ...canonical, status: 'submitted' },
      { ...canonical, competency_keys: [] },
      { ...canonical, evidence: [{ type: 'text', answers: caseInput(chapter).answers }] },
    ]) {
      records.unshift(invalid);
      expect((await lesson()).allowed).toBe(false);
      expect(await certificate()).toHaveLength(1);
      records.shift();
    }
    const row = structuredClone(records[0]) as {
      course_practical_reviews: {
        hvac_observation: unknown;
        competency_results: Record<string, boolean>;
      }[];
    };
    records[0] = row;
    if (chapter === 8) row.course_practical_reviews[0].hvac_observation = null;
    else row.course_practical_reviews[0].competency_results['hvac.' + chapter + '.1'] = false;
    expect((await lesson()).allowed).toBe(false);
    expect(await certificate()).toHaveLength(1);
    records.length = 0;
    expect((await lesson()).allowed).toBe(false);
    expect(await certificate()).toHaveLength(1);
    expect(actual.rows[0].course_practical_reviews).toMatchObject([
      {
        reviewer_id: instructor,
        hvac_observation: chapter === 8 ? observation : null,
        competency_results: chapter === 8 ? observedFlags : proposed.competencyResults,
      },
    ]);
    if (chapter === 8) {
      await expect(
        db.query(
          'UPDATE course_practical_reviews SET hvac_observation=null WHERE submission_id=$1',
          [corrected.id],
        ),
      ).rejects.toThrow('HVAC_REVIEW_IMMUTABLE');
    } else {
      expect(
        Object.keys(
          (
            actual.rows[0].course_practical_reviews as {
              competency_results: Record<string, boolean>;
            }[]
          )[0].competency_results,
        ),
      ).not.toContain('hvac.8.observed.measurement');
    }
    await expect(rpc(student, 'submit', caseInput(chapter, false, corrected.id))).rejects.toThrow(
      'HVAC_REVISION_CONFLICT',
    );
  },
);

it('checks the reviewed deployment query against the installed protections and detects readback drift', async () => {
  const { hvacWrittenQuery } =
    await import('../../scripts/supabase/reviewed-stabilization-migrations.mjs');
  await db.exec('RESET ROLE; BEGIN');
  try {
    expect((await db.query(hvacWrittenQuery)).rows).toEqual([{ hvac_written_ready: true }]);
    await db.exec('SAVEPOINT drift');
    // Explicit defaults and column-level write grants are outside the reviewed contract.
    await db.exec(
      "ALTER TABLE public.course_practical_reviews ALTER COLUMN hvac_observation SET DEFAULT '{}'::jsonb",
    );
    expect((await db.query(hvacWrittenQuery)).rows).toEqual([{ hvac_written_ready: false }]);
    await db.exec(
      'ROLLBACK TO SAVEPOINT drift; GRANT UPDATE(hvac_observation) ON public.course_practical_reviews TO authenticated',
    );
    expect((await db.query(hvacWrittenQuery)).rows).toEqual([{ hvac_written_ready: false }]);
    await db.exec(
      'ROLLBACK TO SAVEPOINT drift; ALTER TABLE public.course_practical_reviews DISABLE TRIGGER guard_hvac_review',
    );
    expect((await db.query(hvacWrittenQuery)).rows).toEqual([{ hvac_written_ready: false }]);
  } finally {
    await db.exec('ROLLBACK; SET ROLE service_role');
  }
});

it('honors a separate current instructor grant only for the assigned program and organization', async () => {
  await db.exec('BEGIN');
  try {
    await db.exec(`
      UPDATE profiles SET role='program_holder' WHERE id='${instructor}';
      INSERT INTO roles VALUES (gen_random_uuid(),'instructor');
      INSERT INTO user_roles SELECT '${instructor}',r.id,p.tenant_id,'instructor',now(),null FROM programs p CROSS JOIN roles r;
      INSERT INTO program_instructors SELECT '${instructor}',id FROM programs;
      INSERT INTO program_holders VALUES ('${instructor}','active',null,null,false,true);
    `);
    expect(await rpc(instructor, 'can_review', {})).toBe(true);
    expect(await rpc(instructor, 'queue', {})).toEqual([]);
    // Start with a separate learner whose record has no previous attempts.
    const fresh = randomUUID();
    await db.exec(`
      RESET ROLE;
      INSERT INTO auth.users VALUES ('${fresh}');
      SET ROLE service_role;
      INSERT INTO profiles SELECT '${fresh}','student',true,false,tenant_id FROM programs;
      INSERT INTO program_enrollments SELECT '${fresh}',null,id,program_id,'${cohort}','active','active',now(),null,null,null FROM courses;`);
    const original = (await rpc(fresh, 'submit', caseInput(8))) as { id: string };
    expect(await rpc(instructor, 'queue', {})).toMatchObject([{ id: original.id }]);
    for (const change of [
      "UPDATE user_roles SET expires_at=now()-interval '1 minute'",
      "UPDATE user_roles SET assigned_at=now()+interval '1 day'",
      'UPDATE programs SET tenant_id=gen_random_uuid()',
      'UPDATE user_roles SET tenant_id=gen_random_uuid()',
      "UPDATE roles SET name='student'",
      "UPDATE instructor_assignments SET role='observer'",
      'DELETE FROM program_instructors',
      'UPDATE program_holders SET suspended_at=now()',
      "UPDATE instructor_curriculum_licenses SET status='revoked'",
    ]) {
      await db.exec('SAVEPOINT denied; ' + change);
      await expect(rpc(instructor, 'review', review(8, original.id))).rejects.toThrow(
        /HVAC_REVIEW_FORBIDDEN|HVAC_REVIEW_CONFLICT/,
      );
      await db.exec('ROLLBACK TO SAVEPOINT denied');
    }
    expect(await rpc(instructor, 'review', review(8, original.id))).toHaveProperty('id');
  } finally {
    await db.exec('ROLLBACK');
  }
});
