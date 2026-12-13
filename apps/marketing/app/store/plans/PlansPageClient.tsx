'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ADD_ON_MARKETPLACE, PRICE_CHANGE_LOG, PRICING_VERSION } from '@/lib/store/platform-pricing';
import { PlatformBasePlansSection } from '@/components/store/PlatformBasePlansSection';
import { AddOnMarketplaceSection } from '@/components/store/AddOnMarketplaceSection';

export function PlansPageClient({
  initialAddon,
  initialAddons,
  initialInterval = 'monthly',
}: {
  vertical?: string;
  initialAddon?: string;
  initialAddons?: string;
  initialInterval?: 'monthly' | 'annual';
}) {
  const validInitialAddon = initialAddon && ADD_ON_MARKETPLACE.some(
    (addon) => addon.slug === initialAddon && !addon.hiddenFromMarketplace,
  )
    ? initialAddon
    : undefined;
  const [selectedAddons, setSelectedAddons] = useState<string[]>(() => [...new Set([...(validInitialAddon ? [validInitialAddon] : []), ...(initialAddons || '').split(',')])].filter((slug) => ADD_ON_MARKETPLACE.some((addon) => addon.slug === slug && !addon.hiddenFromMarketplace)));
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState('');

  const toggleAddon = (slug: string) => {
    setSelectedAddons((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  async function openBillingPortal() {
    setBillingBusy(true);
    setBillingError('');
    try {
      const response = await fetch('/api/store/billing-portal', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.url) {
        throw new Error(data?.error ?? 'Unable to open billing portal');
      }
      window.location.assign(data.url);
    } catch (error) {
      setBillingError(error instanceof Error ? error.message : 'Unable to open billing portal');
      setBillingBusy(false);
    }
  }

  return (
    <>
      <PlatformBasePlansSection
        selectedAddonSlugs={selectedAddons}
        initialInterval={initialInterval}
        headline="Base plans"
        subheadline="Start with the essentials. Add AI assistants and business, education, workforce or testing modules as you grow."
      />
      <AddOnMarketplaceSection selectedSlugs={selectedAddons} onToggle={toggleAddon} />
      <section className="py-12 px-4 border-t border-slate-200">
        <div className="max-w-3xl mx-auto text-sm text-slate-600">
          <h2 className="text-xl font-bold text-slate-900 mb-2">Pricing change log</h2>
          <p className="mb-4">
            Pricing version {PRICING_VERSION}. Every price on this page comes from one canonical
            pricing table. When a price is corrected, the change is recorded here — the previous
            value, the corrected value, and the record it was verified against — so the price you
            see is always the price in effect.
          </p>
          <ul className="space-y-2 text-left">
            {PRICE_CHANGE_LOG.map((entry) => (
              <li key={`${entry.item}-${entry.field}-${entry.oldValue}-${entry.surface ?? ''}`}>
                <span className="font-semibold text-slate-800">{entry.item}</span>
                {' — '}
                {entry.oldValue === null ? 'no published price' : `$${entry.oldValue}`}
                {' → '}
                {entry.newValue === null ? 'no published price' : `$${entry.newValue}`}
                {entry.field === 'priceMonthly' ? '/mo' : ''}
                {` (effective ${entry.effectiveDate}`}
                {entry.surface ? `; corrected on: ${entry.surface}` : ''}
                {`) — verified against: ${entry.source}`}
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="py-12 px-4 border-t border-slate-200">
        <div className="max-w-3xl mx-auto text-center text-sm text-slate-600">
          <div className="mb-5 flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => void openBillingPortal()}
              disabled={billingBusy}
              className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {billingBusy ? 'Opening billing…' : 'Manage subscription & billing'}
            </button>
            {billingError && <p className="text-xs font-semibold text-rose-700">{billingError}</p>}
          </div>
          <p className="mb-4">
            Need a full platform license or source-code clone?{' '}
            <Link href="/store/licenses" className="text-brand-blue-600 font-semibold hover:underline">
              Enterprise licensing
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
