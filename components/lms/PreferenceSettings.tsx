'use client';

import React, { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

interface Prefs { language: string; timezone: string; appearance: string }

function applyAppearance(appearance: string) {
  const dark = appearance === 'dark' ||
    (appearance === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function PreferenceSettings({ mode }: { mode: 'language' | 'appearance' }) {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { setPrefs({ language: 'en', timezone: 'America/Indiana/Indianapolis', appearance: 'light' }); return; }
      const { data } = await supabase
        .from('user_preferences')
        .select('language,timezone,appearance')
        .eq('user_id', user.id)
        .maybeSingle();
      setPrefs(data ?? { language: 'en', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Indiana/Indianapolis', appearance: 'light' });
    })();
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!prefs) return;
    setSaving(true); setError(null); setMessage(null);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); setError('Sign in again to save preferences.'); return; }
    const { error: upsertError } = await supabase.from('user_preferences').upsert({
      user_id: user.id,
      language: prefs.language,
      timezone: prefs.timezone,
      appearance: prefs.appearance,
      updated_at: new Date().toISOString(),
    });
    setSaving(false);
    if (upsertError) { setError('Preferences could not be saved. Please try again.'); return; }
    document.documentElement.lang = prefs.language;
    applyAppearance(prefs.appearance);
    setMessage('Preferences saved.');
  }

  if (!prefs) return <p className="text-slate-700">Loading preferences…</p>;

  return (
    <form onSubmit={save} className="mt-6 space-y-5 rounded-xl border border-slate-200 bg-white p-6">
      {mode === 'language' ? (
        <>
          <label className="block font-semibold text-slate-900">
            Preferred language
            <select
              value={prefs.language}
              onChange={(e) => setPrefs({ ...prefs, language: e.target.value })}
              className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"
            >
              <option value="en">English</option>
              <option value="es">Español</option>
              <option value="fr">Français</option>
              <option value="ht">Kreyòl Ayisyen</option>
              <option value="ar">العربية</option>
              <option value="zh">中文</option>
            </select>
          </label>
          <label className="block font-semibold text-slate-900">
            Timezone
            <select
              value={prefs.timezone}
              onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}
              className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 font-normal"
            >
              {[
                'America/Indiana/Indianapolis',
                'America/Chicago',
                'America/New_York',
                'America/Denver',
                'America/Phoenix',
                'America/Los_Angeles',
                'America/Anchorage',
                'Pacific/Honolulu',
                'UTC',
              ].map((tz) => (
                <option key={tz} value={tz}>{tz.replace(/_/g, ' ')}</option>
              ))}
              {![
                'America/Indiana/Indianapolis','America/Chicago','America/New_York','America/Denver',
                'America/Phoenix','America/Los_Angeles','America/Anchorage','Pacific/Honolulu','UTC',
              ].includes(prefs.timezone) && <option value={prefs.timezone}>{prefs.timezone.replace(/_/g, ' ')}</option>}
            </select>
          </label>
          <p className="text-sm text-slate-600">
            Your language preference is saved to your account and applied to this portal. Course content itself is delivered in the language it was authored in.
          </p>
        </>
      ) : (
        <fieldset>
          <legend className="font-semibold text-slate-900">Appearance</legend>
          <div className="mt-3 space-y-2">
            {[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'Match my device' },
            ].map((option) => (
              <label key={option.value} className="flex items-center gap-3 rounded-lg border border-slate-200 p-3">
                <input
                  type="radio"
                  name="appearance"
                  value={option.value}
                  checked={prefs.appearance === option.value}
                  onChange={() => { setPrefs({ ...prefs, appearance: option.value }); applyAppearance(option.value); }}
                />
                <span className="font-medium text-slate-900">{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="text-sm text-brand-green-700">{message}</p>}
      <button type="submit" disabled={saving} className="rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700 disabled:opacity-60">
        {saving ? 'Saving…' : 'Save Preferences'}
      </button>
    </form>
  );
}

// Applies the signed-in learner's saved appearance/language on portal load.
export function PreferenceApplier() {
  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase
        .from('user_preferences')
        .select('language,appearance')
        .eq('user_id', user.id)
        .maybeSingle();
      if (!data) return;
      if (data.language) document.documentElement.lang = data.language;
      if (data.appearance) applyAppearance(data.appearance);
    })();
  }, []);
  return null;
}
