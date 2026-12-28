'use client';
import { useCallback, useEffect, useState } from 'react';
import { INVICTA_PLAY_HEADER, INVICTA_PLAY_HEADER_VALUE, INVICTA_PLAY_BILLING_PATH } from '@/lib/invicta/play-distribution';
import {
  GOOGLE_PLAY_BILLING_SERVICE,
  INVICTA_PLAY_BILLING_PRODUCTS,
  type InvictaPlayBillingProduct,
} from '@/lib/invicta/play-billing';

/**
 * Google Play Billing for Invicta subscriptions (owner ruling,
 * Dec 27, 2026, 06:12 ET). The purchase itself runs through the
 * Digital Goods API + Payment Request on the device; the resulting
 * purchase token is verified by OUR server against Google's API
 * before any entitlement exists (see the billing route). This panel
 * renders nothing where the Digital Goods API is unavailable (plain
 * browser, pre-billing app build), so the surface is unchanged there.
 */

interface DigitalGoodsItemDetails {
  itemId: string;
  title?: string;
  description?: string;
  price?: { currency: string; value: string };
}
interface DigitalGoodsPurchase {
  itemId: string;
  purchaseToken: string;
}
interface DigitalGoodsService {
  getDetails(itemIds: string[]): Promise<DigitalGoodsItemDetails[]>;
  listPurchases(): Promise<DigitalGoodsPurchase[]>;
}
declare global {
  interface Window {
    getDigitalGoodsService?: (storeId: string) => Promise<DigitalGoodsService>;
  }
}

const header = { [INVICTA_PLAY_HEADER]: INVICTA_PLAY_HEADER_VALUE };

async function getService(): Promise<DigitalGoodsService | null> {
  if (typeof window === 'undefined' || typeof window.getDigitalGoodsService !== 'function') return null;
  try {
    return await window.getDigitalGoodsService(GOOGLE_PLAY_BILLING_SERVICE);
  } catch {
    return null;
  }
}

export function PlayBillingPanel() {
  const [service, setService] = useState<DigitalGoodsService | null>(null);
  const [ready, setReady] = useState(false);
  const [details, setDetails] = useState<Map<string, DigitalGoodsItemDetails>>(new Map());
  const [buying, setBuying] = useState<string | null>(null);
  const [status, setStatus] = useState('');

  const restore = useCallback(async (svc: DigitalGoodsService, quiet: boolean) => {
    try {
      const purchases = await svc.listPurchases();
      if (!purchases.length) {
        if (!quiet) setStatus('No Google Play subscription was found for this Google account.');
        return;
      }
      const r = await fetch(INVICTA_PLAY_BILLING_PATH, {
        method: 'POST',
        headers: { ...header, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'restore',
          purchases: purchases.map((p) => ({ productId: p.itemId, purchaseToken: p.purchaseToken })),
        }),
      });
      const v = await r.json().catch(() => null);
      if (!r.ok) throw Error('Restore could not be completed.');
      const granted = (v?.results ?? []).find((x: { ok?: boolean }) => x.ok);
      if (granted) setStatus('Your Google Play subscription is active on this account.');
      else if (!quiet) setStatus('Google Play reports no active subscription to restore.');
    } catch (cause) {
      if (!quiet) setStatus(cause instanceof Error ? cause.message : 'Restore could not be completed.');
    }
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const svc = await getService();
      if (!live) return;
      setService(svc);
      setReady(true);
      if (svc) {
        try {
          const items = await svc.getDetails(INVICTA_PLAY_BILLING_PRODUCTS.map((p) => p.playProductId));
          if (live) setDetails(new Map(items.map((item) => [item.itemId, item])));
        } catch {
          /* Google's prices are a display nicety; the catalog fallback renders. */
        }
        await restore(svc, true);
      }
    })();
    return () => {
      live = false;
    };
  }, [restore]);

  async function buy(product: InvictaPlayBillingProduct) {
    if (!service || buying) return;
    setBuying(product.playProductId);
    setStatus('');
    try {
      const request = new PaymentRequest(
        [{ supportedMethods: GOOGLE_PLAY_BILLING_SERVICE, data: { sku: product.playProductId } }],
        { total: { label: product.planSlug, amount: { currency: 'USD', value: '0.00' } } },
      );
      const response = await request.show();
      const purchaseToken = (response.details as { purchaseToken?: string } | undefined)?.purchaseToken;
      if (!purchaseToken) {
        await response.complete('fail');
        throw Error('Google Play did not return a purchase to verify.');
      }
      const r = await fetch(INVICTA_PLAY_BILLING_PATH, {
        method: 'POST',
        headers: { ...header, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify', productId: product.playProductId, purchaseToken }),
      });
      const v = await r.json().catch(() => null);
      if (!r.ok || !v?.ok) {
        await response.complete('fail');
        throw Error(v?.error || 'Your purchase could not be verified yet. Open this tab again to finish activating — you will not be charged twice.');
      }
      await response.complete('success');
      setStatus('Subscription active. Your plan and credits are ready — open the Studio to start a job.');
    } catch (cause) {
      if (cause instanceof Error && cause.name === 'AbortError') {
        setStatus('Purchase cancelled.');
      } else {
        setStatus(cause instanceof Error ? cause.message : 'The purchase could not be completed.');
      }
    } finally {
      setBuying(null);
    }
  }

  if (!ready || !service) return null;

  return (
    <section>
      <h2 className="text-xl font-semibold">Plans — subscribe with Google Play</h2>
      <p className="my-2 text-sm">
        Subscriptions bought here are handled by Google Play and renew monthly until cancelled in the Play Store.
        Your plan, credits and workspace are the same Invicta as on the web.
      </p>
      {status && <p role="status" className="my-2 text-sm">{status}</p>}
      <ul className="space-y-3">
        {INVICTA_PLAY_BILLING_PRODUCTS.map((product) => {
          const item = details.get(product.playProductId);
          const price = item?.price ? `${item.price.currency} ${item.price.value}` : product.displayPrice;
          return (
            <li key={product.playProductId} className="rounded border p-3">
              <p className="font-medium">{item?.title || product.planSlug}</p>
              <p className="text-sm">{price} / month</p>
              <button
                type="button"
                disabled={buying !== null}
                onClick={() => void buy(product)}
                className="mt-2 rounded bg-black px-4 py-2 text-white"
              >
                {buying === product.playProductId ? 'Working…' : 'Subscribe with Google Play'}
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => service && void restore(service, false)} className="my-3 rounded border px-4 py-2">
        Restore a purchase
      </button>
    </section>
  );
}
