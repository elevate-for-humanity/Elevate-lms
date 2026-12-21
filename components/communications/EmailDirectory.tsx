'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';

export type EmailDirectoryRow = {
  id: string;
  address: string;
  displayName: string;
  mailboxKind: string;
  active: boolean;
  members: string[];
  memberDetails?: Array<{ userId: string; label: string; accessLevel: string }>;
};

export function EmailDirectory({
  rows,
  openHrefBase = '/mail',
  manageable = false,
}: {
  rows: EmailDirectoryRow[];
  openHrefBase?: string;
  manageable?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [newAddress, setNewAddress] = useState('');
  const [newName, setNewName] = useState('');

  async function manage(payload: Record<string, unknown>, success: string) {
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch('/api/admin/mailboxes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Mailbox change failed.');
      setNotice(success);
      window.location.reload();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Mailbox change failed.');
    } finally {
      setBusy(false);
    }
  }

  function rowControls(row: EmailDirectoryRow) {
    if (!manageable) return null;
    return (
      <span className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const displayName = window.prompt('Mailbox display name', row.displayName);
            if (displayName) void manage({ action: 'rename', mailboxId: row.id, displayName }, 'Mailbox renamed.');
          }}
          className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-black text-slate-700 disabled:opacity-50"
        >
          Rename
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void manage(
              { action: 'set_active', mailboxId: row.id, active: !row.active },
              row.active ? 'Mailbox deactivated.' : 'Mailbox activated.',
            )
          }
          className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-black text-slate-700 disabled:opacity-50"
        >
          {row.active ? 'Deactivate' : 'Activate'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const email = window.prompt('Add member by account email');
            if (email)
              void manage(
                { action: 'add_member', mailboxId: row.id, email, accessLevel: 'member' },
                'Member added.',
              );
          }}
          className="min-h-9 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-black text-slate-700 disabled:opacity-50"
        >
          Add member
        </button>
        {(row.memberDetails ?? []).map((member) => (
          <button
            key={member.userId}
            type="button"
            disabled={busy}
            onClick={() =>
              void manage(
                { action: 'remove_member', mailboxId: row.id, userId: member.userId },
                'Member removed.',
              )
            }
            className="min-h-9 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-black text-rose-700 disabled:opacity-50"
          >
            Remove {member.label}
          </button>
        ))}
      </span>
    );
  }
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (!showInactive && !row.active) return false;
      if (!needle) return true;
      return [row.address, row.displayName, row.mailboxKind, ...row.members]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [query, rows, showInactive]);

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-slate-200 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-black text-slate-950">Email directory</h2>
          <p className="mt-1 text-sm font-medium text-slate-600">
            Every personal, organization, and shared mailbox is visible here.
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          <label className="relative min-w-0 sm:min-w-[14rem] sm:flex-1">
            <span className="sr-only">Search mailboxes</span>
            <Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search mailboxes"
              className="min-h-11 w-full rounded-xl border border-slate-300 pl-9 pr-3 text-sm"
            />
          </label>
          <button
            type="button"
            onClick={() => setShowInactive((value) => !value)}
            className="min-h-11 shrink-0 self-start whitespace-nowrap rounded-xl border border-slate-300 px-3 text-sm font-black text-slate-700 sm:self-auto"
          >
            {showInactive ? 'Hide inactive' : 'Show inactive'}
          </button>
        </div>
      </div>
      {manageable ? (
        <form
          className="flex flex-col gap-2 border-b border-slate-200 p-5 sm:flex-row sm:flex-wrap sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            void manage(
              { action: 'create', address: newAddress, displayName: newName },
              'Shared mailbox created.',
            );
          }}
        >
          <label className="text-sm font-bold text-slate-700">
            New shared mailbox address
            <input
              value={newAddress}
              onChange={(event) => setNewAddress(event.target.value)}
              placeholder="admissions@elevateforhumanity.org"
              className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm sm:w-80"
            />
          </label>
          <label className="text-sm font-bold text-slate-700">
            Display name
            <input
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder="Admissions"
              className="mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm sm:w-56"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="min-h-11 rounded-xl bg-blue-700 px-4 text-sm font-black text-white disabled:opacity-50"
          >
            Create mailbox
          </button>
          {notice ? (
            <p role="status" className="w-full text-sm font-semibold text-slate-700">{notice}</p>
          ) : null}
        </form>
      ) : notice ? (
        <p role="status" className="border-b border-slate-200 p-5 text-sm font-semibold text-slate-700">{notice}</p>
      ) : null}
      <ul className="divide-y divide-slate-100 md:hidden" aria-label="Mailboxes">
        {filtered.map((row) => (
          <li key={row.id} className="min-w-0 space-y-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {row.active ? (
                  <Link
                    href={`${openHrefBase}?mailboxId=${encodeURIComponent(row.id)}`}
                    className="block min-h-11 rounded-lg font-black text-blue-800 outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {row.displayName}
                    <span className="mt-1 block text-sm font-normal text-slate-600">
                      {row.address}
                    </span>
                  </Link>
                ) : (
                  <>
                    <p className="font-black text-slate-950">{row.displayName}</p>
                    <p className="mt-1 text-sm text-slate-600">{row.address}</p>
                  </>
                )}
              </div>
              <span
                className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-black ${row.active ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-700'}`}
              >
                {row.active ? 'Active' : 'Inactive'}
              </span>
            </div>
            <dl className="space-y-2 text-sm text-slate-700">
              <div>
                <dt className="font-bold text-slate-500">Type</dt>
                <dd className="capitalize">{row.mailboxKind.replaceAll('_', ' ')}</dd>
              </div>
              <div>
                <dt className="font-bold text-slate-500">Members</dt>
                <dd className="[overflow-wrap:anywhere]">
                  {row.members.length ? row.members.join(', ') : 'No active member'}
                </dd>
              </div>
            </dl>
            {rowControls(row)}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block" data-horizontal-table>
        <table className="w-full min-w-[52rem] divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-black uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-5 py-3">Mailbox</th>
              <th className="px-5 py-3">Type</th>
              <th className="px-5 py-3">Members</th>
              <th className="px-5 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((row) => (
              <tr key={row.id}>
                <td className="min-w-[16rem] max-w-sm px-5 py-4 [overflow-wrap:anywhere]">
                  {row.active ? (
                    <Link
                      href={`${openHrefBase}?mailboxId=${encodeURIComponent(row.id)}`}
                      className="block rounded-lg outline-none ring-blue-500 focus-visible:ring-2"
                    >
                      <span className="block font-black text-blue-800 hover:underline">
                        {row.displayName}
                      </span>
                      <span className="mt-0.5 block text-xs text-slate-600">{row.address}</span>
                    </Link>
                  ) : (
                    <>
                      <p className="font-black text-slate-950">{row.displayName}</p>
                      <p className="mt-0.5 text-xs text-slate-600">{row.address}</p>
                    </>
                  )}
                </td>
                <td className="whitespace-nowrap px-5 py-4 font-semibold capitalize text-slate-700">
                  {row.mailboxKind.replaceAll('_', ' ')}
                </td>
                <td className="min-w-[14rem] max-w-sm px-5 py-4 text-slate-700 [overflow-wrap:anywhere]">
                  {row.members.length ? row.members.join(', ') : 'No active member'}
                </td>
                <td className="px-5 py-4">
                  <span
                    className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-black ${row.active ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-200 text-slate-700'}`}
                  >
                    {row.active ? 'Active' : 'Inactive'}
                  </span>
                  {rowControls(row)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!filtered.length ? (
        <p className="p-8 text-center text-sm font-semibold text-slate-500">
          No mailboxes match this view.
        </p>
      ) : null}
    </section>
  );
}
