import Link from 'next/link';
import Image from 'next/image';
import type { Metadata } from 'next';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const metadata: Metadata = {
  manifest: '/manifest-community.json',
  alternates: { canonical: `${PLATFORM_DEFAULTS.siteUrl}/community` },
  title: 'Join the Elevate Community',
  description:
    'Connect with learners, training businesses, host shops, and employers. Share your work, learn together, and find your next opportunity.',
};
export default function Page() {
  return (
    <main className="bg-white text-slate-950">
      <section className="overflow-hidden bg-slate-950 text-white">
        <div className="relative aspect-video">
          <Image
            src="/images/partners/salon-saloon/team-sign.webp"
            alt="Salon Saloon team in the Elevate network"
            fill
            priority
            sizes="100vw"
            className="object-cover object-top"
          />
        </div>
        <div className="mx-auto max-w-6xl px-5 py-8 sm:py-10">
          <p className="text-sm font-black uppercase tracking-widest text-cyan-200">
            Your people. Your progress. Your next opportunity.
          </p>
          <h1 className="mt-4 max-w-3xl text-4xl font-black sm:text-6xl">
            Build something together.
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-8">
            The Elevate community connects students, apprentices, Host Shops, Program Holders, and
            employers. Share your work, ask questions, and build relationships around your training
            and business.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="https://app.elevateforhumanity.org/signup?next=%2Fcommunity"
              className="inline-flex min-h-12 items-center rounded-xl bg-cyan-300 px-6 py-3 font-black text-slate-950"
            >
              Create your account
            </Link>
            <Link
              href="https://app.elevateforhumanity.org/community"
              className="inline-flex min-h-12 items-center rounded-xl border border-white px-6 py-3 font-black"
            >
              Sign in to community
            </Link>
          </div>
        </div>
      </section>
      <section className="mx-auto max-w-6xl px-5 py-12">
        <h2 className="text-3xl font-black">Find your network. Make your first introduction.</h2>
        <ol className="mt-6 grid gap-5 sm:grid-cols-3">
          {[
            [
              '1. Sign in',
              'Use your existing Elevate account, or create one. Host Shop and Program Holder operating access depends on your approved business record.',
            ],
            [
              '2. Open Groups',
              'Choose the network connected to your program or business. Select Join when available; if you already belong, open the group.',
            ],
            [
              '3. Share and connect',
              'Post an introduction, portfolio photos or videos, and business contact details. Reply to discussions and use member messaging when available.',
            ],
          ].map(([title, body]) => (
            <li key={title} className="rounded-2xl border border-slate-200 bg-cyan-50 p-5">
              <h3 className="text-xl font-black">{title}</h3>
              <p className="mt-3 text-sm leading-7">{body}</p>
            </li>
          ))}
        </ol>
        <p className="mt-6 max-w-3xl text-sm leading-7 text-slate-600">
          Verify your email to continue to the community. If you already have an account, select
          Sign in to community. Posts and attachments stay inside the authenticated community.
          An approved public business profile can help
          visitors discover your services; uploading a community post does not automatically publish
          it to Google.
        </p>
        <div className="mt-6 flex flex-wrap gap-5">
          <Link href="/barber-beauty-network" className="font-black text-blue-800 underline">
            Barber &amp; Beauty Network
          </Link>
          <Link href="/partners/host-shops" className="font-black text-blue-800 underline">
            Explore real shop portfolios
          </Link>
          <Link href="/business-network" className="font-black text-blue-800 underline">
            Business network
          </Link>
        </div>
      </section>
    </main>
  );
}
