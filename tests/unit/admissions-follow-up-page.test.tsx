import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import Page from '@/apps/admin/app/crm/admissions-follow-up/page';
const source = vi.hoisted(() => ({ auth: vi.fn(), rows: vi.fn() }));
vi.mock('@/lib/auth/require-role', () => ({ requireRole: source.auth }));
vi.mock('@/lib/admin/get-admin-dashboard-data', () => ({ getAdmissionsFollowUps: source.rows }));
it('makes later overdue records available from the same admissions source only to administrators', async () => {
  source.rows.mockResolvedValue(Array.from({ length: 32 }, (_, id) => ({ id, href: '/applications/review/' + id, name: 'Lead ' + id, days_stale: 15 })));
  const page = async (number: string) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ page: number }) }));
  expect(await page('1')).toContain('?page=2');
  const second = await page('2');
  expect(second).toContain('/applications/review/31');
  expect(second).not.toContain('/applications/review/24');
  expect(source.auth).toHaveBeenCalledWith(['admin', 'super_admin']);
  await expect(page('3')).rejects.toThrow();
});
