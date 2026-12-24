'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { recordMeriMovement, type MovementInput } from './actions';

type ItemOption = { id: string; name: string };

export default function MovementForm({ items }: { items: ItemOption[] }) {
  const router = useRouter();
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [kind, setKind] = useState<MovementInput['kind']>('in');
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    setError('');
    const result = await recordMeriMovement({
      itemId,
      kind,
      quantity: Number(quantity),
      unitCostDollars: unitCost,
      note,
    });
    setBusy(false);
    if (result.ok === false) {
      setError(result.error);
      return;
    }
    setMessage('Movement recorded. Stock and profit figures now include it.');
    setQuantity('1');
    setUnitCost('');
    setNote('');
    router.refresh();
  }

  const field = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 mt-1';
  const label = 'block text-sm font-medium text-slate-700';

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className={label} htmlFor="meri-item">Product</label>
        <select id="meri-item" className={field} value={itemId} onChange={(event) => setItemId(event.target.value)} required>
          {items.map((item) => (
            <option key={item.id} value={item.id}>{item.name}</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className={label} htmlFor="meri-kind">Movement</label>
          <select id="meri-kind" className={field} value={kind} onChange={(event) => setKind(event.target.value as MovementInput['kind'])}>
            <option value="in">Stock in</option>
            <option value="out">Stock out (sale or use)</option>
            <option value="adjust">Set count to quantity</option>
          </select>
        </div>
        <div>
          <label className={label} htmlFor="meri-qty">Quantity</label>
          <input id="meri-qty" className={field} type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required />
        </div>
      </div>
      <div>
        <label className={label} htmlFor="meri-cost">Unit cost in dollars (stock in only)</label>
        <input id="meri-cost" className={field} type="number" min="0" step="0.01" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} placeholder="Optional" />
      </div>
      <div>
        <label className={label} htmlFor="meri-note">Note</label>
        <input id="meri-note" className={field} type="text" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional — order, batch, or reason" />
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {message ? <p role="status" className="text-sm text-slate-700">{message}</p> : null}
      <button type="submit" disabled={busy || !items.length} className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
        {busy ? 'Recording…' : 'Record movement'}
      </button>
    </form>
  );
}
