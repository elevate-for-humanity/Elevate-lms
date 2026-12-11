import { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Breadcrumbs } from '@/components/ui/Breadcrumbs';
import { SecureIdentityVerificationForm, type IdentityPrefillFields } from '@/components/verification/SecureIdentityVerificationForm';
import { hasSSNOnFile } from '@/lib/security/secure-identity';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  robots: { index: false },
  title: 'Verify Your Identity | Student Onboarding',
};

export const dynamic = 'force-dynamic';

export default async function VerifyIdentityPage() {
  const sessionClient = await createClient();
  const verifiedSession = await getVerifiedUser(sessionClient);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/onboarding/learner/verify-identity');

  const supabase = await requireAdminClient();
  const [{ data: idDocs }, { data: providerVerification }, { data: profile }, ssnOnFile] = await Promise.all([
    supabase
      .from('documents')
      .select('id, status, verification_status, created_at, metadata')
      .eq('user_id', user.id)
      .eq('document_type', 'photo_id')
      .order('created_at', { ascending: false }),
    supabase
      .from('id_verifications')
      .select('id,status,provider,created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('profiles')
      .select('first_name, last_name, date_of_birth, address, city, state, zip')
      .eq('id', user.id)
      .maybeSingle(),
    hasSSNOnFile(user.id),
  ]);

  // Prefill from what the application already collected (profile + the ID
  // details carried on the identity documents) so the form never re-asks
  // from zero. The SSN itself is never prefilled.
  const idMetadata = (idDocs ?? []).find((doc: any) => doc.metadata?.id_type)?.metadata ?? {};
  const prefill: IdentityPrefillFields = {
    ...(profile?.first_name ? { firstName: profile.first_name } : {}),
    ...(profile?.last_name ? { lastName: profile.last_name } : {}),
    ...(profile?.date_of_birth ? { dateOfBirth: String(profile.date_of_birth).slice(0, 10) } : {}),
    ...(profile?.address ? { streetAddress: profile.address } : {}),
    ...(profile?.city ? { city: profile.city } : {}),
    ...(profile?.state ? { state: profile.state } : {}),
    ...(profile?.zip ? { zipCode: profile.zip } : {}),
    ...(idMetadata.id_type ? { idType: idMetadata.id_type } : {}),
    ...(idMetadata.issuing_state ? { idState: idMetadata.issuing_state } : {}),
    ...(idMetadata.expiration_date ? { idExpiration: idMetadata.expiration_date } : {}),
  };

  const documents = idDocs ?? [];
  const providerVerified = ['approved', 'verified'].includes(String(providerVerification?.status || '').toLowerCase());
  const approvedParts = new Set(
    documents
      .filter((doc) => ['approved', 'verified'].includes(String(doc.verification_status || doc.status || '').toLowerCase()))
      .map((doc: any) => String(doc.metadata?.identity_part || '').toLowerCase())
      .filter(Boolean),
  );
  const documentPackageVerified = approvedParts.has('front') && approvedParts.has('selfie') &&
    (approvedParts.has('back') || documents.some((doc: any) => String(doc.metadata?.id_type || '').toLowerCase() === 'passport'));
  const isVerified = ssnOnFile && (providerVerified || documentPackageVerified);
  const isPending = providerVerification?.status === 'processing' || (
    ssnOnFile &&
    documents.some((doc) =>
      ['pending', 'pending_review', 'submitted', 'under_review'].includes(
        String(doc.verification_status || doc.status || '').toLowerCase(),
      ),
    ));

  return (
    <div className="min-h-screen bg-white text-slate-950">
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-3">
          <Breadcrumbs
            items={[
              { label: 'Onboarding', href: '/onboarding/learner' },
              { label: 'Verify Identity' },
            ]}
          />
        </div>
      </div>

      <div className="mx-auto max-w-4xl px-4 py-8">
        <Link
          href="/onboarding/learner"
          className="mb-6 inline-flex items-center gap-1 text-sm font-bold text-brand-blue-700 hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Onboarding
        </Link>

        <p className="text-sm font-extrabold uppercase tracking-[0.14em] text-brand-red-700">
          Secure enrollment step
        </p>
        <h1 className="mt-2 text-3xl font-black text-slate-950">Verify your identity</h1>
        <p className="mt-3 max-w-3xl text-base leading-7 text-slate-700">
          We ask every student to complete identity verification. It is tracked separately and will not hold up your enrollment or course access. Complete your
          Social Security number verification and upload a clear government-issued photo ID plus a
          current selfie. These records are handled separately from the general application.
        </p>

        {isVerified ? (
          <div className="mt-8 rounded-xl border border-emerald-300 bg-emerald-50 p-6">
            <h2 className="text-xl font-black text-emerald-950">Identity verification complete</h2>
            <p className="mt-2 text-sm leading-6 text-emerald-900">
              Your secure SSN record and government ID verification are on file.
            </p>
            <Link
              href="/onboarding/learner"
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-emerald-700 px-5 py-2.5 font-bold text-white hover:bg-emerald-800"
            >
              Continue onboarding
            </Link>
          </div>
        ) : providerVerified ? (
          <div className="mt-8">
            <SecureIdentityVerificationForm providerVerified initialFields={prefill} />
          </div>
        ) : isPending ? (
          <div className="mt-8 rounded-xl border border-amber-300 bg-amber-50 p-6">
            <h2 className="text-xl font-black text-amber-950">Identity review pending</h2>
            <p className="mt-2 text-sm leading-6 text-amber-900">
              Your SSN verification is on file and your government ID documents are waiting for
              authorized staff review. You can continue other onboarding steps while the review is
              pending.
            </p>
            <Link
              href="/onboarding/learner"
              className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-slate-950 px-5 py-2.5 font-bold text-white hover:bg-slate-800"
            >
              Continue onboarding
            </Link>
          </div>
        ) : (
          <div className="mt-8 space-y-6">
            <section className="rounded-xl border border-blue-200 bg-blue-50 p-6">
              <h2 className="text-xl font-black text-blue-950">Secure document review</h2>
              <p className="mt-2 text-sm leading-6 text-blue-900">
                Submit your ID and selfie securely for authorized staff review. Your verification remains pending until that review is complete.
              </p>
              <div className="mt-6"><SecureIdentityVerificationForm initialFields={prefill} /></div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
