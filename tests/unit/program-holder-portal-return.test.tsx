import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { siteUrls } from '@/lib/utils/site-urls';
import media from '@/lib/program-holder/onboarding-media.json';
import Handbook from '@/apps/lms/app/program-holder/handbook/page';
import Onboarding from '@/apps/lms/app/program-holder/onboarding/page';
import LoginPage from '@/apps/lms/app/login/page';
import NonCompete from '@/apps/lms/app/program-holder/non-compete/page';
import Rights from '@/apps/lms/app/program-holder/rights-responsibilities/page';

vi.mock('@/lib/auth/require-program-holder', () => ({ requireProgramHolder: vi.fn() }));
vi.mock('@/components/program-holder/FullProgramHostAgreement', () => ({ default: () => null }));
vi.mock('@/lib/program-holder/workspace', () => ({ getProgramHolderWorkspace: async () => ({ holder: { features: {} } }) }));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['/program-holder/students', '', '/program-holder/students'],
  ['/program-holder/documents', '#acknowledgements', '/program-holder/documents#acknowledgements'],
  ['/program-holder/documents', '#required-documents', '/program-holder/documents#required-documents'],
  ['/program-holder/handbook', '#sign-handbook', '/program-holder/handbook#sign-handbook'],
  ['/program-holder/students', '#sign-handbook', '/program-holder/students'],
])('resumes %s after sign-in with fragment %s', async (path, hash, destination) => {
  const assign = vi.fn();
  const location = { origin: siteUrls.lms, search: '?redirect=' + encodeURIComponent(path), hash, assign };
  vi.stubGlobal('window', new Proxy(window, {
    get(target, key) { return key === 'location' ? location : Reflect.get(target, key); },
  }));
  const user = { id: 'holder' };
  const profile = { role: 'program_holder', onboarding_completed: false, portal_type: null };
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ success: true, user }))
    .mockResolvedValueOnce(Response.json({ user, profile, secondaryRoles: [] })));
  render(<LoginPage />);
  await screen.findByRole('heading', { name: 'Program Holder Login' });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'holder@example.invalid' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'test-only-password' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);
  await waitFor(() => expect(assign).toHaveBeenCalledWith(siteUrls.lms + destination));
  expect(assign).toHaveBeenCalledTimes(1);
});

function holderWith(receipts: string[], failed = false) {
  const db = {
    from(table: string) {
      const filters = new Map<string, string>();
      const query = {
        select: () => query,
        eq(key: string, value: string) {
          filters.set(key, value);
          return query;
        },
        limit: () => query,
        maybeSingle() {
          if (table === 'program_holders') {
            expect(filters.get('id')).toBe('holder');
            return { data: { status: 'active', approved_at: '2026-01-01' } };
          }
          expect(table).toBe('program_holder_acknowledgements');
          expect(filters.get('user_id')).toBe('owner');
          expect(filters.get('document_type')).toBe(media.version);
          return { data: receipts.includes(media.version) ? { id: 'receipt' } : null, error: failed };
        },
        in(key: string, values: string[]) {
          expect(table).toBe('program_holder_acknowledgements');
          expect(filters.get('user_id')).toBe('owner');
          expect(key).toBe('document_type');
          const data = receipts.filter(type => values.includes(type))
            .map(document_type => ({ document_type, acknowledged_at: '2026-01-01' }));
          return { data, error: failed };
        },
      };
      return query;
    },
  };
  vi.mocked(requireProgramHolder).mockResolvedValue({
    mode: 'holder', isPlatformAdmin: false, holderId: 'holder', user: { id: 'owner' },
    profile: { id: 'owner', program_holder_id: 'holder', role: 'program_holder' },
    tenantId: null, programIds: [], db,
  });
}

it('keeps a verified holder on the roster and excludes learner-only accounts', () => {
  const path = '/program-holder/students';
  const target = siteUrls.lms + path;
  expect(resolveRoleCompatiblePostLoginUrl(path, 'program_holder')).toBe(target);
  expect(resolveRoleCompatiblePostLoginUrl(path, 'program_holder', ['program_holder', 'student'])).toBe(target);
  expect(resolveRoleCompatiblePostLoginUrl(path, 'student')).not.toBe(target);
});

it.each([NonCompete, Rights])('links %s directly to the acknowledgement section', async (page) => {
  holderWith(['nda', 'non_compete', 'rights']);
  render(await page());
  expect(screen.getByRole('link', { name: 'Review acknowledgements' }))
    .toHaveAttribute('href', '/program-holder/documents#acknowledgements');
});

it('routes a returning holder to the checklist only for the current orientation', async () => {
  holderWith([media.version]);
  await expect(Onboarding()).rejects.toThrow('/program-holder/compliance');
  holderWith(['older-version']);
  await expect(Onboarding()).rejects.toThrow('/program-holder/orientation');
});

it('shows a legacy handbook receipt without asserting a typed signature or asking again', async () => {
  holderWith(['handbook']);
  render(await Handbook());
  expect(screen.getByRole('status')).toHaveTextContent('handbook acknowledgement is on file');
  expect(screen.queryByText('Your electronic signature is recorded.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Sign handbook' })).toBeNull();
});

it('prefers a verified signature when both receipts exist', async () => {
  holderWith(['handbook', 'handbook_signature_v1']);
  render(await Handbook());
  expect(screen.getByRole('status')).toHaveTextContent('Your electronic signature is recorded.');
});

it('keeps signing available to a holder with no prior handbook receipt', async () => {
  holderWith([]);
  render(await Handbook());
  expect(screen.getByRole('button', { name: 'Sign handbook' })).toBeEnabled();
  expect(screen.getByRole('textbox')).toBeRequired();
  expect(screen.getByRole('checkbox')).toBeRequired();
});

it('does not prompt for new signatures or orientation when receipt lookup fails', async () => {
  holderWith([], true);
  render(await Handbook());
  expect(screen.getByRole('alert')).toHaveTextContent('could not load');
  expect(screen.queryByRole('button', { name: 'Sign handbook' })).toBeNull();
  await expect(Onboarding()).rejects.toThrow('orientation status could not load');
});
