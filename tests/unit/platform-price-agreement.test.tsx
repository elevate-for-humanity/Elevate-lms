import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import StorePlansPage, { dynamic } from '@/apps/marketing/app/store/plans/page';
import { ADD_ON_MARKETPLACE, BASE_PLANS, getBasePlan } from '@/lib/store/platform-pricing';

vi.mock('@/components/ui/Breadcrumbs', () => ({ Breadcrumbs: () => null }));
vi.mock('@/components/store/InlineStoreDemo', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Independent prices for the public subscription catalog. The standalone apps
// use other product IDs and must never supply the platform amounts.
const plans = { Solo: [29, 290], Business: [59, 590], Professional: [99, 990] };
const addons = {
  'ai-addon': 19,
  'paris-assistant': 19,
  'ellie-assistant': 19,
  'lizzy-assistant': 29,
  'zora-assistant': 29,
  'ai-team': 79,
  'ai-voice': 15,
  'text-messaging': 15,
  'student-management': 49,
  'workforce-development': 99,
  'apprenticeship-management': 99,
  'employer-portal': 49,
  'credential-testing-center': 49,
  'additional-user': 10,
  'additional-location': 25,
  'additional-storage': 10,
};

async function openPlans(params: Record<string, string | string[]> = {}) {
  return StorePlansPage({ searchParams: Promise.resolve(params) });
}

describe('storefront subscription prices', () => {
  it('keeps all public plan and add-on cards in the same billing interval', async () => {
    expect(dynamic).toBe('force-dynamic');
    render(await openPlans());
    const visible = ADD_ON_MARKETPLACE.filter((item) => !item.hiddenFromMarketplace);
    expect(visible.map((item) => item.slug).sort()).toEqual(Object.keys(addons).sort());
    expect(Object.values(BASE_PLANS).map((plan) => plan.name)).toEqual(Object.keys(plans));
    for (const annual of [false, true]) {
      if (annual) fireEvent.click(screen.getByRole('button', { name: /^Annual/ }));
      const suffix = annual ? '/yr' : '/mo';
      for (const [name, amounts] of Object.entries(plans)) {
        const card = within(screen.getByRole('heading', { name }).parentElement!);
        const expected = '$' + amounts[annual ? 1 : 0] + suffix;
        expect(card.getByRole('button', { name: 'Subscribe — ' + expected })).toBeTruthy();
      }
      for (const addon of visible) {
        const card = within(screen.getByRole('heading', { name: addon.name }).parentElement!);
        const amount = addons[addon.slug as keyof typeof addons] * (annual ? 12 : 1);
        expect(card.getByText('$' + amount + suffix)).toBeTruthy();
      }
    }
  });

  it('restores saved annual checkout, de-duplicates additions and excludes included or managed items', async () => {
    const post = vi.fn(async () => new Response('{}', { status: 401 }));
    vi.stubGlobal('fetch', post);
    const { rerender } = render(await openPlans({
      plan: 'business',
      interval: 'annual',
      addon: 'paris-assistant',
      addons: ['paris-assistant,text-messaging', 'white-label-mobile,unlisted'],
    }));
    const business = within(screen.getByRole('heading', { name: 'Business' }).parentElement!);
    expect(business.getByText('Your saved plan')).toBeTruthy();
    expect(business.getByText(/Already included: Text Messaging/)).toBeTruthy();
    fireEvent.click(business.getByRole('button', { name: 'Subscribe — $818/yr' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/api/store/platform-checkout', expect.objectContaining({
      body: JSON.stringify({ planId: 'business', interval: 'annual', addonSlugs: ['paris-assistant'] }),
    }));
    const login = await screen.findByRole('link', { name: 'Sign in to subscribe' });
    const target = new URL(login.getAttribute('href')!).searchParams.get('redirect');
    expect(target).toBe('/store/plans?plan=business&interval=annual&addons=paris-assistant');
    rerender(await openPlans({ plan: 'professional', addon: 'paris-assistant' }));
    const professional = within(screen.getByRole('heading', { name: 'Professional' }).parentElement!);
    expect(professional.getByText('Your saved plan')).toBeTruthy();
    expect(professional.getByRole('button', { name: 'Subscribe — $118/mo' })).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('only resolves real plan IDs', () => {
    expect(getBasePlan('constructor')).toBeNull();
    expect(getBasePlan('__proto__')).toBeNull();
    expect(getBasePlan('business')).toBe(BASE_PLANS.business);
  });
});
