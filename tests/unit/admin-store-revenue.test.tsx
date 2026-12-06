import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import AdminStorePage from '@/apps/admin/app/store/page';

vi.mock('@/lib/auth/require-role', () => ({ requireRole: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({ from: queryTable }),
}));

const orders = [
  { status: 'paid_review', total_cents: 1000 },
  { status: 'paid', total_cents: 1425 },
  { status: 'shipped', total_cents: 2750 },
  { status: 'delivered', total_cents: 5500 },
  { status: 'pending', total_cents: 9000 },
  { status: 'failed', total_cents: 9100 },
  { status: 'cancelled', total_cents: 9200 },
  { status: 'refunded', total_cents: 9300 },
].map((order) => ({ ...order, id: order.status }));

function queryTable(table: string) {
  let rows = table === 'store_orders' ? orders : [];
  const builder = {
    select: () => builder,
    order: () => builder,
    limit: () => builder,
    eq(field: string, value: unknown) {
      if (field === 'status') rows = rows.filter((row) => row.status === value);
      return builder;
    },
    in(field: string, values: unknown[]) {
      if (field === 'status') rows = rows.filter((row) => values.includes(row.status));
      return builder;
    },
    then(resolve: (result: { data: typeof rows; count: number; error: null }) => void) {
      resolve({ data: rows, count: rows.length, error: null });
    },
  };
  return builder;
}

it('counts paid, shipped, and delivered orders in admin revenue and excludes unpaid and reversed orders', async () => {
  render(await AdminStorePage());
  const label = screen.getByText('Cart and legacy sales');
  expect(label.parentElement).toHaveTextContent('$106.75');
});
