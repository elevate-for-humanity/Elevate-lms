'use client';

import { useState } from 'react';
import { createEmployerInvoice } from './actions';

type Row = { description: string; quantity: string; amount: string };

function rowTotal(row: Row): number {
  const qty = Number(row.quantity);
  const amt = Number(row.amount);
  if (!Number.isFinite(qty) || !Number.isFinite(amt)) return 0;
  return qty * amt;
}

export default function PartnerInvoiceForm() {
  const [rows, setRows] = useState<Row[]>([{ description: '', quantity: '1', amount: '' }]);

  const total = rows.reduce((sum, row) => sum + rowTotal(row), 0);

  function update(index: number, patch: Partial<Row>) {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <form action={createEmployerInvoice} className="space-y-4">
      <div className="space-y-3">
        {rows.map((row, index) => (
          <div key={index} className="grid gap-3 sm:grid-cols-[1fr_90px_140px_auto] sm:items-end">
            <label className="grid gap-1 text-sm font-semibold text-slate-800">
              Description
              <input
                name="item_description"
                required
                maxLength={500}
                value={row.description}
                onChange={(event) => update(index, { description: event.target.value })}
                placeholder="Service provided under our agreement"
                className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold text-slate-800">
              Qty
              <input
                name="item_quantity"
                required
                type="number"
                min={1}
                step={1}
                value={row.quantity}
                onChange={(event) => update(index, { quantity: event.target.value })}
                className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-normal"
              />
            </label>
            <label className="grid gap-1 text-sm font-semibold text-slate-800">
              Amount (USD)
              <input
                name="item_amount"
                required
                type="number"
                min="0.01"
                step="0.01"
                value={row.amount}
                onChange={(event) => update(index, { amount: event.target.value })}
                placeholder="0.00"
                className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-normal"
              />
            </label>
            <button
              type="button"
              disabled={rows.length <= 1}
              onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
              className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold text-slate-700 disabled:opacity-40"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setRows((current) => [...current, { description: '', quantity: '1', amount: '' }])}
        className="min-h-11 rounded-lg border border-slate-300 px-4 font-semibold text-slate-800"
      >
        Add line item
      </button>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold text-slate-800">
          Due date (optional)
          <input name="due_at" type="date" className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <label className="grid gap-1 text-sm font-semibold text-slate-800">
          Notes (optional)
          <input name="notes" maxLength={2000} className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-base font-bold text-slate-900">
          Total: ${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </p>
        <button
          type="submit"
          className="min-h-11 rounded-lg bg-brand-blue-600 px-5 py-3 font-semibold text-white hover:bg-brand-blue-700"
        >
          Save draft invoice
        </button>
      </div>
      <p className="text-sm text-slate-600">
        Drafts stay private to your account. Send the invoice when it is ready — Elevate reviews sent
        invoices and pays through QuickBooks or PayPal.
      </p>
    </form>
  );
}
