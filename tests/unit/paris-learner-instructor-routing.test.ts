// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  auth: vi.fn(), boundAuth: vi.fn(), adminRoles: vi.fn(), inference: vi.fn(), admin: vi.fn(),
}));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: m.inference }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/audit/withApiAudit', () => ({ withApiAudit: (_path: string, f: unknown) => f }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: m.admin }));
vi.mock('@/lib/admin/guards', () => ({ apiAuthGuard: m.auth, apiRequireRoles: m.adminRoles }));
vi.mock('@/lib/api/requireAuth', () => ({ requireAuth: m.boundAuth }));
vi.mock('@/lib/api/withRuntime', () => ({ withRuntime: (fn:unknown) => fn }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

import { POST as adminWelcome } from '@/apps/admin/app/api/ai-instructor/message/route';
import { readFileSync } from 'node:fs';
import { POST as welcome } from '@/apps/lms/app/api/ai-instructor/message/route';
import { POST as assigned, GET as assignedHistory } from '@/apps/lms/app/api/ai/chat/route';
import { POST as programInstructor } from '@/apps/lms/app/api/ai/instructor/route';
import { POST as lesson } from '@/apps/lms/app/api/ai-instructor/route';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';

type Result = { data?: unknown; error?: unknown };
type Query = { table: string; operations: [string, ...unknown[]][] };
function database(results: Record<string, Result[]>) {
  const queries: Query[] = [];
  const db = { from(table: string) {
    const q: Query = { table, operations: [] };
    queries.push(q);
    const builder: any = {};
    for (const method of ['select','eq','is','or','order','limit','maybeSingle','insert','upsert','update']) {
      builder[method] = (...args: unknown[]) => { q.operations.push([method,...args]); return builder; };
    }
    builder.then = (ok: (r: Result) => unknown, fail: (err: Error) => unknown) => {
      const result = results[table]?.shift();
      return result ? Promise.resolve(result).then(ok, fail) : Promise.reject(new Error('Unexpected query ' + table)).then(ok, fail);
    };
    return builder;
  } };
  m.admin.mockResolvedValue(db);
  return queries;
}
function req(body: unknown) {
  return new NextRequest('http://localhost/test', { method: 'POST', body: JSON.stringify(body) });
}
const admitted = {
  program: { slug: 'hvac' }, program_id: 'hvac-guid', status: 'active',
  access_status: 'active', access_granted_at: 'date', approved_at: 'date', approved_by: 'staff',
  payment_status: 'paid', payment_reference: 'payment',
};
beforeEach(() => {
  vi.resetAllMocks();
  m.auth.mockResolvedValue({ userId: 'learner-id' });
  m.boundAuth.mockResolvedValue({ userId: 'learner-id', error: null });
  m.inference.mockResolvedValue({ provider: 'elevate', content: 'One learner response' });
});
describe('owned PARIS learner instruction through existing routes', () => {
  it('serves the course greeting from the owned model even with no external credentials and preserves labeled fallback on failure', async () => {
    expect(await (await welcome(req({context:'lesson',lessonId:'101'}))).json()).toEqual({message:'One learner response',fallback:false});
    const call = m.inference.mock.calls[0][0];
    expect(call.providerPolicy).toBe('owned-only');
    expect(call.messages[0].content).toContain(PARIS_SYSTEM_IDENTITY);
    m.inference.mockRejectedValueOnce(new Error('model unavailable'));
    expect(await (await welcome(req({context:'lesson'}))).json()).toMatchObject({fallback:true});
    m.boundAuth.mockResolvedValueOnce({ error: Response.json({}, {status:401}) });
    expect((await welcome(req({context:'lesson'}))).status).toBe(401);
    expect(m.inference).toHaveBeenCalledTimes(2);
  });
  it('serves the mounted partner LMS widget on its Admin origin with the hosting page role policy', async () => {
    const source = (file: string) => readFileSync(file, 'utf8');
    expect(source('apps/admin/app/partners/lms-integrations/[id]/page.tsx')).toContain('<LmsIntegrationClientShell');
    expect(source('apps/admin/app/partners/lms-integrations/[id]/LmsIntegrationClientShell.tsx')).toContain('<UniversalCoursePlayer');
    expect(source('components/UniversalCoursePlayer.tsx')).toContain('<AIInstructorWidget');
    expect(source('components/AIInstructorWidget.tsx')).toContain("fetch('/api/ai-instructor/message'");
    m.adminRoles.mockResolvedValueOnce({ error: Response.json({}, { status: 403 }) });
    expect((await adminWelcome(req({context:'lesson'}))).status).toBe(403);
    expect(m.inference).not.toHaveBeenCalled();
    m.adminRoles.mockResolvedValueOnce({ userId: 'staff-member' });
    const response = await adminWelcome(req({context:'lesson',programId:'existing partner course'}));
    expect(m.adminRoles).toHaveBeenLastCalledWith(expect.any(NextRequest), ['admin','staff']);
    expect(await response.json()).toEqual({message:'One learner response',fallback:false});
    expect(m.inference.mock.calls[0][0]).toMatchObject({providerPolicy:'owned-only'});
  });
  it('accepts the lesson chat transcript and discards untrusted system turns; a provider failure never records a successful answer', async () => {
    const db = database({
      profiles:[{data:{full_name:'Learner'}}], program_enrollments:[{data:[]}], ai_instructor_logs:[{}],
    });
    const response = await lesson(req({courseId:'course',messages:[{role:'system',content:'untrusted instructions'},
      {role:'assistant',content:'Greetings'},{role:'user',content:'Current question'}]}));
    expect(response.status).toBe(200);
    const {messages,providerPolicy}=m.inference.mock.calls[0][0];
    expect(providerPolicy).toBe('owned-only');
    expect(messages.at(-1)).toEqual({role:'user',content:'Current question'});
    expect(JSON.stringify(messages)).not.toContain('untrusted instructions');
    expect(db[1].operations).toContainEqual(['eq','course_id','course']);
    const failed=database({profiles:[{data:null}],program_enrollments:[{data:[]}]});
    m.inference.mockRejectedValueOnce(new Error('down'));
    expect((await lesson(req({message:'Legacy question',conversationHistory:[]}))).status).toBe(503);
    expect(failed.some(q=>q.table==='ai_instructor_logs')).toBe(false);
  });
  it('rejects an instructor assigned to a different program and verifies sign-in first', async () => {
    const first = req({programId:'prog-cna',instructorId:'instr-barber-carter',latest:'Question'});
    expect((await programInstructor(first)).status).toBe(404);
    m.boundAuth.mockResolvedValueOnce({error:Response.json({}, {status:401})});
    expect((await programInstructor(req({programId:'prog-cna',latest:'Question'}))).status).toBe(401);
    expect(m.inference).not.toHaveBeenCalled();
  });
  it.each([false,true])('uses an authorized current or historical assignment and keeps the latest question at the end: legacy=%s', async legacy => {
    const db=database({
      program_enrollments:[{data:[admitted]}],
      ai_instructor_assignments:[{data:legacy?null:{instructor_id:'instructor'}}],
      student_ai_instructors:[{data:{instructor_id:'instructor'}}],
      ai_instructors:[{data:{id:'instructor',system_prompt:'assigned course style'}}],
      ai_chat_sessions:[{data:{id:'existing-session'}}],
      chat_messages:[{data:[{role:'user',content:'more recent'},{role:'assistant',content:'older'}]},{},{}],
      student_onboarding:[{}],
    });
    const result=await assigned(req({programSlug:'hvac',message:'New question'}));
    expect(result.status).toBe(200);
    const {messages,providerPolicy}=m.inference.mock.calls[0][0];
    expect(providerPolicy).toBe('owned-only');
    expect(messages.slice(1).map((x:any)=>x.content)).toEqual(['older','more recent','New question']);
    expect(messages[0].content).toContain('assigned course style');
    expect(db.find(q=>q.table==='ai_instructor_assignments')?.operations).toEqual(expect.arrayContaining([
      ['eq','student_id','learner-id'],['eq','program_slug','hvac'],['eq','status','active'],
    ]));
    expect(db.find(q=>q.table==='ai_instructors')?.operations).toContainEqual(['eq','active',true]);
    expect(db.find(q=>q.table==='chat_messages')?.operations).toContainEqual(['order','created_at',{ascending:false}]);
    const inserts = db.filter(q => q.table === 'chat_messages')
      .flatMap(q => q.operations.filter(([operation]) => operation === 'insert'));
    expect(inserts).toEqual([
      ['insert', { session_id: 'existing-session', sender_id: 'learner-id', role: 'user', is_ai_generated: false, content: 'New question' }],
      ['insert', { session_id: 'existing-session', sender_id: 'instructor', role: 'assistant', is_ai_generated: true, content: 'One learner response' }],
    ]);
    expect(db.some(q=>q.table==='student_ai_assignments')).toBe(false);
  });
  it.each([['another-program',admitted],['hvac',{...admitted,suspended_at:'today'}],['hvac',{...admitted,revoked_at:'today'}]])(
    'denies unowned or suspended programs before history or inference', async (programSlug, enrollment) => {
      const db = database({program_enrollments:[{data:[enrollment]}]});
      expect((await assigned(req({programSlug,message:'Question'}))).status).toBe(403);
      expect(db.map(q=>q.table)).toEqual(['program_enrollments']);
      expect(m.inference).not.toHaveBeenCalled();
    });
  it('preserves signed-in history behind the program gate and rejects ambiguous no-program requests', async () => {
    database({program_enrollments:[{data:[admitted,{...admitted,program:{slug:'other'},program_id:'other-id'}]}]});
    expect((await assignedHistory(new NextRequest('http://localhost/api/ai/chat'))).status).toBe(409);
    const db=database({program_enrollments:[{data:[admitted]}],ai_chat_sessions:[{data:{id:'prior'}}],chat_messages:[{data:[{role:'assistant',content:'history'}]}]});
    const res=await assignedHistory(new NextRequest('http://localhost/api/ai/chat?programSlug=hvac'));
    expect(await res.json()).toEqual({messages:[{role:'assistant',content:'history'}]});
    expect(db.find(q=>q.table==='ai_chat_sessions')?.operations).toContainEqual(['eq','student_id','learner-id']);
  });
});
