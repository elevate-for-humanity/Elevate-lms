import type {Metadata} from 'next';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {getVerifiedUser} from '@/lib/auth/resolve-session';
import {siteUrls} from '@/lib/utils/site-urls';
import {buildPlaySignInUrl,INVICTA_PLAY_DELETE_PATH,INVICTA_PLAY_PATH,INVICTA_PLAY_PRIVACY_PATH} from '@/lib/invicta/play-distribution';
import {PlayDeleteAccountForm} from '../PlayAccountActions';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Delete Invicta account and associated data',description:'Public instructions and verified account deletion request.',robots:{index:true,follow:true}};
export default async function PlayDeleteAccountPage(){
  const supabase=await createClient();const session=await getVerifiedUser(supabase);
  return <main className="mx-auto max-w-xl p-6"><h1 className="text-2xl font-bold">Delete your Invicta account and associated data</h1>
    <p className="mt-3">Requests are available here outside the app as well as inside the Android account tab. Sign in to submit a request for the verified account. A privacy officer will review and process the request, including account data, associated Invicta activity, and applicable legal retention needs.</p>
    {session.status==='verification_unavailable'?<p>Account verification is temporarily unavailable. Please try again.</p>:session.user?<PlayDeleteAccountForm/>:
      <Link className="my-4 inline-block rounded bg-black px-4 py-2 text-white" href={buildPlaySignInUrl(siteUrls.app,siteUrls.site,INVICTA_PLAY_DELETE_PATH)}>Sign in to request deletion</Link>}
    <p className="mt-3">If you cannot sign in, contact info@elevateforhumanity.org and request account deletion. Do not email passwords or payment information. We may need to verify your identity.</p>
    <p className="mt-3">Deletion is subject to applicable legal retention, security, billing and dispute requirements. Customer-owned GitHub and Supabase resources are not automatically deleted; you retain control of those accounts and can revoke Invicta access with the provider.</p>
    <nav className="mt-4 flex gap-4 text-sm"><Link className="underline" href={INVICTA_PLAY_PATH}>Back to Invicta</Link><Link className="underline" href={INVICTA_PLAY_PRIVACY_PATH}>Privacy</Link></nav>
  </main>
}
