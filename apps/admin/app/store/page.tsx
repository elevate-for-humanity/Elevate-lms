import { dedicatedPurchasePath } from '@/lib/store/assisted-purchase';
import { catalogUnitPriceCents, hasCartStock, isOneTimeCartProduct } from '@/lib/store/cart-product';
import { STORE_INVOICE_TYPES } from '@/lib/store/customer-billing';
import { Metadata } from 'next';
import { requireRole } from '@/lib/auth/require-role';
import { requireAdminClient } from '@/lib/supabase/admin';
import Link from 'next/link';
import {
  ShoppingBag,
  DollarSign,
  Package,
  Download,
  Key,
  Tag,
  ArrowRight,
  ExternalLink,
} from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Store Management | Elevate For Humanity',
  description: 'Manage store products, licenses, and purchases.',
};

export default async function AdminStorePage() {
  await requireRole(['admin']);
  const supabase = await requireAdminClient();

  const [
    { data: storeProducts, count: productCount, error: productError },
    { count: activeProductCount, error: activeProductError },
    { data: cartOrders, count: cartOrderCount, error: cartOrderError },
    { data: paidCartOrders, count: paidCartOrderCount, error: paidCartError },
    { data: purchases, count: purchaseCount, error: purchaseError },
    { data: licensePurchases, count: licenseCount, error: licenseError },
    { data: recentPurchases, error: recentPurchaseError },
    { data: recentLicenses, error: recentLicenseError },
    { data: invoices, count: invoiceCount, error: invoiceError },
    { count: failedInvoices, error: failedInvoiceError },
    { data: paidStoreInvoices, error: paidStoreInvoiceError },
  ] = await Promise.all([
    supabase
      .from('products')
      .select('id, name, slug, price, price_cents, currency, is_active, type, billing_type, recurring_interval, catalog_group, requires_approval, track_inventory, inventory_quantity', { count: 'exact' })
      .order('name')
      .order('id'),
    supabase.from('products').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('store_orders').select('id, total_cents, status, created_at, items, notes', { count: 'exact' })
      .order('created_at', { ascending: false }).limit(10),
    supabase.from('store_orders').select('total_cents', { count: 'exact' })
      .in('status', ['paid', 'paid_review', 'shipped', 'delivered']).limit(500),
    supabase
      .from('purchases')
      .select('id, amount_cents, status, created_at', { count: 'exact' })
      .limit(500),
    supabase
      .from('license_purchases')
      .select('id, amount_cents, status, created_at', { count: 'exact' })
      .limit(500),
    supabase
      .from('purchases')
      .select('id, amount_cents, status, created_at, email')
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('license_purchases')
      .select('id, amount_cents, status, created_at, contact_name, contact_email')
      .order('created_at', { ascending: false })
      .limit(10),
    supabase.from('billing_invoices')
      .select('id, invoice_number, total_cents, currency, status, fulfillment_type', { count: 'exact' })
      .eq('provider', 'quickbooks').in('fulfillment_type', STORE_INVOICE_TYPES)
      .order('created_at', { ascending: false }).order('id').limit(10),
    supabase.from('billing_invoices').select('id', { count: 'exact', head: true })
      .eq('provider', 'quickbooks').in('fulfillment_type', STORE_INVOICE_TYPES).eq('status', 'failed'),
    // Dec 7, 2026: paid QuickBooks store invoices are real store revenue —
    // the totals below used to sum only the legacy purchases/license tables
    // (empty) and the store_orders table, so the page reported $0 while the
    // billing ledger held the actual paid invoices. Scoped to the same
    // STORE_INVOICE_TYPES as the invoice list on this page.
    supabase.from('billing_invoices')
      .select('total_cents')
      .eq('provider', 'quickbooks').in('fulfillment_type', STORE_INVOICE_TYPES)
      .eq('status', 'paid').limit(1000),
  ]);

  const catalogTruncated = productCount != null && productCount > (storeProducts?.length ?? 0);
  const revenueIncomplete =
    Boolean(purchaseError || licenseError || paidCartError || paidStoreInvoiceError) ||
    (purchaseCount ?? 0) > (purchases?.length ?? 0) ||
    (licenseCount ?? 0) > (licensePurchases?.length ?? 0) ||
    (paidCartOrderCount ?? 0) > (paidCartOrders?.length ?? 0);
  const inventoryUnavailable = Boolean(
    productError || activeProductError || cartOrderError || catalogTruncated ||
    revenueIncomplete || recentPurchaseError || recentLicenseError,
  );
  const legacyRevenueCents = [...(purchases ?? []), ...(licensePurchases ?? [])]
    .filter((order) => ['completed', 'succeeded'].includes(order.status))
    .reduce((sum, order) => sum + Number(order.amount_cents ?? 0), 0);
  const paidStoreInvoiceCents = (paidStoreInvoices ?? [])
    .reduce((sum, invoice) => sum + Number(invoice.total_cents ?? 0), 0);
  const totalRevenue = (legacyRevenueCents + paidStoreInvoiceCents +
    (paidCartOrders ?? []).reduce((sum, order) => sum + Number(order.total_cents ?? 0), 0)) / 100;

  const purchaseStatusBadge: Record<string, string> = {
    paid: 'bg-green-100 text-green-700',
    completed: 'bg-green-100 text-green-700',
    succeeded: 'bg-green-100 text-green-700',
    pending: 'bg-yellow-100 text-yellow-700',
    failed: 'bg-red-100 text-red-700',
    refunded: 'bg-slate-100 text-slate-700',
  };

  const productTypeBadge: Record<string, string> = {
    course: 'bg-brand-blue-100 text-brand-blue-700',
    license: 'bg-purple-100 text-purple-700',
    addon: 'bg-brand-orange-100 text-brand-orange-700',
    digital: 'bg-green-100 text-green-700',
  };

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-7xl mx-auto px-4 py-8">
        <div className="mb-8">
          <Breadcrumbs items={[{ label: 'Admin', href: '/' }, { label: 'Store' }]} />
          <div className="flex justify-between items-center mt-4">
            <div>
              <h1 className="text-3xl font-bold text-slate-900">Store Management</h1>
              <p className="text-slate-700 mt-1">Products, licenses, and purchase history</p>
            </div>
            <div className="flex gap-3">
              <Link
                href="https://store.elevateforhumanity.org/store"
                target="_blank"
                className="flex items-center gap-2 border border-slate-300 text-slate-900 px-4 py-2 rounded-lg hover:bg-slate-50 text-sm"
              >
                <ExternalLink size={14} /> View Store
              </Link>
              <Link
                href="/licenses"
                className="bg-brand-blue-600 text-white px-4 py-2 rounded-lg hover:bg-brand-blue-700 text-sm font-medium"
              >
                Manage Licenses
              </Link>
            </div>
          </div>
        </div>

        {inventoryUnavailable ? (
          <p
            role="alert"
            className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800"
          >
            Some store records could not be loaded. Counts and revenue are incomplete; refresh after
            resolving the data connection.
          </p>
        ) : null}
        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <div className="bg-white rounded-xl shadow-sm border p-5">
            <div className="w-10 h-10 bg-brand-blue-50 rounded-lg flex items-center justify-center mb-3">
              <Package className="w-5 h-5 text-brand-blue-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">
              {productError ? 'Unavailable' : (productCount ?? 0)}
            </p>
            <p className="text-sm text-slate-700 mt-1">Total Products</p>
            <p className="text-xs text-slate-700 mt-0.5">{activeProductError ? 'Active count unavailable' : `${activeProductCount ?? 0} active`}</p>
          </div>
          <div className="bg-white rounded-xl shadow-sm border p-5">
            <div className="w-10 h-10 bg-green-50 rounded-lg flex items-center justify-center mb-3">
              <DollarSign className="w-5 h-5 text-green-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">
              {revenueIncomplete ? 'Unavailable' : `$${totalRevenue.toLocaleString()}`}
            </p>
            <p className="text-sm text-slate-700 mt-1">Cart and legacy sales</p>
            <p className="text-xs text-slate-700 mt-0.5">Completed orders</p>
          </div>
          <div className="bg-white rounded-xl shadow-sm border p-5">
            <div className="w-10 h-10 bg-brand-orange-50 rounded-lg flex items-center justify-center mb-3">
              <ShoppingBag className="w-5 h-5 text-brand-orange-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">
              {cartOrderError ? 'Unavailable' : (cartOrderCount ?? 0)}
            </p>
            <p className="text-sm text-slate-700 mt-1">Cart Orders</p>
          </div>
          <div className="bg-white rounded-xl shadow-sm border p-5">
            <div className="w-10 h-10 bg-purple-50 rounded-lg flex items-center justify-center mb-3">
              <Key className="w-5 h-5 text-purple-600" />
            </div>
            <p className="text-2xl font-bold text-slate-900">
              {licenseError ? 'Unavailable' : (licenseCount ?? 0)}
            </p>
            <p className="text-sm text-slate-700 mt-1">License Sales</p>
          </div>
        </div>

        <Link
          href="/store/meri-inventory"
          className="mb-6 flex items-center justify-between gap-4 rounded-xl border bg-white p-5 shadow-sm hover:bg-slate-50"
        >
          <div>
            <h2 className="text-base font-semibold text-slate-900">Meri-Gold-Round Inventory</h2>
            <p className="text-sm text-slate-700 mt-1">
              Stock counts, movements, and profit &amp; loss for Meri-Go-Round products
            </p>
          </div>
          <span className="flex items-center gap-1 text-sm font-medium text-brand-blue-600">
            Open inventory <ArrowRight size={14} />
          </span>
        </Link>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
          {/* Products */}
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="p-5 border-b flex justify-between items-center">
              <h2 className="text-base font-semibold text-slate-900">Products</h2>
              <Link
                href="https://store.elevateforhumanity.org/store"
                className="text-sm text-brand-blue-600 hover:text-brand-blue-800 flex items-center gap-1"
              >
                View store <ArrowRight size={14} />
              </Link>
            </div>
            <div className="divide-y">
              {storeProducts && storeProducts.length > 0 ? (
                storeProducts.map((prod) => {
                  const cents = catalogUnitPriceCents(prod);
                  const purchasePath = dedicatedPurchasePath(prod);
                  return (
                  <div key={prod.id} className="px-5 py-3 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 bg-slate-100 rounded-lg flex items-center justify-center">
                        <Tag className="w-4 h-4 text-slate-700" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-slate-900">{prod.name}</p>
                        <p className="text-xs text-slate-700">
                          {cents == null ? 'Price not configured' : cents === 0 ? 'Free' :
                            new Intl.NumberFormat('en-US', { style: 'currency', currency: prod.currency || 'USD' }).format(cents / 100)}
                          {cents != null && cents > 0 && prod.recurring_interval ? ` / ${prod.recurring_interval}` : ''}
                          {' · '}{prod.slug}
                        </p>
                        {prod.is_active && purchasePath && <Link className="text-xs text-brand-blue-700 underline" href={`https://store.elevateforhumanity.org${purchasePath}`}>View purchase options</Link>}
                        {cents != null && cents > 0 && isOneTimeCartProduct(prod) && hasCartStock(prod, 1) && (
                            <Link className="text-xs text-brand-blue-700 underline" href={`https://store.elevateforhumanity.org/store/cart?add=${encodeURIComponent(prod.slug)}`}>
                              Open cart
                            </Link>
                          )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full capitalize ${productTypeBadge[prod.type] || 'bg-slate-100 text-slate-700'}`}
                      >
                        {prod.type || 'product'}
                      </span>
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full ${prod.is_active ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-700'}`}
                      >
                        {prod.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                  );
                })
              ) : (
                <div className="p-8 text-center text-slate-700 text-sm">{productError ? 'Catalog unavailable' : 'No products yet'}</div>
              )}
            </div>
          </div>

          {/* Recent Purchases */}
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="p-5 border-b flex justify-between items-center">
              <h2 className="text-base font-semibold text-slate-900">Recent Cart Orders</h2>
              <Link
                href="/licenses"
                className="text-sm text-brand-blue-600 hover:text-brand-blue-800 flex items-center gap-1"
              >
                Licenses <ArrowRight size={14} />
              </Link>
            </div>
            <div className="divide-y">
              {(cartOrders ?? []).map((order) => (
                <div key={order.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
                  <div>
                    <p className="font-medium text-slate-900">
                      {(Array.isArray(order.items) ? order.items.map((item) => item?.name).filter(Boolean).join(', ') : '') || 'Cart order'}
                    </p>
                    <p className="text-xs text-slate-600">{order.id}</p>
                  </div>
                  <div className="text-right">
                    <p>${(Number(order.total_cents) / 100).toFixed(2)}</p>
                    <span className="capitalize">{order.status === 'paid_review' ? 'Payment received · fulfillment review' : order.status}</span>
                    {order.status === 'paid_review' && <p className="text-xs text-amber-800">{order.notes}</p>}
                  </div>
                </div>
              ))}
              {!cartOrders?.length && (
                <p className="px-5 py-3 text-sm text-slate-700">{cartOrderError ? 'Cart orders unavailable' : 'No cart orders recorded'}</p>
              )}
              {recentPurchases && recentPurchases.length > 0 && (
                <h3 className="bg-slate-50 px-5 py-3 text-sm font-semibold">Legacy purchase records</h3>
              )}
              {recentPurchases && recentPurchases.length > 0 ? (
                recentPurchases.map((p: any) => (
                  <div key={p.id} className="px-5 py-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium text-slate-900">{'Customer'}</p>
                      <p className="text-xs text-slate-700">
                        {p.email || '—'} ·{' '}
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-slate-900">
                        $
                        {(Number(p.amount_cents || 0) / 100).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                        })}
                      </p>
                      <span
                        className={`text-xs px-2 py-0.5 rounded-full capitalize ${purchaseStatusBadge[p.status] || 'bg-slate-100 text-slate-700'}`}
                      >
                        {p.status || 'Unrecorded'}
                      </span>
                    </div>
                  </div>
                ))
              ) : (
                null
              )}
            </div>
          </div>
        </div>

        <section className="mb-6 rounded-xl border bg-white p-5" aria-labelledby="store-invoices">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="store-invoices" className="font-semibold">Store invoices</h2>
            <Link className="text-sm underline" href="/billing/invoices">Open billing ledger</Link>
          </div>
          {invoiceError || failedInvoiceError ? (
            <p role="alert">Store invoice totals are unavailable.</p>
          ) : (
            <p className="my-2 text-sm">{invoiceCount} total · {failedInvoices} failed</p>
          )}
          <ul className="divide-y">
            {(invoices ?? []).map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>{invoice.invoice_number || invoice.id.slice(0, 8)} · {invoice.fulfillment_type.replaceAll('_', ' ')}</span>
                <span>{new Intl.NumberFormat('en-US', { style: 'currency', currency: invoice.currency || 'USD' }).format(invoice.total_cents / 100)} · {invoice.status}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Recent License Purchases */}
        {recentLicenses && recentLicenses.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="p-5 border-b flex justify-between items-center">
              <h2 className="text-base font-semibold text-slate-900">Recent License Sales</h2>
              <Link
                href="/licenses"
                className="text-sm text-brand-blue-600 hover:text-brand-blue-800"
              >
                Manage licenses
              </Link>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b">
                  <tr>
                    <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                      Customer
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                      Amount
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                      Status
                    </th>
                    <th className="text-left px-4 py-3 text-xs font-medium text-slate-700 uppercase">
                      Date
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {recentLicenses.map((l: any) => (
                    <tr key={l.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{l.contact_name || 'Customer'}</p>
                        <p className="text-xs text-slate-700">{l.contact_email || '—'}</p>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        $
                        {(Number(l.amount_cents || 0) / 100).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                        })}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs px-2 py-1 rounded-full capitalize ${purchaseStatusBadge[l.status] || 'bg-slate-100 text-slate-700'}`}
                        >
                          {l.status || 'pending'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-700 text-xs">
                        {l.created_at ? new Date(l.created_at).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
