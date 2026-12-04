'use client';
import { useEffect } from 'react';
import { PwaInstallButton } from './PwaInstallButton';

export function PhoneInstallFlow() {
  useEffect(() => {
    const openPhone = () => location.assign('/phone/dial-pad');
    window.addEventListener('appinstalled', openPhone);
    return () => window.removeEventListener('appinstalled', openPhone);
  }, []);
  return (
    <div className="mt-6 space-y-4">
      <PwaInstallButton standaloneIsInstallationEvidence={false} label="Install Phone" installedLabel="Installation confirmed" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-blue-700 px-6 py-3 font-bold text-white" />
      <p className="text-sm text-slate-600">Confirm Elevate Phone in the Android prompt. After confirmation, your signed-in phone opens and connects to your assigned extension automatically.</p>
      <a href="/phone/dial-pad" className="inline-flex min-h-11 items-center rounded-xl border px-4 font-bold">Open Phone</a>
      <p className="text-sm text-slate-600">Verify the Phone icon appears on your device and opens its own dial pad. Calling and locked-screen ringing require separate tests.</p>
    </div>
  );
}
