'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function CloneTenantButton({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clone = async () => {
    if (!confirm('Clone this tenant? A new tenant record is created with the same configuration; no students, enrollments, or site content are copied.')) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/tenants/${tenantId}/clone`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.tenant?.id) throw new Error(body?.error ?? 'Clone failed');
      router.push(`/tenants/${body.tenant.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={clone}
        disabled={busy}
        className="text-sm bg-slate-900 text-white px-4 py-2 rounded-lg hover:bg-slate-700 transition-colors disabled:opacity-50"
      >
        {busy ? 'Cloning…' : 'Clone Tenant'}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
