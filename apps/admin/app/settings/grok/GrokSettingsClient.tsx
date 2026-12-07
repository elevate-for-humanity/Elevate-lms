'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';

type ProviderKey = 'XAI_API_KEY' | 'ANTHROPIC_API_KEY';
type SecretStatus = { set?: boolean };
type ProviderStatus = {
  keys?: Partial<Record<ProviderKey, SecretStatus>>;
  canActivate?: boolean;
  activeProvider?: string | null;
};
type ProviderId = 'xai' | 'anthropic';

const PROVIDERS: Array<{
  key: ProviderKey;
  title: string;
  description: string;
  placeholder: string;
  provider: ProviderId;
}> = [
  {
    key: 'XAI_API_KEY',
    title: 'Grok / xAI',
    description: 'Credential for xAI model access.',
    placeholder: 'Paste your xAI API key',
    provider: 'xai',
  },
  {
    key: 'ANTHROPIC_API_KEY',
    title: 'Anthropic / Claude',
    description: 'Credential for Anthropic model access.',
    placeholder: 'Paste your Anthropic API key',
    provider: 'anthropic',
  },
];

export default function GrokSettingsClient() {
  const [values, setValues] = useState<Record<ProviderKey, string>>({
    XAI_API_KEY: '',
    ANTHROPIC_API_KEY: '',
  });
  const [visible, setVisible] = useState<Record<ProviderKey, boolean>>({
    XAI_API_KEY: false,
    ANTHROPIC_API_KEY: false,
  });
  const [status, setStatus] = useState<ProviderStatus['keys']>({});
  const [canActivate, setCanActivate] = useState(false);
  const [checking, setChecking] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const currentRead = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<ProviderKey | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const checkStatus = useCallback(async () => {
    currentRead.current?.abort();
    const controller = new AbortController();
    currentRead.current = controller;
    setChecking(true);
    setError('');
    try {
      const response = await fetch('/api/admin/ai-provider-status?view=settings', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = (await response.json().catch(() => null)) as ProviderStatus | null;
      if (!response.ok || !data?.keys) throw new Error('Unable to read current credential status.');
      if (!controller.signal.aborted) {
        setStatus(data.keys);
        setCanActivate(data.canActivate === true);
        setSelected(data.activeProvider || null);
        if (PROVIDERS.some((provider) => typeof data.keys?.[provider.key]?.set !== 'boolean')) {
          setError('The status response was incomplete. Refresh to check again.');
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setStatus({});
        setCanActivate(false);
        setSelected(null);
        setError('Unable to read current credential status. Refresh to check again.');
      }
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus();
    return () => currentRead.current?.abort();
  }, [checkStatus]);

  async function save(providerKey: ProviderKey) {
    const value = values[providerKey].trim();
    if (!value) return;
    setBusy(providerKey);
    setMessage('');
    setError('');
    try {
      const response = await fetch('/api/admin/env-vars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: [{ key: providerKey, value }] }),
      });
      const data = await response.json();
      if (data?.saved !== 1 || (!response.ok && data.settingsSaved !== true)) {
        throw new Error(data?.error || 'Unable to confirm the credential was saved.');
      }
      setValues((current) => ({ ...current, [providerKey]: '' }));
      setVisible((current) => ({ ...current, [providerKey]: false }));
      if (response.ok) setMessage('Credential saved.');
      await checkStatus();
      if (!response.ok)
        setError('Credential saved. Admin runtime synchronization could not be verified.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to configure the AI provider');
    } finally {
      setBusy(null);
    }
  }

  async function checkProvider(provider: (typeof PROVIDERS)[number], action: 'test' | 'activate') {
    setBusy(provider.key);
    setMessage('');
    setError('');
    try {
      const response = await fetch('/api/admin/ai-provider-status/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider.provider, action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Provider request failed.');
      if (
        data.provider !== provider.provider ||
        data.action !== action ||
        data.valid !== true ||
        (action === 'activate' && (data.active !== true || data.google?.synchronized !== true))
      ) {
        throw new Error('The provider did not return a confirmation.');
      }
      setMessage(
        action === 'test'
          ? `${provider.title} connection verified.`
          : `${provider.title} is now the Admin runtime provider.`,
      );
      if (action === 'activate') await checkStatus();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Provider request failed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-slate-950 p-3 text-white">
          <KeyRound className="h-6 w-6" />
        </span>
        <div>
          <h1 className="text-2xl font-black text-slate-950">AI provider keys</h1>
          <p className="mt-1 text-sm text-slate-600">
            Status shows credentials available to this Admin runtime. Test a connection or activate
            a provider for Admin workloads that use the configured provider.
          </p>
        </div>
      </div>
      <button
        type="button"
        disabled={checking || busy !== null}
        onClick={() => void checkStatus()}
        className="mt-4 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
      >
        Refresh status
      </button>
      <div className="mt-6 space-y-5">
        {PROVIDERS.map((provider) => {
          const reported = status?.[provider.key]?.set;
          const configured = !checking && reported === true;
          const statusText = checking
            ? 'Checking status…'
            : reported === true
              ? 'Credential present'
              : reported === false
                ? 'No credential in this runtime'
                : 'Status unavailable';
          const badgeColor = configured
            ? 'bg-emerald-50 text-emerald-800'
            : !checking && reported === false
              ? 'bg-amber-50 text-amber-900'
              : 'bg-slate-100 text-slate-700';
          const isBusy = busy === provider.key;
          return (
            <section
              key={provider.key}
              aria-labelledby={provider.key + '-title'}
              className="rounded-2xl border border-slate-200 p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 id={provider.key + '-title'} className="font-black text-slate-950">
                    {provider.title}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">{provider.description}</p>
                </div>
                <div
                  role="status"
                  className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${badgeColor}`}
                >
                  {statusText}
                  {configured && selected === provider.provider && ' · Selected'}
                </div>
              </div>
              <label className="mt-4 block text-sm font-bold text-slate-800" htmlFor={provider.key}>
                {provider.title} API key
              </label>
              <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="relative min-w-0">
                  <input
                    id={provider.key}
                    type={visible[provider.key] ? 'text' : 'password'}
                    value={values[provider.key]}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [provider.key]: event.target.value }))
                    }
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={provider.placeholder}
                    className="min-h-12 w-full rounded-xl border border-slate-300 px-3 pr-11 text-base text-slate-950 outline-none focus:border-brand-blue-600 focus:ring-2 focus:ring-brand-blue-100"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setVisible((current) => ({
                        ...current,
                        [provider.key]: !current[provider.key],
                      }))
                    }
                    aria-label={visible[provider.key] ? 'Hide API key' : 'Show API key'}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500"
                  >
                    {visible[provider.key] ? (
                      <EyeOff className="h-5 w-5" />
                    ) : (
                      <Eye className="h-5 w-5" />
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void save(provider.key)}
                  disabled={busy !== null || !values[provider.key].trim()}
                  className="inline-flex min-h-12 items-center justify-center rounded-xl bg-slate-950 px-5 font-black text-white disabled:opacity-40"
                >
                  {isBusy ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Save credential'}
                </button>
                {configured && !values[provider.key].trim() ? (
                  <div className="flex flex-wrap gap-2 sm:col-span-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void checkProvider(provider, 'test')}
                      className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
                    >
                      Test connection
                    </button>
                    {canActivate && selected !== provider.provider && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void checkProvider(provider, 'activate')}
                        className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
                      >
                        Activate for Admin runtime
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
      {message ? (
        <p
          role="status"
          className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800"
        >
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">
          {error}
        </p>
      ) : null}
    </section>
  );
}
