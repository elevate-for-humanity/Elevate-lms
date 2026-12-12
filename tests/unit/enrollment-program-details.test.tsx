import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useParams: () => ({ programId: 'nail-technician-apprenticeship' }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
import EnrollPage from '../../apps/marketing/app/enroll/[programId]/page';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, '', '/'); });

describe('enrollment program details', () => {
  it.each([null, 0, 12])('renders nullable duration %s without an incomplete label', async weeks => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes('/api/enroll/program/') ? { program: {
        id: 'program-id', name: 'Nail Technician Apprenticeship',
        slug: 'nail-technician-apprenticeship', duration_weeks: weeks,
        description: 'Registered competency-based apprenticeship.',
        price: 6000, total_cost: 6000, is_free: false, funding_eligible: false,
      } } : {},
    ), { status: url.includes('payment-status') ? 401 : 200 })));
    render(<EnrollPage />);
    expect(await screen.findByRole('heading', { name: 'Full Enrollment Application — Nail Technician Apprenticeship' })).toBeInTheDocument();
    if (weeks) expect(screen.getByText('Duration: 12 weeks')).toBeInTheDocument();
    else expect(screen.queryByText(/Duration:/)).not.toBeInTheDocument();
    // Owner rule (2026-11-28): the funding path is chosen before any payment
    // step, so the initial button asks for that choice instead of payment.
    expect(screen.getByRole('button', { name: 'Choose a funding path to continue' })).toBeInTheDocument();
  });
});

// All payment requests remain stubbed; the real calculator and enrollment state
// are exercised without creating an invoice or changing an account.
describe('canonical enrollment installment handoff', () => {
  it.each([
    { price: 450, query: '', expected: 450, invalid: false },
    { price: 6000, query: '', expected: 600, invalid: false },
    { price: 6000, query: '?down_payment=900.25&coupon=QA-SYNTHETIC', expected: 900.25, invalid: false },
    { price: 6000, query: '?down_payment=599.99', expected: 599.99, invalid: true },
  ])('preserves only explicit choices and caps the untouched default: $price $query', async ({price, query, expected, invalid}) => {
    window.history.replaceState({}, '', '/enroll/nail-technician-apprenticeship' + query);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(
      url.includes('/api/enroll/program/') ? { program: {
        id: 'program-id', name: 'Nail Technician Apprenticeship',
        slug: 'nail-technician-apprenticeship', duration_weeks: 12,
        description: 'Isolated QA apprenticeship fixture.',
        price, total_cost: price, is_free: false, funding_eligible: false,
        requires_license: false,
      } } : {},
    ), { status: url.includes('payment-status') ? 401 : 200 })));
    render(<EnrollPage />);
    fireEvent.click(await screen.findByRole('radio', { name: /Self-pay/ }));
    const input = await screen.findByRole('spinbutton', { name: 'Down payment calculator' });
    expect(input).toHaveValue(expected);
    expect(input).toHaveAttribute('aria-invalid', String(invalid));
    if (invalid) expect(screen.getByRole('alert')).toHaveTextContent(/Choose a down payment between/);
    else expect(screen.getByText('Due today:', { exact: false })).toBeInTheDocument();
    if (query.includes('coupon=')) expect(screen.getByRole('textbox', { name: /Coupon or promotion code/ })).toHaveValue('QA-SYNTHETIC');
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('/api/programs/enroll/checkout'))).toBe(false);
  });
});
