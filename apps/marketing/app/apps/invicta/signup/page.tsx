import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { InvictaAuthForm } from '@/apps/marketing/components/invicta/InvictaAuthForm';

export const metadata: Metadata = {
  title: 'Create Your Invicta Account | Invicta',
  description:
    'Create your Invicta account — or sign in — inside Invicta itself, then start your free trial. No detour through any other product.',
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

/**
 * Invicta's own branded entry (Elizabeth's ruling, Dec 27, 2026): an
 * Invicta customer creates their account and signs in HERE, on an
 * Invicta page — never on the generic LMS Create Account / login
 * pages. The account underneath is the platform's one account (same
 * Supabase Auth, same profile), and the destination after entry is the
 * Invicta start-trial surface; only the face changed, never the
 * machinery.
 */
export default async function InvictaSignupPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; mode?: string }>;
}) {
  const params = await searchParams;
  const next = validateRedirect(params?.redirect ?? null, '/apps/invicta/start-trial');

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  if (verifiedSession.user) redirect(next);

  const initialMode = params?.mode === 'signin' ? 'signin' : 'signup';

  return (
    <main className="min-h-screen bg-white text-slate-950">
      <section className="border-b border-amber-100 bg-gradient-to-b from-amber-50 to-white px-4 py-12 text-center">
        <Image
          src="/images/invicta/invicta-logo-full.jpg"
          alt="Invicta — the golden phoenix above the name Invicta written in flames"
          width={1024}
          height={1024}
          priority
          className="mx-auto h-28 w-28 rounded-3xl object-cover shadow-xl shadow-amber-500/20 ring-1 ring-amber-500/40"
        />
        <p className="mt-5 text-sm font-black uppercase tracking-widest text-amber-700">
          Invicta — autonomous coding studio
        </p>
        <h1 className="mt-3 text-4xl font-black tracking-tight text-slate-950 sm:text-5xl">
          {initialMode === 'signin' ? 'Sign in to Invicta' : 'Start with Invicta'}
        </h1>
        <p className="mx-auto mt-5 max-w-2xl leading-7 text-slate-700">
          Create your account here — this is the only sign-up Invicta will ever ask you to
          fill in. Verify your email, accept the agreement on the next screen, and your free
          trial begins: the crew, the studio, and your first job, all inside Invicta.
        </p>
      </section>
      <section className="px-4 py-14">
        <InvictaAuthForm next={next} initialMode={initialMode} />
        <p className="mt-10 text-center text-sm text-slate-600">
          Just looking first?{' '}
          <Link href="/apps/invicta" className="font-black text-amber-700 hover:underline">
            Try the simulation — work a job with the crew, no account needed
          </Link>{' '}
          ·{' '}
          <Link href="/apps/invicta" className="font-black text-amber-700 hover:underline">
            See plans and what Invicta does
          </Link>
        </p>
      </section>
    </main>
  );
}
