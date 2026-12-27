/** Play is a separate surface from the web storefront: open for product
 * use, sealed against commerce (see the policy note below). */
export const INVICTA_PLAY_PATH='/apps/invicta/play';
export const INVICTA_PLAY_PRIVACY_PATH=INVICTA_PLAY_PATH+'/privacy';
export const INVICTA_PLAY_DELETE_PATH=INVICTA_PLAY_PATH+'/delete-account';
export const INVICTA_PLAY_MANIFEST='/manifest-invicta-play.json';
export const INVICTA_PLAY_HEADER='x-invicta-distribution';
export const INVICTA_PLAY_HEADER_VALUE='google-play';
export function isInvictaPlayPath(path:string){return path===INVICTA_PLAY_PATH||path.startsWith(INVICTA_PLAY_PATH+'/')}
/** Play surface policy (owner ruling, Dec 27, 2026, 06:10 ET): Google
 * Play regulates PAYMENT for digital goods — it does not prohibit
 * product USE. The Play surface is therefore open for real use by
 * signed-in customers (chat, jobs, studio, job review, notifications)
 * and sealed only against commerce: no purchase path exists in the app
 * at all, and no Play page links or steers to a web checkout. This
 * supersedes the earlier consumption-only guard, which conflated use
 * with payment. */
export const INVICTA_PLAY_RUN_ACTIONS=['approve','reject','rerun'] as const;
export type InvictaPlayRunAction=typeof INVICTA_PLAY_RUN_ACTIONS[number];
const PLAY_RUN_ACTION_PATTERN=/^\/api\/apps\/invicta\/play\/runs\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/(approve|reject|rerun)$/i;
export function playRunActionFromPath(path:string):InvictaPlayRunAction|null{
  const match=PLAY_RUN_ACTION_PATTERN.exec(path);
  return match?(match[1].toLowerCase() as InvictaPlayRunAction):null;
}
export const INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH='/api/apps/invicta/play/push-subscription';
export function isInvictaPlayRequest(headers:Pick<Headers,'get'>):boolean{
  if(headers.get(INVICTA_PLAY_HEADER)===INVICTA_PLAY_HEADER_VALUE)return true;
  try{
    const ref=new URL(headers.get('referer')??'');
    return ref.origin==='https://www.elevateforhumanity.org'&&isInvictaPlayPath(ref.pathname);
  }catch{return false}
}
/** Defense in depth for Play navigation/API requests reaching commerce.
 * This isn't identity or security authorization: the APIs behind the open
 * paths verify the signed-in customer themselves, exactly as on the web. */
/** Commerce paths stay sealed on the Play surface, without exception:
 * the store, checkout, upgrade, trial starts, and every API that sells
 * or starts a paid relationship. Everything else — chat, jobs, the
 * studio, account, and the Play action routes — is product USE and is
 * open to signed-in customers (owner ruling, Dec 27, 2026). `method` is
 * retained in the signature for call-site compatibility; commerce is
 * sealed for every method, because a purchase path that exists only for
 * GET is still a purchase path. */
export function isPlayCommerceOrPaidMutation(path:string,method:string){
  void method;
  if(path==='/store'||path.startsWith('/store/')||path==='/checkout'||path.startsWith('/checkout/'))return true;
  if(path==='/apps/invicta'||path==='/apps/invicta/start-trial'||path.startsWith('/apps/invicta/start-trial/'))return true;
  if(path==='/api/store'||path.startsWith('/api/store/')||path==='/api/apps/upgrade'||path.startsWith('/api/apps/upgrade/')||path.startsWith('/api/checkout/'))return true;
  if(path==='/api/apps/invicta/checkout'||path.startsWith('/api/apps/invicta/checkout/')||
    path==='/api/apps/invicta/start-trial'||path.startsWith('/api/apps/invicta/start-trial/'))return true;
  if(/^\/api\/apps\/invicta\/plugins\/[^/]+\/trial\/?$/.test(path))return true;
  return false;
}
export function buildPlaySignInUrl(appOrigin:string,siteOrigin:string,returnPath:string=INVICTA_PLAY_PATH){
  const target=new URL('/login',appOrigin);
  target.searchParams.set('redirect',new URL(returnPath===INVICTA_PLAY_DELETE_PATH?INVICTA_PLAY_DELETE_PATH:INVICTA_PLAY_PATH,siteOrigin).toString());
  return target.toString();
}
export function isExactPlayPostLoginReturn(url:URL,siteOrigin:string){
  return url.origin===new URL(siteOrigin).origin&&
    (url.pathname===INVICTA_PLAY_PATH||url.pathname===INVICTA_PLAY_DELETE_PATH)&&
    !url.search&&!url.hash&&!url.username&&!url.password;
}
