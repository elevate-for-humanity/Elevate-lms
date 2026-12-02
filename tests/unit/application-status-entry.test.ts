// @vitest-environment node
import { expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
import ApplicationStatusPage from '@/apps/lms/app/status/application/page';

it('routes legacy status entry to the authenticated applicant workspace without requiring or forwarding a URL token', () => {
  ApplicationStatusPage();
  expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith('/lms/apply/status');
});
