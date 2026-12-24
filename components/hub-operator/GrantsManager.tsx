'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { OPERATOR_MODULES } from '@/lib/hub-operator/modules';

export function GrantsManager({
  targetUserId,
  initialGrants,
}: {
  targetUserId: string;
  initialGrants: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [grants, setGrants] = useState<Set<string>>(new Set(initialGrants));
  const [error, setError] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState<string | null>(null);

  function toggle(moduleKey: string, granted: boolean) {
    setError(null);
    setSavedKey(null);
    startTransition(async () => {
      try {
        const response = await fetch('/api/admin/hub-operator/grants', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: targetUserId, moduleKey, granted }),
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error || 'The grant could not be saved.');
        }
        setGrants((current) => {
          const next = new Set(current);
          if (granted) next.add(moduleKey);
          else next.delete(moduleKey);
          return next;
        });
        setSavedKey(moduleKey);
        router.refresh();
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'The grant could not be saved.');
      }
    });
  }

  return (
    <div className="space-y-3">
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      ) : null}
      <div className="divide-y divide-slate-100">
        {OPERATOR_MODULES.map((module) => {
          const granted = grants.has(module.key);
          return (
            <div key={module.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="max-w-xl">
                <p className="text-sm font-semibold text-slate-900">{module.label}</p>
                <p className="mt-0.5 text-xs leading-5 text-slate-500">{module.description}</p>
                <p className="mt-0.5 text-xs text-slate-400">{module.key}</p>
              </div>
              <div className="flex items-center gap-2">
                {savedKey === module.key ? <span className="text-xs font-medium text-teal-700">Saved and logged</span> : null}
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => toggle(module.key, !granted)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                    granted ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {granted ? 'Granted — tap to revoke' : 'Not granted — tap to grant'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs leading-5 text-slate-500">
        Every change is written to the grant log with the time and who made it. Modules activate for the operator only
        after the operator NDA is signed. Areas with no module — voucher and student-aid dollar amounts, platform
        revenue and finance, anyone else&apos;s pay, credentials, platform internals, role administration, and
        Elizabeth&apos;s personal mail, calendar and records — cannot be granted here because no grant key exists for
        them.
      </p>
    </div>
  );
}
