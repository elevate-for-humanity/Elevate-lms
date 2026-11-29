import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({ profiles: [] as any[], enrollments: [] as any[] }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn(() => ({})) }));
vi.mock('@/lib/admin/student-directory-enrollments', async (original) => ({
  ...await original<typeof import('@/lib/admin/student-directory-enrollments')>(),
  loadStudentDirectory: vi.fn(() => fixtures),
}));
vi.mock('@/components/admin/AdminPageShell', () => ({
  AdminPageShell: ({children, stats}: any) => <main><output>{JSON.stringify(stats.map(({label,value}:any)=>({label,value})))}</output>{children}</main>,
  AdminCard: ({children}:any) => <section>{children}</section>,
  AdminEmptyState: () => <p>No students</p>,
}));
import StudentsPage from '@/apps/admin/app/students/page';

beforeEach(() => {
  fixtures.profiles = Array.from({length: 103}, (_, i) => ({id:`student-${i}`, full_name:`Learner ${String(i).padStart(3,'0')}`, email:`learner-${i}@real.org`}));
  fixtures.profiles.push({id:'qa-only',full_name:'[QA E2E] Audit learner',email:'audit@qa.invalid'});
});

it('renders bounded pages while preserving full-directory counts and audit/search filters', async () => {
  const html = renderToStaticMarkup(await StudentsPage({searchParams:Promise.resolve({page:'2'})}));
  expect(html).toContain('Learner 050');
  expect(html).toContain('Learner 099');
  expect(html).not.toContain('Learner 049');
  expect(html).not.toContain('Learner 100');
  expect(html).not.toContain('[QA E2E] Audit learner');
  expect(html).toContain('Page 2 of 3');
  expect(html).toContain('href="/students?page=3"');
  expect(html).toContain('&quot;label&quot;:&quot;Total Students&quot;,&quot;value&quot;:103');
  const audit = renderToStaticMarkup(await StudentsPage({searchParams:Promise.resolve({include_test:'1',search:'learner',page:'3'})}));
  expect(audit).toContain('[QA E2E] Audit learner');
  expect(audit).toContain('include_test=1&amp;search=learner&amp;page=2');
});

it('clamps out-of-range pages and applies search before slicing', async () => {
  const html = renderToStaticMarkup(await StudentsPage({searchParams:Promise.resolve({page:'9999',search:'Learner 102'})}));
  expect(html).toContain('Learner 102');
  expect(html).not.toContain('Learner 101');
  expect(html).not.toContain('Next page');
  const first = renderToStaticMarkup(await StudentsPage({searchParams:Promise.resolve({page:'-1'})}));
  expect(first).toContain('Learner 000');
  expect(first).not.toContain('Learner 050');
});
