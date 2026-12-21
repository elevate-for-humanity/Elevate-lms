import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ASE_ENTRY_LEVEL_INFORMATION } from '../../lib/testing/ase-entry-level';
import { ACTIVE_PROVIDERS, CERT_PROVIDERS } from '../../lib/testing/proctoring-capabilities';
import { getPublicTestingPricingState } from '../../lib/testing/public-pricing';
import { DIESEL_MECHANIC } from '../../data/programs/diesel-mechanic';
import DieselTrainingPlan from '../../components/programs/DieselTrainingPlan';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement('a', { href }, children),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/marketing/PublicEditorialHero', () => ({
  PublicEditorialHero: () => null,
}));
vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/testing/TestingPolicies', () => ({ default: () => null }));
vi.mock('@/components/testing/TestingBooking', () => ({ default: () => null }));
vi.mock('@/components/testing/TestingCart', () => ({
  default: () => null,
  AddExamToCartButton: () => null,
}));

import TestingPage from '../../apps/marketing/app/testing/page';

describe('ASE information on the current public testing route', () => {
  it('renders the contact-only information where candidates actually browse exams', async () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(await TestingPage({}));
    const section = host.querySelector('#ase-entry-level');

    expect(section).not.toBeNull();
    expect(section?.textContent).toContain('ASE Entry-Level testing');
    expect(section?.textContent).toContain(ASE_ENTRY_LEVEL_INFORMATION.availability);
    expect(section?.textContent).toContain(ASE_ENTRY_LEVEL_INFORMATION.credential);
    expect(section?.textContent).toContain(ASE_ENTRY_LEVEL_INFORMATION.professionalPreparation);
    expect(section?.querySelector('a')?.getAttribute('href')).toBe('/contact');
    expect(section?.querySelectorAll('button, form, input')).toHaveLength(0);
    expect(section?.querySelector('a[href*="checkout"]')).toBeNull();
    expect(section?.textContent).not.toMatch(/\$\d/);
  });

  it('does not turn a proctor assignment into an active provider or verified sale', () => {
    expect(ASE_ENTRY_LEVEL_INFORMATION.kind).toBe('information-only');
    expect(CERT_PROVIDERS.ase).toBeUndefined();
    expect(ACTIVE_PROVIDERS.some((provider) => provider.key === 'ase')).toBe(false);
    expect(getPublicTestingPricingState('ase')).toBe('quote');
  });
});

describe('diesel practical-training disclosure', () => {
  it('shows the existing 160-hour practical allocation within the 240-hour plan', () => {
    const hours = DIESEL_MECHANIC.hoursBreakdown;
    expect(hours).toEqual({
      onlineInstruction: 40,
      handsOnLab: 160,
      examPrep: 20,
      careerPlacement: 20,
    });

    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(createElement(DieselTrainingPlan, { hours }));
    expect(host.querySelector('h2')?.textContent).toBe('Your 240-hour training plan');
    const blocks = Array.from(host.querySelectorAll('dl > div'));
    expect(blocks.map((block) => block.querySelector('dd')?.textContent)).toEqual([
      '40 hours', '160 hours', '20 hours', '20 hours',
    ]);
    expect(blocks[1].querySelector('dt')?.textContent).toBe('Supervised hands-on training');
    expect(host.textContent).toContain('documented attendance and skills assessments');
  });

  it('does not invent a delivery split for a module-only record', () => {
    const markup = renderToStaticMarkup(createElement(DieselTrainingPlan, {
      hours: { modules: [{ label: 'Documented module', hours: 240 }] },
    }));
    expect(markup).toBe('');
  });
});
