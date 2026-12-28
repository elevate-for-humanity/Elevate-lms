'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  INVICTA_INTENSITIES,
  INVICTA_MODELS,
  type InvictaIntensity,
  type InvictaModelId,
} from '@/lib/invicta/model-catalog';
import { INVICTA_ENVIRONMENTS, type InvictaEnvironmentId } from '@/lib/invicta/environments';
import { getStudioVoiceMode, setStudioVoiceMode } from '@/lib/devstudio/studio-voice-preferences';
import { InvictaConnectors } from './InvictaConnectors';
import { InvictaMemorySettings } from './InvictaMemorySettings';
import { InvictaPermissionsSettings } from './InvictaPermissionsSettings';
import { InvictaVaultSettings } from './InvictaVaultSettings';

/**
 * Invicta — Settings. One grouped page, reached from the drawer's
 * profile row: Profile / Account / Studio / App. The Studio defaults
 * form moved here from the Studio tab unchanged in behavior (same
 * preferences API); connected accounts live under Account; voice
 * responses is the same device preference the Studio composer uses.
 */

type AccessProp = {
  allowed: boolean;
  isAdmin: boolean;
  plan: string;
  status: string;
  reason: string | null;
  upgradeUrl: string | null;
};

type SubscriptionProp = {
  status: string;
  plan: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
} | null;

type PreferencesState = {
  defaultModel: InvictaModelId;
  defaultIntensity: InvictaIntensity;
  defaultEnvironment: InvictaEnvironmentId;
  favoriteModels?: InvictaModelId[];
} | null;

function GroupTitle({ children }: { children: string }) {
  return (
    <h3 className="mt-10 text-xs font-semibold uppercase tracking-widest text-neutral-400 first:mt-0">{children}</h3>
  );
}

