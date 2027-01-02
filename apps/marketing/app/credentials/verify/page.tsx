import { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Verify a Credential | Elevate for Humanity',
  description:
    'Employers and partners: verify an Elevate for Humanity credential instantly using the verification ID printed on the credential.',
  robots: { index: false, follow: true },
};

/**
 * Employer-facing credential lookup entry point. The verification ID printed
 * on a credential (or encoded in its QR code) resolves to the public record
 * at /credentials/verify/<id>. This page is only the doorway: it forwards a
 * submitted ID to the record page, which reads the real credential record.
 */
export default async function CredentialVerifyLookupPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (trimmed) {
    redirect(`/credentials/verify/${encodeURIComponent(trimmed)}`);
  }

  return (
    <main className="min-h-screen bg-slate-50 py-12">
      <div className="mx-auto max-w-2xl px-4">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 p-8 text-center">
            <ShieldCheck className="mx-auto mb-4 h-12 w-12 text-brand-blue-700" />
            <h1 className="text-3xl font-bold text-slate-950">Verify a credential</h1>
            <p className="mt-2 text-slate-600">
              Enter the verification ID printed on the credential or certificate. You will see the
              credential name, who earned it, when it was issued, and whether it is still valid.
            </p>
          </div>
          <form action="/credentials/verify" method="get" className="space-y-4 p-8">
            <label htmlFor="code" className="block text-sm font-semibold text-slate-900">
              Verification ID
            </label>
            <input
              id="code"
              name="code"
              type="text"
              required
              autoComplete="off"
              placeholder="e.g. XXXX-XXXX-XXXX"
              className="w-full rounded-lg border border-slate-300 px-4 py-3 font-mono text-sm text-slate-900 focus:border-brand-blue-600 focus:outline-none"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Verify credential
            </button>
            <p className="text-sm text-slate-500">
              If the ID is not found, the record does not exist or the ID was entered incorrectly —
              double-check the ID on the credential and try again.
            </p>
          </form>
        </section>
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <h2 className="text-xl font-bold text-slate-950">EPA Certified Technician Directory</h2>
          <p className="mt-2 text-slate-600">
            Looking for an EPA Section 608 certified technician? Browse the directory of certified
            technicians.
          </p>
          <Link
            href="/credentials/epa"
            className="mt-4 inline-flex rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
          >
            Browse the EPA Technician Directory
          </Link>
        </section>
      </div>
    </main>
  );
}
