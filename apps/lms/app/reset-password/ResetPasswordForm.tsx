'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import Link from 'next/link';

export default function ResetPasswordForm({ portal, mode, recoveryError }: { portal?: string; mode?: string; recoveryError?: string }) {
  const router = useRouter();
  const programHolder = portal === 'program-holder';
  const employer = portal === 'employer';
  const hostShop = portal === 'host-shop';
  const loginPath = hostShop ? '/host-shop/login' : '/login';
  const portalDestination = employer ? '/employer/dashboard' : programHolder ? '/program-holder/onboarding' : hostShop ? '/host-shop/onboarding' : null;
  const [destination, setDestination] = useState(portalDestination || '/lms/dashboard');
  const [navigationError, setNavigationError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [requestMode, setRequestMode] = useState(false);
  const [email, setEmail] = useState('');
  const [recoverySent, setRecoverySent] = useState(false);

  useEffect(() => {
    if (recoveryError) {
      setError('This password link is missing, expired, or already used. Request a fresh secure link below.');
      setRequestMode(true);
      setSessionReady(true);
      return;
    }
    const supabase = createClient();
    supabase.auth.getSession().then(({ data }) => {
      const recoveryMode = mode === 'recovery';
      if (data.session && recoveryMode) {
        setSessionReady(true);
        setRequestMode(false);
      } else if (recoveryMode) {
        setError('This password-reset session is missing or expired. Request a new secure link below.');
        setRequestMode(true);
        setSessionReady(true);
      } else {
        setRequestMode(true);
        setSessionReady(true);
      }
    });
  }, [mode, recoveryError, router]);

  const handleRecoveryRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const response = await fetch('/api/auth/password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          portal: employer ? 'employer' : programHolder ? 'program-holder' : hostShop ? 'host-shop' : 'learner',
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'Unable to send recovery email. Try again.');
      }
      setRecoverySent(true);
    } catch (err: any) {
      setError(err?.message || 'Unable to send recovery email. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const { data: sessionData } = await supabase.auth.getSession();
      if (!sessionData.session) throw new Error('Your password-reset session expired. Request a new reset link and try again.');
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      let nextDestination = portalDestination;
      if (!nextDestination) {
        try {
          // The verified account's current enrollment owns its next step. A
          // pending learner resumes onboarding; an admitted learner reaches the
          // assigned dashboard, without relying on an old application token.
          const response = await fetch('/api/auth/resolve-portal', { credentials: 'include' });
          const result = await response.json();
          nextDestination = typeof result.path === 'string' ? validateRedirect(result.path, '') : '';
          if (!response.ok || !nextDestination) throw new Error('Portal unavailable');
        } catch {
          setDestination(loginPath);
          setNavigationError('Your password was updated, but we could not load your next step. Sign in to continue.');
          setSuccess(true);
          return;
        }
      }
      setDestination(nextDestination);
      setSuccess(true);
      setTimeout(() => router.replace(nextDestination), 3000);
    } catch (err: any) {
      setError(err?.message || 'Failed to update password. Try again.');
    } finally {
      setLoading(false);
    }
  };

  if (!sessionReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-brand-blue-600 mx-auto mb-4">
            <svg
              className="w-8 h-8 text-white"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-bold text-slate-900">
            {requestMode ? 'Reset your password' : 'Set New Password'}
          </h1>
          <p className="text-slate-600 text-sm mt-1">
            {PLATFORM_DEFAULTS.orgName}{' '}
            {employer ? 'Employer Portal' : programHolder ? 'Program Holder Portal' : hostShop ? 'Host Shop Portal' : 'Learning Portal'}
          </p>
        </div>

        <div className="bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
          {requestMode ? (
            recoverySent ? (
              <div className="text-center space-y-4" role="status">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-green-100 mx-auto">
                  <svg
                    className="w-8 h-8 text-green-600"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <p className="text-slate-900 font-semibold text-lg">Check your email</p>
                <p className="text-slate-600 text-sm">
                  If an account exists for that address, a secure password-reset link has been sent.
                </p>
                <Link
                  href={loginPath}
                  className="inline-block text-brand-blue-600 font-semibold hover:underline"
                >
                  Back to Login
                </Link>
              </div>
            ) : (
              <form onSubmit={handleRecoveryRequest} className="space-y-6">
                {error && (
                  <div
                    role="alert"
                    className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg"
                  >
                    {error}
                  </div>
                )}
                <div>
                  <label
                    htmlFor="recovery-email"
                    className="block text-sm font-semibold text-slate-700 mb-2"
                  >
                    Email address
                  </label>
                  <input
                    id="recovery-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-blue-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 bg-brand-blue-600 hover:bg-brand-blue-700 disabled:opacity-50 text-white font-semibold rounded-lg"
                >
                  {loading ? 'Sending…' : 'Send Password Reset Link'}
                </button>
              </form>
            )
          ) : success ? (
            <div className="text-center space-y-4">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-green-100 mx-auto">
                <svg
                  className="w-8 h-8 text-green-600"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              </div>
              <div>
                <p className="text-slate-900 font-semibold text-lg">Password updated!</p>
                <p className="text-slate-600 text-sm mt-1">{navigationError || 'Redirecting to your next step…'}</p>
              </div>
              <Link
                href={destination}
                className="inline-block bg-brand-blue-600 text-white font-semibold py-3 px-6 rounded-lg hover:bg-brand-blue-700 transition-colors"
              >
                {navigationError ? 'Continue to Sign In' : 'Continue to Your Portal'}
              </Link>
            </div>
          ) : (
            <form onSubmit={handleReset} className="space-y-6">
              {error && (
                <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  New Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={8}
                  autoComplete="new-password"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-500 focus:border-transparent"
                  placeholder="At least 8 characters"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Confirm Password
                </label>
                <input
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  autoComplete="new-password"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-blue-500 focus:border-transparent"
                  placeholder="Repeat new password"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-brand-blue-600 hover:bg-brand-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold rounded-lg transition-colors"
              >
                {loading ? 'Updating…' : 'Update Password'}
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-slate-500 text-sm mt-6">
          <Link href={loginPath} className="text-brand-blue-600 hover:underline">
            Back to Login
          </Link>
        </p>
      </div>
    </div>
  );
}
