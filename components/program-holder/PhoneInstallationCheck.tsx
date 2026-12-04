'use client';

import { useState } from 'react';

async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function PhoneInstallationCheck({ extension }: { extension: string }) {
  const [report, setReport] = useState('');
  const [checking, setChecking] = useState(false);
  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-black">This phone installation</h3>
      <p className="mt-1 text-sm">Check this device before changing subscriptions. This check does not place a call or prove ringing.</p>
      <button type="button" disabled={checking} className="mt-3 min-h-11 rounded-lg border px-4 font-bold" onClick={async () => {
        setChecking(true);
        try {
          const expectedScope = new URL('/phone/', location.origin).href;
          const registration = await navigator.serviceWorker.getRegistration(expectedScope);
          if (!registration || registration.scope !== expectedScope) {
            setReport('Dedicated phone worker absent. Existing subscriptions were preserved.');
            return;
          }
          const subscription = await registration.pushManager.getSubscription();
          const device = localStorage.getItem('elevate-program-holder-phone-device');
          const activeWorker = registration.active ? new URL(registration.active.scriptURL).pathname : 'none';
          setReport([
            `Checked: ${new Date().toISOString()}`,
            `Assigned extension: ${extension}`,
            `Standalone window: ${matchMedia('(display-mode: standalone)').matches ? 'yes' : 'no'}`,
            `Phone worker scope: ${registration.scope === expectedScope ? 'correct' : 'different application'}`,
            `Active worker: ${activeWorker}`,
            `Notification permission: ${Notification.permission}`,
            `Push subscription fingerprint: ${subscription ? await fingerprint(subscription.endpoint) : 'none'}`,
            `Asterisk device fingerprint: ${device ? await fingerprint('asterisk_' + device) : 'none'}`,
            'Device ownership and live registration require matching production readback. Audio and background ringing are unverified.',
          ].join('\n'));
        } catch {
          setReport('The installation check could not complete. Existing subscriptions were preserved.');
        } finally {
          setChecking(false);
        }
      }}>{checking ? 'Checking…' : 'Check this phone installation'}</button>
      {report && <pre role="status" className="mt-3 whitespace-pre-wrap break-all text-xs">{report}</pre>}
    </section>
  );
}
