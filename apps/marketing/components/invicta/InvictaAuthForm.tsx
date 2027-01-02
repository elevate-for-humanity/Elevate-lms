'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { createBrowserClient } from '@/lib/supabase/client';
import { validatePassword } from '@/lib/auth/password-validation';
import { isSupabaseAuthConfigured } from '@/lib/supabase/public-config';
import { INVICTA_USER_AGREEMENT_URL } from '@/lib/invicta/user-agreement';
import { INVICTA_ADDENDUM_URL } from '@/lib/invicta/addendum';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

type InvictaAuthFormProps = {
  /** Same-origin destination after sign-up / sign-in (already validated). */
  next: string;
  initialMode?: 'signup' | 'signin';
};

const inputClass =
  'w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-950 placeholder:text-slate-400 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30';

/**
 * Invicta's own account entry — create an account or sign in without ever
 * leaving the Invicta experience (Elizabeth's ruling, Dec 27, 2026: the
 * customer must never be routed onto the generic LMS Create Account /
 * login pages). This is a face on the platform's single account system:
 * accounts are created through the same Supabase Auth machinery every
 * Elevate sign-up uses, email verification returns through the marketing
 * app's own /auth/callback, and the destination afterwards is the
 * Invicta start-trial surface. No second account store exists.
 */
