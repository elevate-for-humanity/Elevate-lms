'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CirclePause, CirclePlay, Archive } from 'lucide-react';

type AccountStatus = 'active' | 'inactive' | 'suspended';

type StudentStatusControlsProps = {
  userId: string;
  studentName: string;
  /** profiles.status */
  status: string | null | undefined;
  /** profiles.suspended — the column the LMS guards check */
  suspended: boolean | null | undefined;
  /** profiles.is_active — the column the LMS guards check */
  isActive: boolean | null | undefined;
};

function currentState(
  status: string | null | undefined,
  suspended: boolean | null | undefined,
  isActive: boolean | null | undefined,
): AccountStatus {
  if (suspended === true || status === 'suspended') return 'suspended';
  if (isActive === false || status === 'inactive') return 'inactive';
  return 'active';
}

const STATE_LABEL: Record<AccountStatus, string> = {
  active: 'Active',
  inactive: 'Inactive (archived)',
  suspended: 'Suspended',
};

const STATE_BADGE: Record<AccountStatus, string> = {
  active: 'bg-green-100 text-green-800',
  inactive: 'bg-slate-200 text-slate-700',
  suspended: 'bg-red-100 text-red-800',
};

const CONFIRM_COPY: Record<AccountStatus, string> = {
  suspended:
    'Suspending blocks this student from LMS access immediately. Resume restores access.',
  active: 'Resuming restores this student’s LMS access.',
  inactive:
    'Marking inactive archives this account — the student is blocked from LMS access. Archive uses the existing inactive status.',
};

export function StudentStatusControls({
  userId,
  studentName,
  status,
  suspended,
  isActive,
}: StudentStatusControlsProps) {
  const router = useRouter();
  const [pending, setPending] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const state = currentState(status, suspended, isActive);

  async function applyStatus(next: AccountStatus) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/admin/users/update-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, status: next }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Could not update status');
      }
      setNotice(
        next === 'suspended'
          ? `${studentName} is suspended and blocked from LMS access.`
          : next === 'inactive'
            ? `${studentName} is marked inactive (archived).`
            : `${studentName} is active again with LMS access restored.`,
      );
      setPending(null);
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update status');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-black ${STATE_BADGE[state]}`}
        >
          {STATE_LABEL[state]}
        </span>
        {state !== 'suspended' && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              setPending('suspended');
            }}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-red-300 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            <CirclePause className="h-4 w-4" />
            Suspend
          </button>
        )}
        {state === 'suspended' && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              setPending('active');
            }}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-green-300 px-3 py-2 text-sm font-bold text-green-700 hover:bg-green-50 disabled:opacity-50"
          >
            <CirclePlay className="h-4 w-4" />
            Resume
          </button>
        )}
        {state !== 'inactive' && (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              setPending('inactive');
            }}
            disabled={busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Archive className="h-4 w-4" />
            Mark inactive
          </button>
        )}
      </div>

      {pending && (
        <div
          role="alertdialog"
          aria-label={`Confirm ${pending} for ${studentName}`}
          className="max-w-sm rounded-xl border border-amber-300 bg-amber-50 p-4 text-left"
        >
          <p className="text-sm font-bold text-slate-900">
            {pending === 'suspended'
              ? `Suspend ${studentName}?`
              : pending === 'active'
                ? `Resume ${studentName}?`
                : `Mark ${studentName} inactive?`}
          </p>
          <p className="mt-1 text-sm text-slate-600">{CONFIRM_COPY[pending]}</p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void applyStatus(pending)}
              disabled={busy}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Confirm'}
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              disabled={busy}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="max-w-sm text-right text-xs font-semibold text-rose-700">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="max-w-sm text-right text-xs font-semibold text-green-700">
          {notice}
        </p>
      )}
    </div>
  );
}
