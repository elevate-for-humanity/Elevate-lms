'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/**
 * Button wired to POST /api/admin/shell-actions. `prompts` collects named
 * fields via window.prompt (cancel aborts); `confirmText` gates destructive
 * or state-changing actions. Errors surface inline via title + alert text.
 */
export default function ShellActionButton({
  action,
  payload = {},
  prompts = [],
  confirmText,
  className,
  children,
  ariaLabel,
}: {
  action: string;
  payload?: Record<string, unknown>;
  prompts?: Array<{ key: string; label: string; required?: boolean; initial?: string }>;
  confirmText?: string;
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (confirmText && !window.confirm(confirmText)) return;
    const body: Record<string, unknown> = { action, ...payload };
    for (const p of prompts) {
      const value = window.prompt(p.label, p.initial ?? '');
      if (value === null) return;
      if (p.required && !value.trim()) {
        setError(`${p.label} is required`);
        return;
      }
      body[p.key] = value.trim();
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/shell-actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? 'Action failed');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => void run()} disabled={busy} className={className} aria-label={ariaLabel}>
        {busy ? 'Working…' : children}
      </button>
      {error && <span role="alert" className="ml-2 text-xs text-red-600">{error}</span>}
    </>
  );
}
