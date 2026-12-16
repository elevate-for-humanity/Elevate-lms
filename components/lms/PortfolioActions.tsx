'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Share2, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export function PortfolioHeaderActions() {
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function share() {
    setBusy(true);
    setError(null);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setBusy(false); setError('Sign in again to share your portfolio.'); return; }
    const { data, error: insertError } = await supabase
      .from('portfolio_shares')
      .insert({ user_id: user.id })
      .select('token')
      .single();
    setBusy(false);
    if (insertError || !data) { setError('A share link could not be created. Please try again.'); return; }
    const url = `${window.location.origin}/portfolio/${data.token}`;
    setShareUrl(url);
    await navigator.clipboard.writeText(url).catch(() => {});
  }

  async function revoke() {
    if (!shareUrl) return;
    const token = shareUrl.split('/').pop();
    const supabase = createClient();
    await supabase.from('portfolio_shares').update({ revoked_at: new Date().toISOString() }).eq('token', token);
    setShareUrl(null);
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex gap-3">
        <button onClick={share} disabled={busy} className="flex items-center gap-2 rounded-lg border bg-white px-4 py-2 text-slate-900 hover:bg-slate-50 disabled:opacity-60">
          <Share2 className="h-4 w-4" /> {busy ? 'Creating link…' : 'Share Portfolio'}
        </button>
        <button onClick={() => window.print()} className="flex items-center gap-2 rounded-lg bg-brand-blue-600 px-4 py-2 text-white hover:bg-brand-blue-700">
          <Download className="h-4 w-4" /> Export PDF
        </button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {shareUrl && (
        <p className="max-w-md break-all text-right text-sm text-slate-700">
          Share link copied: <a className="font-medium text-brand-blue-700 underline" href={shareUrl}>{shareUrl}</a>{' '}
          <button onClick={revoke} className="font-medium text-red-700 underline">Revoke</button>
        </p>
      )}
    </div>
  );
}

export function AddPortfolioProject() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); setError('Sign in again to add a project.'); return; }
    const { error: insertError } = await supabase.from('portfolio_projects').insert({
      user_id: user.id,
      title: title.trim(),
      description: description.trim() || null,
      project_url: url.trim() || null,
    });
    setSaving(false);
    if (insertError) { setError('Your project could not be saved. Please try again.'); return; }
    setTitle(''); setDescription(''); setUrl(''); setOpen(false);
    router.refresh();
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 px-4 py-3 text-slate-700 transition-colors hover:border-brand-blue-400 hover:text-brand-blue-600">
        <Plus className="h-5 w-5" /> Add Project
      </button>
    );
  }
  return (
    <form onSubmit={save} className="space-y-3">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <label className="block text-sm font-semibold">Project title
        <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <label className="block text-sm font-semibold">Description
        <textarea rows={3} maxLength={4000} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <label className="block text-sm font-semibold">Project link (optional)
        <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save Project'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800">Cancel</button>
      </div>
    </form>
  );
}
