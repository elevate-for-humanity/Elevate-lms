/**
 * Barber page sign-in + enroll entry defects (2026-12-16):
 * 1. Header Sign In was only rendered at >=1440px; below that it was buried
 *    in the mobile drawer, so phone/compact-laptop visitors saw no sign-in.
 * 2. The barber page "Open Payment Calculator" button linked to the
 *    auth-guarded payment-setup route, bouncing new visitors to sign-in
 *    instead of the calculator embedded on the same page.
 * 3. The calculator's enroll buttons stayed disabled until the pricing
 *    confirmation fetch succeeded, so a slow/failed fetch left a dead
 *    enroll button even though checkout re-prices server-side.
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

  it('keeps enroll buttons enabled when pricing confirmation fails but server pricing is known', async () => {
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
    const depositPlan = screen.getByRole('button', { name: /Deposit \+ payment plan/i });
    expect(payInFull).toBeEnabled();
    expect(depositPlan).toBeEnabled();
  });
});
