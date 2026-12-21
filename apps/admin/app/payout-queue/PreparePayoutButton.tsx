'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default function PreparePayoutButton({ enrollmentId, holderId }: { enrollmentId: string; holderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request(action: 'preview' | 'prepare', version?: string) {
    const response = await fetch('/api/admin/enrollments/payout-queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, enrollment_id: enrollmentId, program_holder_id: holderId, version }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not prepare the schedule.');
    return result;
  }

  async function prepare() {
    setBusy(true);
    setError('');
    try {
      const preview = await request('preview');
      if (!preview.existing) {
        const summary = [
          `Start installment ${usd(preview.increment_1_cents)}`,
          `Completion installment ${usd(preview.increment_2_cents)}`,
          `Total ${usd(preview.total_payout_cents)}`,
          'Save the signed terms as a pending schedule? No funds will move.',
        ];
        if (!window.confirm(summary.join('\n'))) return;
        await request('prepare', preview.version);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Check the schedule and retry.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div>
      <button type="button" disabled={busy} onClick={prepare} className="min-h-11 rounded-lg border px-3 text-sm text-blue-800">
        {busy ? 'Checking terms…' : 'Prepare schedule'}
      </button>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
