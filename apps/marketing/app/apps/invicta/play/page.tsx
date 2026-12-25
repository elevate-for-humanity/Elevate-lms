import type {Metadata} from 'next';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {getVerifiedUser} from '@/lib/auth/resolve-session';
import {siteUrls} from '@/lib/utils/site-urls';
import {buildPlaySignInUrl,INVICTA_PLAY_MANIFEST} from '@/lib/invicta/play-distribution';
import {PlayConsumptionApp} from './PlayConsumptionApp';
import {PlayPrivacyLinks} from './PlayAccountActions';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Invicta Android',description:'Access an existing Invicta account and workspace activity.',manifest:INVICTA_PLAY_MANIFEST,robots:{index:false,follow:false},
icons:{icon:[{url:'/icons/invicta/icon-192.png',sizes:'192x192',type:'image/png'}],apple:[{url:'/icons/invicta/apple-touch-icon.png',sizes:'180x180',type:'image/png'}]}};
export default async function PlayInvictaPage(){
  const supabase=await createClient();const session=await getVerifiedUser(supabase);
  if(session.status==='verification_unavailable')return <main className="p-6"><h1>Invicta</h1><p>Sign-in verification is temporarily unavailable. Refresh to retry.</p><PlayPrivacyLinks/></main>;
  if(!session.user)return <main className="mx-auto max-w-xl p-6"><h1 className="text-2xl font-bold">Invicta Android</h1>
    <p className="mt-2">Access your existing account and workspace activity.</p>
    <Link className="my-4 inline-block rounded bg-black px-4 py-2 text-white" href={buildPlaySignInUrl(siteUrls.app,siteUrls.site)}>Sign in</Link>
    <PlayPrivacyLinks/>
  </main>;
  return <PlayConsumptionApp email={session.user.email??'Signed in'}/>;
}
