'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

interface InvitableOrg {
  organizationId: string;
  organizationName: string;
  role: string;
}

interface InviteRow {
  id: string;
  organization_id: string;
  email: string;
  invitee_name: string | null;
  role: string;
  expires_at: string;
  accepted_at: string | null;
  email_sent_at: string | null;
}

const ROLE_OPTIONS = [
  { value: 'org_owner', label: 'Organization Owner' },
  { value: 'org_admin', label: 'Organization Admin' },
  { value: 'instructor', label: 'Instructor' },
  { value: 'reviewer', label: 'Reviewer' },
  { value: 'report_viewer', label: 'Report Viewer' },
] as const;

// Canonical privilege order, lowest → highest. Mirrors ORG_ROLE_HIERARCHY in
// lib/auth/org-guard.ts — that module is server-only, so it cannot be imported
// into this client component; the API enforces the same ceiling server-side.
const ORG_ROLE_HIERARCHY = ['report_viewer', 'instructor', 'reviewer', 'org_admin', 'org_owner'] as const;

export default function HolderInvitesClient() {
  const [organizations, setOrganizations] = useState<InvitableOrg[]>([]);
  const [invites, setInvites] = useState<InviteRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [organizationId, setOrganizationId] = useState('');
  const [inviteeName, setInviteeName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>('instructor');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/program-holder/invites');
    if (!res.ok) {
      setLoaded(true);
      return;
    }
    const data = await res.json();
    setOrganizations(data.organizations ?? []);
    setInvites(data.invites ?? []);
    setOrganizationId((current) => current || data.organizations?.[0]?.organizationId || '');
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The holder can only grant roles at or below their own role in the
  // selected organization — offer exactly those in the picker.
  const selectedOrg = organizations.find((org) => org.organizationId === organizationId);
  const ownLevel = selectedOrg
    ? ORG_ROLE_HIERARCHY.indexOf(selectedOrg.role as (typeof ORG_ROLE_HIERARCHY)[number])
    : -1;
  const grantableOptions = useMemo(
    () => ROLE_OPTIONS.filter((option) => ORG_ROLE_HIERARCHY.indexOf(option.value) <= ownLevel),
    [ownLevel],
  );

  // If the selected organization changes to one where the holder's role is
  // lower, the current selection may exceed the ceiling — clamp it to the
  // highest grantable role.
  useEffect(() => {
    if (grantableOptions.length > 0 && !grantableOptions.some((option) => option.value === role)) {
      setRole(grantableOptions[0].value);
    }
  }, [grantableOptions, role]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setMessage(null);
    setError(null);

    try {
      const res = await fetch('/api/program-holder/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          inviteeName: inviteeName.trim() || undefined,
          role,
          organizationId: organizationId || undefined,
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
      setInviteeName('');
      setEmail('');
      await load();
    } catch {
      setError('Failed to create the invite.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!loaded) {
    return <p className="text-sm text-slate-600">Loading…</p>;
  }

  if (organizations.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900">
        No organization is linked to your holder account for invites yet. An Elevate admin can link
        your organization — once linked, you can invite your own people here, into your organization
        only.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border bg-white p-5">
        <div>
          <label htmlFor="holder-org" className="block text-sm font-medium text-slate-900">Your organization</label>
          <select
            id="holder-org"
            value={organizationId}
            onChange={(e) => setOrganizationId(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            required
          >
            {organizations.map((org) => (
              <option key={org.organizationId} value={org.organizationId}>{org.organizationName}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="holder-invitee-name" className="block text-sm font-medium text-slate-900">Invitee name</label>
          <input
            id="holder-invitee-name"
            value={inviteeName}
            onChange={(e) => setInviteeName(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="Jane Smith"
          />
        </div>
        <div>
          <label htmlFor="holder-invitee-email" className="block text-sm font-medium text-slate-900">Invitee email</label>
          <input
            id="holder-invitee-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="jane@example.org"
            required
          />
        </div>
        <div>
          <label htmlFor="holder-invitee-role" className="block text-sm font-medium text-slate-900">Role</label>
          <select
            id="holder-invitee-role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          >
            {grantableOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-600">You can grant roles up to your own — never above it.</p>
        </div>

        {message && (
          <div className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>
        )}
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-brand-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-blue-700 disabled:opacity-50"
        >
          {submitting ? 'Sending…' : 'Send Invite'}
        </button>
      </form>

      <div className="rounded-2xl border bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Invites you have sent</h2>
        {invites.length === 0 ? (
          <p className="mt-3 text-sm text-slate-600">No invites yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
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
