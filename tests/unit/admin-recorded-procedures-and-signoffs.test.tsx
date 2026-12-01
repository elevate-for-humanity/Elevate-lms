import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ data: [] as Record<string, unknown>[], error: null as null | { message: string }, tables: [] as string[] }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn(async () => ({ user: {id: 'admin'}, effectiveRoles: ['admin'] })) }));
vi.mock('@/lib/staff-portal/access', () => ({ requireStaffPortalAccess: vi.fn(async () => ({user: {id:'staff'},effectiveRoles:['staff']})) }));
vi.mock('@/lib/admin/authorized-data-client', () => ({ getAuthorizedAdminDataClient: vi.fn(async () => ({ from(table: string) {
  state.tables.push(table); const query = { select: () => query, order: () => query, limit: () => query, eq: () => query, maybeSingle: () => Promise.resolve({data:state.data[0]??null,error:state.error}), then: (resolve: (x: unknown)=>unknown) => Promise.resolve({data:state.data,error:state.error,count:state.data.length}).then(resolve) }; return query;
} })) }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('NOT_FOUND'); } }));
import SOPsPage from '@/apps/admin/app/sops/page';
import SOPDetail from '@/apps/admin/app/sops/[id]/page';
import HoursPage from '@/apps/admin/app/staff-portal/hours/page';
import CompetenciesPage from '@/apps/admin/app/staff-portal/competencies/page';
import ReportsPage from '@/apps/admin/app/staff-portal/reports/page';
import MessagesPage from '@/apps/admin/app/staff-portal/messages/page';

beforeEach(() => { state.data=[]; state.error=null; state.tables=[]; });
it('reads real procedures and shows a truthful empty state instead of fabricated Active SOPs', async () => {
 const html=renderToStaticMarkup(await SOPsPage());
 expect(state.tables).toEqual(['staff_processes']); expect(html).toContain('No operating procedures recorded'); expect(html).not.toContain('/sops/new'); expect(html).not.toContain('Payment Processing');
});
it('renders recorded procedure content and rejects absent/invalid detail IDs', async () => {
 state.data=[{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',name:'Recorded procedure',category:'Enrollment',steps:['Verify evidence'],description:'Actual description'}];
 const html=renderToStaticMarkup(await SOPDetail({params:Promise.resolve({id:String(state.data[0].id)})}));
 expect(html).toContain('Recorded procedure');expect(html).toContain('Verify evidence');expect(html).not.toContain('Recently');
 state.data=[]; await expect(SOPDetail({params:Promise.resolve({id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'})})).rejects.toThrow('NOT_FOUND');
 await expect(SOPDetail({params:Promise.resolve({id:'1'})})).rejects.toThrow('NOT_FOUND');
});
it('uses recorded hour entries, keeps accepted/claimed distinct and removes fictional approval controls', async () => {
 state.data=[{id:'hours-1',user_id:'learner-id',work_date:'2026-12-01',hours_claimed:8,accepted_hours:0,status:'pending'}];
 const html=renderToStaticMarkup(await HoursPage());expect(state.tables).toEqual(['hour_entries']);expect(html).toContain('learner-id');expect(html).toContain('Claimed hours');expect(html).toContain('Accepted hours');expect(html).not.toContain('Marcus Johnson');expect(html).not.toContain('68h');expect(html).not.toContain('<button');
});
it('reads sign-offs without inventing skill totals or pending learners', async () => {
 state.data=[{id:'signoff-1',apprentice_id:'apprentice-real',competency_name:'Evidence review',status:'pending'}];
 const html=renderToStaticMarkup(await CompetenciesPage());expect(state.tables).toEqual(['competency_signoffs']);expect(html).toContain('Evidence review');expect(html).not.toContain('Marcus Johnson');expect(html).not.toContain('38/45');expect(html).not.toContain('<button');
});
it.each([['procedures',SOPsPage],['hours',HoursPage],['competencies',CompetenciesPage]] as const)('does not turn %s read failures into an empty success', async (_,page) => {
 state.error={message:'permission denied'}; const html=renderToStaticMarkup(await page());expect(html).toContain('role="alert"');expect(html).toContain('could not load');expect(html).not.toContain('No operating procedures recorded');expect(html).not.toContain('0 recorded');
});

it('uses recorded reports rather than fictional downloads and links to the canonical communications hub', async () => {
 state.data=[{id:'report-real',placement_id:'placement-real',week_start:'2026-11-23',week_end:'2026-11-29',hours_total:7,status:'submitted'}];
 const reports=renderToStaticMarkup(await ReportsPage());expect(state.tables).toEqual(['apprentice_weekly_reports']);expect(reports).toContain('placement-real');expect(reports).not.toContain('124 KB');expect(reports).not.toContain('Q1 Competency Summary');
 const messages=renderToStaticMarkup(await MessagesPage());expect(messages).toContain('href="/phone/email"');expect(messages).toContain('href="/phone/inbox"');expect(messages).not.toContain('Marcus Johnson');expect(messages).not.toContain('Thank you for approving');expect(messages).not.toContain('<button');
});
