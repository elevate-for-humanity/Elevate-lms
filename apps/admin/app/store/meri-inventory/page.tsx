import type { Metadata } from 'next';
import Link from 'next/link';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { MERI_TRACKED_PRODUCTS } from '@/lib/tenant/meri-gold-round-catalog';
import MovementForm from './MovementForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Meri-Gold-Round Inventory | Elevate For Humanity',
  description: 'Stock counts, movements, and profit and loss for the Meri-Gold-Round line.',
};

const money = (cents: number | null | undefined) =>
  cents == null
    ? 'Not set'
    : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

type PnlRow = {
  item_id: string;
  sku: string;
  upc: string | null;
  name: string;
  sale_price_cents: number | null;
  unit_cost_cents: number | null;
  stock_on_hand: number | null;
  units_in: number;
  units_out: number;
  revenue_cents: number;
  cogs_cents: number;
  gross_profit_cents: number;
  inventory_spend_cents: number;
};

type MovementRow = {
  id: string;
  item_id: string;
  kind: string;
  quantity: number;
  unit_cost_cents: number | null;
  note: string | null;
  created_at: string;
};

export default async function MeriInventoryPage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();

  const [pnlResult, movementsResult] = await Promise.all([
    supabase.from('meri_inventory_pnl').select('*').order('name'),
    supabase
      .from('meri_inventory_movements')
      .select('id, item_id, kind, quantity, unit_cost_cents, note, created_at')
      .order('created_at', { ascending: false })
      .limit(25),
  ]);

  const live = !pnlResult.error;
  const pnl = (live ? (pnlResult.data ?? []) : []) as PnlRow[];
  const movements = (live && !movementsResult.error ? (movementsResult.data ?? []) : []) as MovementRow[];
  const nameById = new Map<string, string>(pnl.map((row) => [row.item_id, row.name] as [string, string]));

  const totals = pnl.reduce(
    (acc, row) => ({
      revenue: acc.revenue + (row.revenue_cents || 0),
      cogs: acc.cogs + (row.cogs_cents || 0),
      gross: acc.gross + (row.gross_profit_cents || 0),
      spend: acc.spend + (row.inventory_spend_cents || 0),
    }),
    { revenue: 0, cogs: 0, gross: 0, spend: 0 },
  );

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Store', href: '/store' }, { label: 'Meri-Gold-Round Inventory' }]} />
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Meri-Gold-Round Inventory</h1>
          <p className="mt-1 text-sm text-slate-700">
            Stock in and out, and profit and loss for the Curvature Body Sculpting line sold at{' '}
            <Link className="underline" href="https://www.elevateforhumanity.org/sites/meri-gold-round">
              elevateforhumanity.org/sites/meri-gold-round
            </Link>
            .
          </p>
        </div>
        <Link href="/store" className="text-sm font-medium text-slate-700 underline">
          Back to Store Management
        </Link>
      </div>

      {!live ? (
        <div className="mb-8 rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">The tracker tables are not live yet</h2>
          <p className="mt-2 text-sm leading-6 text-slate-700">
            Migration <code>20261221010000_meri_gold_round_inventory.sql</code> ships with this page and
            creates the inventory tables through the normal migration step. Until it is applied, this
            page shows the tracked product list with no counts. No stock figures are estimated.
          </p>
          <ul className="mt-4 divide-y">
            {MERI_TRACKED_PRODUCTS.map((product) => (
              <li key={product.href} className="flex items-center justify-between py-2 text-sm">
                <span className="font-medium text-slate-900">{product.name}</span>
                <span className="text-slate-700">
                  {product.upc ? `UPC ${product.upc} · ` : ''}
                  {product.salePriceCents == null ? 'Price not set' : money(product.salePriceCents)} · Not counted yet
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              ['Revenue', money(totals.revenue), 'From stock-out movements at sale price'],
              ['Cost of goods', money(totals.cogs), 'Stock out at recorded unit cost'],
              ['Gross profit', money(totals.gross), 'Revenue minus cost of goods'],
              ['Inventory spend', money(totals.spend), 'Stock in at recorded unit cost'],
            ].map(([label, value, sub]) => (
              <div key={label} className="rounded-xl border bg-white p-5 shadow-sm">
                <p className="text-2xl font-bold text-slate-900">{value}</p>
                <p className="mt-1 text-sm text-slate-700">{label}</p>
                <p className="mt-0.5 text-xs text-slate-700">{sub}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-xl border bg-white shadow-sm lg:col-span-2">
              <div className="border-b p-5">
                <h2 className="text-base font-semibold text-slate-900">Products</h2>
                <p className="mt-1 text-xs text-slate-700">
                  Mirror the on-hand count into MERI_STOCK in lib/tenant/meri-gold-round-catalog.ts to
                  show it on the storefront; a count of 0 shows the product as Sold out.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-5 py-3 font-semibold">Product</th>
                      <th className="px-5 py-3 font-semibold">Sale price</th>
                      <th className="px-5 py-3 font-semibold">Unit cost</th>
                      <th className="px-5 py-3 font-semibold">On hand</th>
                      <th className="px-5 py-3 font-semibold">In / Out</th>
                      <th className="px-5 py-3 font-semibold">Gross</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pnl.map((row) => (
                      <tr key={row.item_id}>
                        <td className="px-5 py-3">
                          <p className="font-medium text-slate-900">{row.name}</p>
                          <p className="text-xs text-slate-700">{row.upc ? `UPC ${row.upc}` : 'No UPC assigned'}</p>
                        </td>
                        <td className="px-5 py-3">{money(row.sale_price_cents)}</td>
                        <td className="px-5 py-3">{money(row.unit_cost_cents)}</td>
                        <td className="px-5 py-3">{row.stock_on_hand == null ? 'Not counted yet' : row.stock_on_hand}</td>
                        <td className="px-5 py-3">{row.units_in} / {row.units_out}</td>
                        <td className="px-5 py-3">{money(row.gross_profit_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-base font-semibold text-slate-900">Record a movement</h2>
              <MovementForm items={pnl.map((row) => ({ id: row.item_id, name: row.name }))} />
            </section>
          </div>

          <section className="mt-6 rounded-xl border bg-white shadow-sm">
            <div className="border-b p-5">
              <h2 className="text-base font-semibold text-slate-900">Recent movements</h2>
            </div>
            {movements.length ? (
              <ul className="divide-y">
                {movements.map((movement) => (
                  <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                    <span className="font-medium text-slate-900">
                      {nameById.get(movement.item_id) ?? 'Product'} —{' '}
                      {movement.kind === 'in' ? 'Stock in' : movement.kind === 'out' ? 'Stock out' : 'Count set'} × {movement.quantity}
                    </span>
                    <span className="text-slate-700">
                      {movement.unit_cost_cents != null ? `${money(movement.unit_cost_cents)} each · ` : ''}
                      {new Date(movement.created_at).toLocaleString('en-US', { timeZone: 'America/New_York' })}
                      {movement.note ? ` · ${movement.note}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-5 text-sm text-slate-700">No movements recorded yet.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
