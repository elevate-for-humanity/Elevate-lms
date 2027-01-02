/**
 * Barber page sign-in + enroll entry defects (2026-12-16):
 * 1. Header Sign In was only rendered at >=1440px; below that it was buried
 *    in the mobile drawer, so phone/compact-laptop visitors saw no sign-in.
 * 2. The barber page "Open Payment Calculator" button linked to the
 *    auth-guarded payment-setup route, bouncing new visitors to sign-in
 *    instead of the calculator embedded on the same page.
 * 3. The calculator's enroll buttons stay disabled until pricing is
 *    confirmed (payment integrity: never enroll from unconfirmed pricing,
 *    pinned by public-installment-selection and program-e2e-flows), so a
 *    failed confirmation must leave a visible Retry pricing path instead
 *    of a dead end. (PR #3420 briefly made Pay in full the only action;
 *    the $600 deposit + payment plan action was restored Dec 24, 2026 on
 *    the owner's order, so both actions render and both stay gated.)
 * 4. Dec 31, 2026 sweep correction to (3): program pages pass
 *    initialPricing rendered server-side from the canonical program
 *    record — that IS confirmed pricing, and enrollment re-prices from
 *    the record server-side before any invoice exists. The client fetch
 *    is only a refresh; in production it hung/failed and left the HVAC
 *    and CDL pay buttons disabled on "Confirming current tuition…" for
 *    real visitors. With server pricing present, a failed or stuck
 *    refresh must leave both actions ENABLED. The gate in (3) still
 *    applies when no server pricing was provided.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import PaymentPlanCalculator from '@/components/programs/PaymentPlanCalculator';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('barber sign-in and enroll entry points', () => {
  it('renders a visible Sign In link in the compact header, not only in the drawer', () => {
    const src = fs.readFileSync(path.resolve('components/site/Header.tsx'), 'utf-8');
    const compact = src.slice(src.indexOf('min-[1440px]:hidden'));
    expect(compact).toContain('href={ROUTES.login}');
    expect(compact).toContain('Sign In');
  });

  it('points Open Payment Calculator at the in-page calculator, not the auth-guarded route', () => {
    const src = fs.readFileSync(
      path.resolve('apps/marketing/app/programs/barber-apprenticeship/page.tsx'),
      'utf-8',
    );
    expect(src).toContain('href="#barber-payment-calculator"');
    expect(src).toContain('id="barber-payment-calculator"');
    expect(src).not.toContain('href="/programs/barber-apprenticeship/payment-setup"');
  });

  it('keeps enroll available from server-confirmed pricing when the refresh fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('pricing unavailable')),
    );
    render(
      <PaymentPlanCalculator
        programSlug="barber-apprenticeship"
        initialPricing={{ tuitionCents: 498000, programName: 'Barber Apprenticeship' }}
      />,
    );
    const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
    expect(payInFull).toBeEnabled();
    expect(screen.getByRole('button', { name: /Deposit \+ payment plan/i })).toBeEnabled();
    // The failed refresh is disclosed, with a retry that does not gate payment.
    expect(await screen.findByRole('button', { name: /Retry pricing/i })).toBeEnabled();
    expect(screen.getByText(/Showing the published tuition/i)).toBeTruthy();
  });

  it('keeps enroll available while the refresh fetch never resolves (the Dec 31 production defect)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <PaymentPlanCalculator
        programSlug="hvac-technician"
        initialPricing={{ tuitionCents: 500000, programName: 'HVAC Certification' }}
      />,
    );
    const payInFull = await screen.findByRole('button', { name: /Pay in full/i });
    expect(payInFull).toBeEnabled();
    expect(screen.getByRole('button', { name: /Deposit \+ payment plan/i })).toBeEnabled();
    expect(screen.queryByText(/Confirming current tuition/i)).toBeNull();
  });

  it('keeps enroll gated with a visible retry when no server pricing exists and confirmation fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('pricing unavailable')),
    );
    render(<PaymentPlanCalculator programSlug="barber-apprenticeship" />);
    expect(await screen.findByText(/Payment options are temporarily unavailable/i)).toBeTruthy();
    expect(await screen.findByRole('button', { name: /Retry pricing/i })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Pay in full/i })).toBeNull();
  });
});
