'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

export function TwoFactorSettings() {
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enrolled, setEnrolled] = useState<boolean | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data, error: listError } = await supabase.auth.mfa.listFactors();
    if (listError) { setEnrolled(false); return; }
    const verified = data?.totp?.find((f: any) => f.status === 'verified');
    setEnrolled(Boolean(verified));
    setFactorId(verified?.id ?? null);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function enroll() {
    setBusy(true); setError(null); setMessage(null);
    const supabase = createClient();
    const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Elevate LMS' });
    setBusy(false);
    if (enrollError || !data) { setError(enrollError?.message || 'Two-factor setup could not start.'); return; }
    setFactorId(data.id);
    setQr(data.totp.qr_code);
    setSecret(data.totp.secret);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true); setError(null);
    const supabase = createClient();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.trim() });
    setBusy(false);
    if (verifyError) { setError('That code did not verify. Check your authenticator app and try the newest code.'); return; }
    setQr(null); setSecret(null); setCode('');
    setMessage('Two-factor authentication is enabled. You will be asked for a code at sign-in.');
    await load();
  }

  async function disable() {
    if (!factorId) return;
    setBusy(true); setError(null);
    const supabase = createClient();
    const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId });
    setBusy(false);
    if (unenrollError) { setError(unenrollError.message || 'Two-factor could not be turned off.'); return; }
    setMessage('Two-factor authentication is turned off.');
    await load();
  }

  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center gap-4">
        <span className={`rounded-full px-3 py-1 text-sm ${enrolled ? 'bg-brand-green-100 text-brand-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
          {enrolled === null ? 'Checking…' : enrolled ? 'Enabled' : 'Not Enabled'}
        </span>
        {!enrolled && !qr && (
          <button onClick={enroll} disabled={busy} className="rounded-lg bg-brand-green-600 px-4 py-2 text-white hover:bg-brand-green-700 disabled:opacity-60">
            {busy ? 'Starting…' : 'Enable 2FA'}
          </button>
        )}
        {enrolled && (
          <button onClick={disable} disabled={busy} className="rounded-lg border border-red-300 px-4 py-2 font-medium text-red-700 hover:bg-red-50 disabled:opacity-60">
            Turn Off 2FA
          </button>
        )}
      </div>
      {qr && (
        <form onSubmit={verify} className="mt-4 space-y-3">
          <p className="text-sm text-slate-700">Scan this code with your authenticator app, then enter the 6-digit code it shows.</p>
          {/* Supabase returns an SVG data URI for the TOTP QR code. */}
          <img src={qr} alt="Two-factor QR code" className="h-44 w-44 rounded-lg border border-slate-200 bg-white p-2" />
          {secret && <p className="break-all text-xs text-slate-500">Manual entry key: {secret}</p>}
          <label className="block text-sm font-semibold">
            Verification code
            <input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className="mt-1 block w-48 rounded-lg border border-slate-300 px-3 py-2 font-normal" />
          </label>
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-green-600 px-4 py-2 font-semibold text-white hover:bg-brand-green-700 disabled:opacity-60">
            {busy ? 'Verifying…' : 'Verify and Enable'}
          </button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-3 text-sm text-brand-green-700">{message}</p>}
    </div>
  );
}

export function SignOutOtherSessions() {
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function signOutOthers() {
    setBusy(true); setError(null); setMessage(null);
    const supabase = createClient();
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' });
    setBusy(false);
    if (signOutError) { setError('Other sessions could not be signed out. Please try again.'); return; }
    setMessage('All other sessions have been signed out. This device stays signed in.');
  }
  return (
    <div className="mt-4">
      <button onClick={signOutOthers} disabled={busy} className="font-medium text-brand-red-600 hover:text-brand-red-700 disabled:opacity-60">
        {busy ? 'Signing out…' : 'Sign Out All Other Sessions'}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mt-2 text-sm text-brand-green-700">{message}</p>}
    </div>
  );
}
