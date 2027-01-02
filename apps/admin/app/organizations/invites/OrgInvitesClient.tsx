'use client';

import { useCallback, useEffect, useState } from 'react';

interface OrgOption {
  id: string;
  name: string;
}

interface InviteRow {
  id: string;
  email: string;
  invitee_name: string | null;
  role: string;
  expires_at: string;
  accepted_at: string | null;
  email_sent_at: string | null;
  created_at: string | null;
}

const ROLE_OPTIONS = [
  { value: 'org_owner', label: 'Organization Owner' },
  { value: 'org_admin', label: 'Organization Admin' },
  { value: 'instructor', label: 'Instructor' },
  { value: 'reviewer', label: 'Reviewer' },
  { value: 'report_viewer', label: 'Report Viewer' },
] as const;

export default function OrgInvitesClient({ organizations }: { organizations: OrgOption[] }) {
  const [organizationId, setOrganizationId] = useState(organizations[0]?.id ?? '');
  const [inviteeName, setInviteeName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>('instructor');
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);

  const loadInvites = useCallback(async (orgId: string) => {
    if (!orgId) return;
    const res = await fetch(`/api/admin/organizations/${orgId}/invites`);
    if (!res.ok) return;
    const data = await res.json();
    setInvites(data.invites ?? []);
  }, []);

  useEffect(() => {
    void loadInvites(organizationId);
  }, [organizationId, loadInvites]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setMessage(null);
    setError(null);
    setLastInviteUrl(null);

    try {
      const res = await fetch(`/api/admin/organizations/${organizationId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          inviteeName: inviteeName.trim() || undefined,
          role,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? 'Failed to create the invite.');
        return;
      }
      setMessage(
        data.created
          ? `Invite sent to ${data.invite.email}.`
          : `A pending invite for ${data.invite.email} already exists — no duplicate email was sent.`,
      );
      setLastInviteUrl(data.inviteUrl ?? null);
      setInviteeName('');
      setEmail('');
      await loadInvites(organizationId);
    } catch {
      setError('Failed to create the invite.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <form onSubmit={handleSubmit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 lg:col-span-2">
        <div>
          <label htmlFor="org" className="block text-sm font-medium text-slate-900">Organization</label>
          <select
            id="org"
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            required
          >
            {organizations.map((org) => (
              <option key={org.id} value={org.id}>{org.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="inviteeName" className="block text-sm font-medium text-slate-900">Invitee name</label>
          <input
            id="inviteeName"
            value={inviteeName}
            onChange={(e) => setInviteeName(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="Jane Smith"
          />
        </div>
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-slate-900">Invitee email</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="jane@example.org"
            required
          />
        </div>
        <div>
          <label htmlFor="role" className="block text-sm font-medium text-slate-900">Role</label>
          <select
            id="role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </div>

        {message && (
          <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>
        )}
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}
        {lastInviteUrl && (
          <p className="break-all text-xs text-slate-600">
            Invite link: <span className="font-medium text-slate-900">{lastInviteUrl}</span>
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || !organizationId}
          className="w-full rounded-md bg-brand-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-blue-700 disabled:opacity-50"
        >
          {submitting ? 'Sending…' : 'Send Invite'}
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-3">
        <h2 className="text-base font-semibold text-slate-900">Invites for this organization</h2>
        {invites.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No invites yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {invites.map((invite) => (
              <li key={invite.id} className="py-3 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-slate-900">
                      {invite.invitee_name ? `${invite.invitee_name} · ` : ''}{invite.email}
                    </p>
                    <p className="text-slate-600">
                      {invite.role} · expires {new Date(invite.expires_at).toLocaleDateString()}
                    </p>
                  </div>
                  <span
                    className={
                      invite.accepted_at
                        ? 'rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-800'
                        : 'rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-800'
                    }
                  >
                    {invite.accepted_at ? 'Accepted' : invite.email_sent_at ? 'Sent' : 'Pending send'}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
