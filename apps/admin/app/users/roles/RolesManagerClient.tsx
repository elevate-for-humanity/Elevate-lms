'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Pencil, Plus, ShieldCheck, X } from 'lucide-react';

type Role = {
  id: string;
  name: string;
  description: string | null;
  permissions: unknown;
  created_at: string;
};

const inputCls =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none';
const labelCls = 'block text-xs font-medium text-slate-600 mb-1';

function permissionsToText(permissions: unknown): string {
  if (Array.isArray(permissions)) return permissions.map(String).join(', ');
  if (permissions == null) return '';
  return String(permissions);
}

function textToPermissions(text: string): string[] {
  return text.split(',').map((p) => p.trim()).filter(Boolean);
}

export default function RolesManagerClient() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [permissions, setPermissions] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/roles', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error ?? `HTTP ${res.status}`);
      setRoles(Array.isArray((data as { roles?: Role[] }).roles) ? (data as { roles: Role[] }).roles : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load roles');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function startEdit(role: Role | null) {
    setError(null);
    setNotice(null);
    if (!role) {
      setEditingId('new');
      setName('');
      setDescription('');
      setPermissions('');
      return;
    }
    setEditingId(role.id);
    setName(role.name);
    setDescription(role.description ?? '');
    setPermissions(permissionsToText(role.permissions));
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const isNew = editingId === 'new';
      const res = await fetch('/api/admin/roles', {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isNew ? {} : { id: editingId }),
          name: name.trim(),
          description: description.trim() || null,
          permissions: textToPermissions(permissions),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error ?? `Save failed (${res.status})`);
      setNotice(isNew ? `Role “${name.trim()}” created.` : `Role “${name.trim()}” updated.`);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl p-6">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-slate-700" />
            <h1 className="text-2xl font-bold text-slate-900">Role Definitions</h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            The roles authorization checks read from. User-to-role assignment stays on the user records;
            this page manages the definitions themselves. <span className="font-medium">super_admin</span> is
            reserved and cannot be created or renamed to here.
          </p>
        </div>
        <button
          type="button"
          onClick={() => startEdit(null)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          <Plus className="h-4 w-4" /> New role
        </button>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>
      )}
      {notice && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div>
      )}

      {editingId && (
        <form onSubmit={save} className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              {editingId === 'new' ? 'Create a role' : 'Edit role'}
            </h2>
            <button type="button" onClick={() => setEditingId(null)} className="text-slate-400 hover:text-slate-600">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelCls}>Name</label>
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required placeholder="e.g. advisor" />
            </div>
            <div>
              <label className={labelCls}>Description</label>
              <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this role is for" />
            </div>
            <div className="sm:col-span-2">
              <label className={labelCls}>Permissions (comma-separated)</label>
              <input className={inputCls} value={permissions} onChange={(e) => setPermissions(e.target.value)} placeholder="e.g. applications:read, students:read" />
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {saving ? 'Saving…' : editingId === 'new' ? 'Create role' : 'Save changes'}
          </button>
        </form>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200">
        {loading ? (
          <div className="flex items-center gap-2 px-6 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading roles…
          </div>
        ) : !roles.length ? (
          <p className="px-6 py-10 text-sm text-slate-500">No role definitions found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Role</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Description</th>
                <th className="px-6 py-3 text-left font-medium text-slate-600">Permissions</th>
                <th className="px-6 py-3 text-right font-medium text-slate-600">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {roles.map((role) => (
                <tr key={role.id}>
                  <td className="px-6 py-3 font-mono font-medium text-slate-900">{role.name}</td>
                  <td className="px-6 py-3 text-slate-600">{role.description ?? '—'}</td>
                  <td className="px-6 py-3 text-slate-600">
                    {Array.isArray(role.permissions) && role.permissions.length
                      ? (role.permissions as unknown[]).map(String).join(', ')
                      : '—'}
                  </td>
                  <td className="px-6 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => startEdit(role)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Pencil className="h-3 w-3" /> Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
