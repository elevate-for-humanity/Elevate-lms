import { Metadata } from 'next';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import Image from 'next/image';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Delete Your Invicta Account and Data',
  description:
    'How to request deletion of your Invicta account and data: the steps to request deletion, the data that is deleted, the records retained for tax and accounting, and the 30-day processing time. Invicta by Elevate for Humanity.',
};

export default function InvictaDeleteAccountPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="max-w-7xl mx-auto px-4 py-4">
        <Breadcrumbs
          items={[
            { label: 'Invicta', href: '/apps/invicta' },
            { label: 'Delete Account and Data' },
          ]}
        />
      </div>
      <div className="max-w-4xl mx-auto px-4">
        <div className="bg-white rounded-xl shadow-sm p-8 md:p-12">
          <div className="mb-5 flex items-center gap-4">
            <span className="inline-flex rounded-xl bg-black p-1.5">
              <Image
                src="/images/invicta/phoenix-mark.png"
                alt="Invicta — the golden phoenix"
                width={793}
                height={892}
                className="h-12 w-auto"
              />
            </span>
            <div className="inline-block px-3 py-1 bg-black text-amber-400 text-sm font-bold uppercase tracking-widest rounded-full">
              Invicta
            </div>
          </div>
          <h1 className="text-3xl font-bold text-slate-900 mb-2">
            Delete Your Invicta Account and Data
          </h1>
          <p className="text-slate-500 mb-8">Invicta by Elevate for Humanity</p>

          <p className="text-slate-700 mb-8">
            This page explains how to ask us to delete your Invicta account and the data
            connected to it, what is deleted, what we are required to keep, and how long
            deletion takes.
          </p>

          <section className="mb-8">
            <h2 className="text-xl font-bold text-slate-900 mb-3">How to request deletion</h2>
            <ol className="list-decimal pl-6 text-slate-700 space-y-3">
              <li>Sign in to your Invicta account so you can confirm the account is yours.</li>
              <li>
                Email a deletion request to{' '}
                <a href="mailto:info@elevateforhumanity.org" className="font-semibold underline">
                  info@elevateforhumanity.org
                </a>{' '}
                from the email address on your Invicta account, with the subject line{' '}
                <span className="font-semibold">&ldquo;Delete my Invicta account&rdquo;</span>.
              </li>
              <li>
                We verify the request came from the account holder, then delete the account and
                the data described below.
              </li>
            </ol>
            <p className="text-slate-700 mt-4">
              You do not have to delete your whole account to remove data. You may request
              deletion of some or all of your data without deleting your account, using the same
              email route — just name the data you want removed in your message.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-xl font-bold text-slate-900 mb-3">What is deleted</h2>
            <p className="text-slate-700 mb-4">
              When an account deletion is verified, we delete:
            </p>
            <ul className="list-disc pl-6 text-slate-700 space-y-2">
              <li>Your account: your name, email address, and sign-in credentials.</li>
              <li>Your studio projects and workspaces.</li>
              <li>The prompts and job content you submitted.</li>
              <li>Usage data associated with your account.</li>
            </ul>
            <p className="text-slate-700 mt-4">
              Resources held in your own connected accounts, such as your own GitHub
              repositories or Supabase projects, belong to you and are not deleted by us; you
              can revoke Invicta&rsquo;s access to them at any time from those services.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-xl font-bold text-slate-900 mb-3">What is kept, and why</h2>
            <p className="text-slate-700">
              Billing and transaction records are retained as required for tax and accounting
              obligations. Everything else connected to your account is deleted.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-xl font-bold text-slate-900 mb-3">How long deletion takes</h2>
            <p className="text-slate-700">
              Requests are processed and deletion is completed within 30 days of a verified
              request.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-xl font-bold text-slate-900 mb-3">Contact</h2>
            <p className="text-slate-700">
              Elevate for Humanity
              <br />
              Phone:{' '}
              <a href="tel:+13177607908" className="font-semibold underline">
                (317) 760-7908
              </a>
              <br />
              Email:{' '}
              <a href="mailto:info@elevateforhumanity.org" className="font-semibold underline">
                info@elevateforhumanity.org
              </a>
            </p>
            <p className="text-slate-700 mt-4">
              See also the{' '}
              <Link href="/apps/invicta" className="font-semibold underline">
                Invicta product page
              </Link>{' '}
              and the{' '}
              <Link href="/legal/invicta-user-agreement" className="font-semibold underline">
                Invicta User Agreement
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
