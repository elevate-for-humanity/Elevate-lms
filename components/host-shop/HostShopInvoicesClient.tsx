'use client';

import { useEffect, useState, type FormEvent } from 'react';

type LineItem = { description: string; quantity: number; unitAmountCents: number };
type Invoice = {
  id: string;
  invoiceNumber: string | null;
  lineItems: LineItem[];
  totalCents: number;
  status: 'draft' | 'sent' | 'paid' | 'void';
  dueAt: string | null;
  paidAt: string | null;
  paymentProvider: 'quickbooks' | 'paypal' | null;
  paymentReference: string | null;
  notes: string | null;
  createdAt: string;
};

const STATUS_LABELS: Record<Invoice['status'], string> = {
  draft: 'Draft',
  sent: 'Sent to Elevate',
  paid: 'Paid',
  void: 'Void',
};

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type Row = { description: string; quantity: string; amount: string };

export default function HostShopInvoicesClient() {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [rows, setRows] = useState<Row[]>([{ description: '', quantity: '1', amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function load() {
    const response = await fetch('/api/host-shop/invoices', { cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Invoices could not load.');
    setInvoices(result.invoices || []);
  }

  useEffect(() => {
    load().catch((error) => setMessage(error instanceof Error ? error.message : 'Invoices could not load.'));
  }, []);

  const total = rows.reduce((sum, row) => {
    const qty = Number(row.quantity);
    const amt = Number(row.amount);
    return sum + (Number.isFinite(qty) && Number.isFinite(amt) ? qty * amt : 0);
  }, 0);

  function updateRow(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/host-shop/invoices', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          lineItems: rows.map((row) => ({
            description: row.description,
            quantity: Number(row.quantity),
            unitAmount: row.amount,
          })),
          dueAt: String(fields.get('dueAt') || ''),
          notes: String(fields.get('notes') || ''),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Invoice could not be saved.');
      form.reset();
      setRows([{ description: '', quantity: '1', amount: '' }]);
      await load();
      setMessage('Draft invoice saved. Send it to Elevate when it is ready.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invoice could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function act(id: string, action: 'send' | 'void') {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/host-shop/invoices/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Invoice could not be updated.');
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invoice could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 space-y-6">
      <form onSubmit={submit} className="space-y-4 rounded-2xl border bg-white p-5">
        <h2 className="text-xl font-black">Create an invoice</h2>
        <p className="text-sm text-slate-700">
          Invoice Elevate for Humanity for the services your agreement covers. Amounts are yours to
          enter — nothing is pre-filled or charged by the platform. Elevate pays sent invoices
          through QuickBooks or PayPal, and the payment shows here once it is recorded.
        </p>
        <fieldset disabled={busy} className="space-y-3">
          {rows.map((row, index) => (
            <div key={index} className="grid gap-3 sm:grid-cols-[1fr_90px_140px_auto] sm:items-end">
              <label className="grid gap-1 text-sm font-bold">
                Description
                <input
                  required
                  maxLength={500}
                  value={row.description}
                  onChange={(event) => updateRow(index, { description: event.target.value })}
                  placeholder="Service provided under our agreement"
                  className="min-h-11 rounded-xl border p-2 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-bold">
                Qty
                <input
                  required
                  type="number"
                  min={1}
                  step={1}
                  value={row.quantity}
                  onChange={(event) => updateRow(index, { quantity: event.target.value })}
                  className="min-h-11 rounded-xl border p-2 font-normal"
                />
              </label>
              <label className="grid gap-1 text-sm font-bold">
                Amount (USD)
                <input
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={row.amount}
                  onChange={(event) => updateRow(index, { amount: event.target.value })}
                  placeholder="0.00"
                  className="min-h-11 rounded-xl border p-2 font-normal"
                />
              </label>
              <button
                type="button"
                disabled={rows.length <= 1}
                onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                className="min-h-11 rounded-xl border px-3 font-bold disabled:opacity-40"
              >
                Remove
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setRows((current) => [...current, { description: '', quantity: '1', amount: '' }])}
            className="min-h-11 rounded-xl border px-4 font-bold"
          >
            Add line item
          </button>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-bold">
              Due date (optional)
              <input name="dueAt" type="date" className="min-h-11 rounded-xl border p-2 font-normal" />
            </label>
            <label className="grid gap-1 text-sm font-bold">
              Notes (optional)
              <input name="notes" maxLength={2000} className="min-h-11 rounded-xl border p-2 font-normal" />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-black">
              Total: {money(Math.round(total * 100))}
            </p>
            <button className="min-h-11 rounded-xl bg-blue-800 px-5 py-3 font-bold text-white disabled:opacity-50">
              {busy ? 'Saving…' : 'Save draft invoice'}
            </button>
          </div>
        </fieldset>
      </form>

      {message && (
        <p role="status" className="text-sm font-semibold">
          {message}
        </p>
      )}

      <div className="rounded-2xl border bg-white p-5">
        <h2 className="text-xl font-black">Your invoices</h2>
        {invoices.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">No invoices yet. Your invoices will be listed here.</p>
        ) : (
          <ul className="divide-y">
            {invoices.map((invoice) => (
              <li key={invoice.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">{invoice.invoiceNumber || 'Draft invoice'}</p>
                    <p className="text-sm text-slate-600">
                      {new Date(invoice.createdAt).toLocaleDateString('en-US')}
                      {invoice.dueAt ? ` · Due ${invoice.dueAt}` : ''}
                      {invoice.paidAt ? ` · Paid ${new Date(invoice.paidAt).toLocaleDateString('en-US')}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold">{money(invoice.totalCents)}</p>
                    <p className="text-sm font-semibold text-slate-700">{STATUS_LABELS[invoice.status]}</p>
                  </div>
                </div>
                <ul className="mt-2 space-y-1 text-sm text-slate-700">
                  {invoice.lineItems.map((item, index) => (
                    <li key={index} className="flex flex-wrap justify-between gap-2">
                      <span>
                        {item.description}
                        {item.quantity !== 1 ? ` × ${item.quantity}` : ''}
                      </span>
                      <span>{money(item.quantity * item.unitAmountCents)}</span>
                    </li>
                  ))}
                </ul>
                {invoice.notes ? <p className="mt-2 text-sm text-slate-600">{invoice.notes}</p> : null}
                {invoice.status === 'paid' && invoice.paymentProvider ? (
                  <p className="mt-2 text-sm text-slate-600">
                    Paid through {invoice.paymentProvider === 'quickbooks' ? 'QuickBooks' : 'PayPal'}
                    {invoice.paymentReference ? ` · Reference ${invoice.paymentReference}` : ''}
                  </p>
                ) : null}
                {invoice.status === 'draft' || invoice.status === 'sent' ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {invoice.status === 'draft' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void act(invoice.id, 'send')}
                        className="min-h-11 rounded-xl bg-blue-800 px-4 py-2 font-bold text-white disabled:opacity-50"
                      >
                        Send to Elevate
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void act(invoice.id, 'void')}
                      className="min-h-11 rounded-xl border px-4 py-2 font-bold disabled:opacity-50"
                    >
                      Void invoice
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