export function InvictaAuthForm({ next, initialMode = 'signup' }: InvictaAuthFormProps) {
  const [mode, setMode] = useState<'signup' | 'signin'>(initialMode);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resendPending, setResendPending] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const [resetPending, setResetPending] = useState(false);

  const authReturnUrl = () => {
    const url = new URL('/auth/callback', window.location.origin);
    url.searchParams.set('next', next);
    return url.toString();
  };

  const switchMode = (value: 'signup' | 'signin') => {
    setMode(value);
    setError(null);
    setNotice(null);
    setNeedsVerification(false);
    setResendSent(false);
  };

  const handleSignup = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    const check = validatePassword(password);
    if (!check.valid) {
      setError(check.errors[0] || 'Choose a stronger password.');
      return;
    }
    setPending(true);
    try {
      if (!isSupabaseAuthConfigured()) {
        throw new Error('The account service is not available right now. Please try again shortly.');
      }
      const supabase = createBrowserClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: {
            first_name: firstName.trim(),
            last_name: lastName.trim(),
            full_name: `${firstName.trim()} ${lastName.trim()}`.trim(),
          },
          emailRedirectTo: authReturnUrl(),
        },
      });
      if (signUpError) {
        if (/already registered/i.test(signUpError.message)) {
          setError('An account with this email already exists. Sign in instead — your Invicta trial will be waiting.');
          setMode('signin');
          return;
        }
        throw signUpError;
      }
      if (data.session) {
        window.location.assign(next);
        return;
      }
      setNeedsVerification(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not create your account. Please try again.');
    } finally {
      setPending(false);
    }
  };

  const handleResend = async () => {
    setResendPending(true);
    setError(null);
    try {
      const supabase = createBrowserClient();
      const { error: resendError } = await supabase.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: authReturnUrl() },
      });
      if (resendError) throw resendError;
      setResendSent(true);
    } catch {
      setError('We could not resend the verification email. Please try again.');
    } finally {
      setResendPending(false);
    }
  };

  const handleSignin = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setPending(true);
    try {
      if (!isSupabaseAuthConfigured()) {
        throw new Error('The account service is not available right now. Please try again shortly.');
      }
      const supabase = createBrowserClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError) throw signInError;
      window.location.assign(next);
    } catch (err) {
      setError(
        err instanceof Error && /invalid login credentials/i.test(err.message)
          ? 'That email and password do not match an account. Check them and try again — or create your account first.'
          : err instanceof Error
            ? err.message
            : 'We could not sign you in. Please try again.',
      );
      setPending(false);
    }
  };

  const handleReset = async () => {
    setError(null);
    setNotice(null);
    if (!email.trim()) {
      setError('Enter your email above first, then choose “Forgot your password?” again.');
      return;
    }
    setResetPending(true);
    try {
      const supabase = createBrowserClient();
      // Carry the visitor's actual destination (the `next` prop, already
      // validated by the signup page) through the reset, so a job that
      // arrived with them — e.g. a demo task carried in trial_job — is
      // still loaded when they land, exactly as after a normal sign-in.
      const setPasswordPath = `/auth/set-password?redirect=${encodeURIComponent(next)}`;
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(setPasswordPath)}`;
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (resetError) throw resetError;
      setNotice('Password reset email sent. Follow the link in it to set a new password — you will land right back where you were headed in Invicta.');
    } catch {
      setError('We could not send the reset email. Please try again.');
    } finally {
      setResetPending(false);
    }
  };

  if (needsVerification) {
    return (
      <div className="mx-auto w-full max-w-md rounded-3xl border border-amber-200 bg-white p-8 text-left shadow-xl shadow-amber-500/10">
        <p className="text-sm font-black uppercase tracking-widest text-amber-700">One more step</p>
        <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-950">Verify your email</h2>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          Your Invicta account is created. We sent a verification link to{' '}
          <strong>{email.trim()}</strong>. Open it and you will land right back here in
          Invicta to start your free trial — no other site, no second sign-up.
        </p>
        {error ? (
          <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">{error}</p>
        ) : null}
        <button
          type="button"
          onClick={handleResend}
          disabled={resendPending || resendSent}
          className="mt-6 w-full rounded-full bg-slate-950 px-6 py-3 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {resendPending ? 'Sending…' : resendSent ? 'Verification email re-sent' : 'Resend the verification email'}
        </button>
        <button
          type="button"
          onClick={() => switchMode('signin')}
          className="mt-3 w-full rounded-full border border-slate-300 px-6 py-3 text-sm font-black text-slate-800 hover:bg-slate-50"
        >
          Already verified? Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-left shadow-xl shadow-amber-500/10">
      <div className="flex rounded-full bg-slate-100 p-1 text-sm font-black">
        <button
          type="button"
          onClick={() => switchMode('signup')}
          className={`flex-1 rounded-full px-4 py-2 ${mode === 'signup' ? 'bg-slate-950 text-white' : 'text-slate-600'}`}
        >
          Create account
        </button>
        <button
          type="button"
          onClick={() => switchMode('signin')}
          className={`flex-1 rounded-full px-4 py-2 ${mode === 'signin' ? 'bg-slate-950 text-white' : 'text-slate-600'}`}
        >
          Sign in
        </button>
      </div>

      <h2 className="mt-6 text-2xl font-black tracking-tight text-slate-950">
        {mode === 'signup' ? 'Create your Invicta account' : 'Welcome back to Invicta'}
      </h2>
      <p className="mt-2 text-sm leading-6 text-slate-600">
        {mode === 'signup'
          ? 'One account takes you straight into your free trial — created here, in Invicta, in under a minute.'
          : 'Sign in with the account you created for Invicta and pick up right where you left off.'}
      </p>

      {error ? (
        <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">{error}</p>
      ) : null}
      {notice ? (
        <p className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{notice}</p>
      ) : null}

      <form onSubmit={mode === 'signup' ? handleSignup : handleSignin} className="mt-6 space-y-4">
        {mode === 'signup' ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="invicta-first-name" className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
                First name
              </label>
              <input
                id="invicta-first-name"
                className={inputClass}
                value={firstName}
                onChange={(event) => setFirstName(event.target.value)}
                autoComplete="given-name"
                required
              />
            </div>
            <div>
              <label htmlFor="invicta-last-name" className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
                Last name
              </label>
              <input
                id="invicta-last-name"
                className={inputClass}
                value={lastName}
                onChange={(event) => setLastName(event.target.value)}
                autoComplete="family-name"
                required
              />
            </div>
          </div>
        ) : null}
        <div>
          <label htmlFor="invicta-email" className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
            Email
          </label>
          <input
            id="invicta-email"
            type="email"
            className={inputClass}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
          />
        </div>
        <div>
          <label htmlFor="invicta-password" className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
            Password
          </label>
          <input
            id="invicta-password"
            type="password"
            className={inputClass}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            required
          />
        </div>
        {mode === 'signup' ? (
          <div>
            <label htmlFor="invicta-confirm" className="mb-1 block text-xs font-black uppercase tracking-wider text-slate-500">
              Confirm password
            </label>
            <input
              id="invicta-confirm"
              type="password"
              className={inputClass}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              required
            />
          </div>
        ) : null}
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-full bg-slate-950 px-6 py-3 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {pending
            ? mode === 'signup'
              ? 'Creating your account…'
              : 'Signing you in…'
            : mode === 'signup'
              ? 'Create my account'
              : 'Sign in'}
        </button>
      </form>

      {mode === 'signin' ? (
        <button
          type="button"
          onClick={handleReset}
          disabled={resetPending}
          className="mt-4 text-sm font-bold text-amber-700 hover:underline disabled:opacity-50"
        >
          {resetPending ? 'Sending reset email…' : 'Forgot your password?'}
        </button>
      ) : (
        <p className="mt-5 text-xs leading-5 text-slate-500">
          Creating an account does not start a trial or a charge. Your free trial starts on
          the next screen, after you accept the{' '}
          <Link href={INVICTA_USER_AGREEMENT_URL} className="font-semibold underline">
            Invicta User Agreement
          </Link>{' '}
          and the{' '}
          <Link href={INVICTA_ADDENDUM_URL} className="font-semibold underline">
            Terms Addendum
          </Link>
          ; the{' '}
          <Link href={INVICTA_REFUND_POLICY_URL} className="font-semibold underline">
            Refund Policy
          </Link>{' '}
          is part of that agreement.
        </p>
      )}
    </div>
  );
}
