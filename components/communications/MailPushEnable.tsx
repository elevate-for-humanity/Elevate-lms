'use client';

import { useEffect, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { PWA_APPLICATIONS } from '@/lib/pwa/registry';

/**
 * Elevate Mail push enable (shell audit M1). Registers the mail-scoped
 * service worker (/sw-mail.js, scope /mail/) and saves the subscription
 * from inside /mail so the server stamps it app='mail' — mail alerts then
 * land on this app, not on Admin/Phone workers.
 */
export function MailPushEnable() {
  const [state, setState] = useState<'checking' | 'off' | 'on' | 'unsupported' | 'busy'>(
    'checking',
  );
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        if (active) setState('unsupported');
        return;
      }
      const registration = await navigator.serviceWorker
        .getRegistration(PWA_APPLICATIONS.mail.scope)
        .catch(() => undefined);
      const subscription = await registration?.pushManager.getSubscription().catch(() => null);
      if (active) setState(subscription && Notification.permission === 'granted' ? 'on' : 'off');
    })();
    return () => {
      active = false;
    };
  }, []);

  async function enable() {
    setState('busy');
    setMessage('');
    try {
      const preferences = await fetch('/api/notifications/preferences', { cache: 'no-store' });
      const data = await preferences.json().catch(() => null);
      const publicKey = data?.pushConfigured ? String(data.publicKey || '') : '';
      if (!publicKey) throw new Error('Background push is not configured on the server.');
      const permission = await Notification.requestPermission();
      if (permission !== 'granted')
        throw new Error('Notifications were not allowed. Change this in your browser or device settings.');
      const registration = await navigator.serviceWorker.register(
        PWA_APPLICATIONS.mail.workerPath,
        { scope: PWA_APPLICATIONS.mail.scope, updateViaCache: 'none' },
      );
      await navigator.serviceWorker.ready;
      const bytes = Uint8Array.from(
        atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')),
        (c) => c.charCodeAt(0),
      );
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: bytes,
        }));
      const response = await fetch('/api/notifications/device', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
      const receipt = await response.json().catch(() => null);
      if (!response.ok || receipt?.success !== true)
        throw new Error('Mail alerts are not registered on the server. Retry to finish setup.');
      setState('on');
      setMessage('Mail alerts are on for this device.');
    } catch (error) {
      setState('off');
      setMessage(error instanceof Error ? error.message : 'Notification setup failed.');
    }
  }

  if (state === 'unsupported' || state === 'checking') return null;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        disabled={state === 'busy' || state === 'on'}
        onClick={enable}
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-black text-slate-800 disabled:opacity-70"
      >
        {state === 'on' ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
        {state === 'on' ? 'Mail alerts on' : state === 'busy' ? 'Turning on…' : 'Turn on mail alerts'}
      </button>
      {message ? <span className="text-xs font-semibold text-slate-600">{message}</span> : null}
    </span>
  );
}