export function InvictaSettings({
  userEmail,
  access,
  subscription,
  onOpenUsage,
  onOpenStudioSection,
}: {
  userEmail: string;
  access: AccessProp;
  subscription: SubscriptionProp;
  onOpenUsage: () => void;
  onOpenStudioSection: (hash: string) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [prefModel, setPrefModel] = useState<InvictaModelId>('elevate');
  const [prefIntensity, setPrefIntensity] = useState<InvictaIntensity>('standard');
  const [prefEnvironment, setPrefEnvironment] = useState<InvictaEnvironmentId>('auto');
  const [prefFavorites, setPrefFavorites] = useState<InvictaModelId[]>([]);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(false);

  useEffect(() => {
    setVoiceOn(getStudioVoiceMode() === 'voice');
    (async () => {
      try {
        const res = await fetch('/api/apps/invicta/account', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { preferences?: PreferencesState };
          const prefs = data.preferences;
          if (prefs) {
            setPrefModel(prefs.defaultModel);
            setPrefIntensity(prefs.defaultIntensity);
            setPrefEnvironment(prefs.defaultEnvironment);
            setPrefFavorites(prefs.favoriteModels ?? []);
          }
        }
      } catch {
        // Defaults show until the account read lands.
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const savePreferences = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      if (savingPrefs) return;
      setSavingPrefs(true);
      setPrefsNotice(null);
      setPrefsError(null);
      try {
        const res = await fetch('/api/apps/invicta/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            defaultModel: prefModel,
            defaultIntensity: prefIntensity,
            defaultEnvironment: prefEnvironment,
            favoriteModels: prefFavorites,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setPrefsError(typeof data?.error === 'string' ? data.error : 'Your preferences could not be saved.');
          return;
        }
        setPrefsNotice('Preferences saved — new jobs start with these defaults.');
      } catch {
        setPrefsError('Your preferences could not be saved. Check your connection and try again.');
      } finally {
        setSavingPrefs(false);
      }
    },
    [prefModel, prefIntensity, prefEnvironment, prefFavorites, savingPrefs],
  );

  const planName = (subscription?.plan || access.plan || '—').toString();
  const rowLink = 'text-sm font-semibold text-neutral-900 underline decoration-amber-500 decoration-2 underline-offset-4';
  const selectClass =
    'mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-neutral-900 focus:border-neutral-900 focus:outline-none';

  return (
    <div>
      <h2 className="text-xl font-bold text-neutral-900">Settings</h2>

      <GroupTitle>Profile</GroupTitle>
      <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Profile">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-100 text-base font-bold text-amber-900">
            {(userEmail.trim()[0] ?? 'I').toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-neutral-900">{userEmail}</p>
            <p className="text-xs capitalize text-neutral-500">{planName.replace(/^invicta-/i, '')} plan</p>
          </div>
        </div>
        <form action="/api/auth/signout" method="post" className="mt-4">
          <button type="submit" className="text-sm font-semibold text-neutral-700 transition hover:text-neutral-900">
            Sign out
          </button>
        </form>
      </section>

      <GroupTitle>Account</GroupTitle>
      <section className="mt-3 space-y-4" aria-label="Account">
        <div className="rounded-2xl border border-neutral-200 p-4 sm:p-5">
          <p className="text-sm font-semibold text-neutral-900">Plan — {planName}</p>
          <p className="mt-1 text-sm text-neutral-600">Status: {subscription?.status || access.status}</p>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            <button type="button" onClick={onOpenUsage} className={rowLink}>
              Usage &amp; credits
            </button>
            <button type="button" onClick={() => onOpenStudioSection('#billing')} className={rowLink}>
              Billing
            </button>
            <Link href="/store/apps/invicta" className={rowLink}>
              View plans
            </Link>
          </div>
        </div>
        <div id="connected-accounts" className="scroll-mt-20">
          <InvictaConnectors />
        </div>
      </section>

      <GroupTitle>Studio</GroupTitle>
      <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="Studio defaults">
        <h4 className="text-base font-semibold text-neutral-900">Your defaults &amp; favorites</h4>
        <p className="mt-1 text-sm text-neutral-600">
          New jobs start with these defaults — you can still change the model, intensity, or environment on any
          single job. Favorites pin to the top of the model picker.
        </p>
        {!loaded ? (
          <p className="mt-2 text-sm text-neutral-600">Loading your preferences…</p>
        ) : (
          <form onSubmit={savePreferences} className="mt-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="invicta-set-model" className="text-sm font-medium text-neutral-900">
                  Default model
                </label>
                <select
                  id="invicta-set-model"
                  value={prefModel}
                  onChange={(event) => setPrefModel(event.target.value as InvictaModelId)}
                  className={selectClass}
                >
                  {INVICTA_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="invicta-set-intensity" className="text-sm font-medium text-neutral-900">
                  Default intensity
                </label>
                <select
                  id="invicta-set-intensity"
                  value={prefIntensity}
                  onChange={(event) => setPrefIntensity(event.target.value as InvictaIntensity)}
                  className={selectClass}
                >
                  {INVICTA_INTENSITIES.map((level) => (
                    <option key={level.id} value={level.id}>
                      {level.name} — {level.blurb}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="invicta-set-environment" className="text-sm font-medium text-neutral-900">
                  Default environment
                </label>
                <select
                  id="invicta-set-environment"
                  value={prefEnvironment}
                  onChange={(event) => setPrefEnvironment(event.target.value as InvictaEnvironmentId)}
                  className={selectClass}
                >
                  {INVICTA_ENVIRONMENTS.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <fieldset className="mt-3">
              <legend className="text-sm font-medium text-neutral-900">Favorite models</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {INVICTA_MODELS.map((model) => {
                  const active = prefFavorites.includes(model.id);
                  return (
                    <label
                      key={model.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 text-neutral-800'}`}
                    >
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={(event) =>
                          setPrefFavorites((current) =>
                            event.target.checked
                              ? [...current, model.id]
                              : current.filter((id) => id !== model.id),
                          )
                        }
                        className="sr-only"
                      />
                      ★ {model.name}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {prefsError && (
              <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                {prefsError}
              </p>
            )}
            {prefsNotice && (
              <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                {prefsNotice}
              </p>
            )}
            <button
              type="submit"
              disabled={savingPrefs}
              className="mt-3 rounded-lg bg-neutral-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {savingPrefs ? 'Saving…' : 'Save preferences'}
            </button>
          </form>
        )}

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-neutral-100 pt-4">
          <div>
            <p className="text-sm font-medium text-neutral-900">Voice responses</p>
            <p className="text-xs text-neutral-500">The crew speaks job updates aloud in the Studio.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={voiceOn}
            onClick={() => {
              const next = !voiceOn;
              setVoiceOn(next);
              setStudioVoiceMode(next ? 'voice' : 'text');
            }}
            className={`relative h-6 w-11 shrink-0 rounded-full transition ${voiceOn ? 'bg-neutral-900' : 'bg-neutral-300'}`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${voiceOn ? 'left-[1.375rem]' : 'left-0.5'}`}
            />
          </button>
        </div>
      </section>

      <GroupTitle>Your Invicta</GroupTitle>
      <InvictaMemorySettings />
      <InvictaPermissionsSettings />
      <InvictaVaultSettings />

      <GroupTitle>App</GroupTitle>
      <section className="mt-3 rounded-2xl border border-neutral-200 p-4 sm:p-5" aria-label="App">
        <div className="space-y-4">
          <div>
            <p className="text-sm font-medium text-neutral-900">Appearance</p>
            <p className="mt-0.5 text-sm text-neutral-600">Invicta&apos;s light premium theme — one designed look, on every screen.</p>
          </div>
          <div>
            <p className="text-sm font-medium text-neutral-900">Data controls</p>
            <p className="mt-0.5 text-sm text-neutral-600">
              Your code and data live in your own GitHub and Supabase accounts. Closing your Invicta account is
              permanent.
            </p>
            <Link href="/apps/invicta/delete-account" className="mt-1.5 inline-block text-sm font-semibold text-red-700 underline">
              Delete account
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

