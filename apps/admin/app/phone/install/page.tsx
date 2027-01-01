import type { Metadata } from 'next';
import Image from 'next/image';
import { PhoneInstallFlow } from '@/components/pwa/PhoneInstallFlow';

export const metadata: Metadata = {
  title: 'Install Elevate Phone',
  description: 'Install Elevate Phone for your assigned business extension.',
  robots: { index: false, follow: false },
};

export default function PhoneInstallPage() {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12 text-slate-950">
      <section className="mx-auto max-w-xl rounded-3xl border bg-white p-6 shadow-sm sm:p-10">
        <Image src="/icon-phone-192.png" alt="Elevate Phone app icon" width={96} height={96} unoptimized />
        <h1 className="mt-5 text-3xl font-black">Install Elevate Phone</h1>
        <p className="mt-3 font-bold">Contact Elevate Support for assistance with your phone setup.</p>
        <p className="mt-2 text-slate-700">Your separate Phone app for calls, texts and voicemail. Your existing account and extension stay connected.</p>
        <PhoneInstallFlow />
      </section>
    </main>
  );
}
