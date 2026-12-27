/** Play is a separate surface from the web storefront: sealed against
 * commerce always, and — until Google decides on the submitted app —
 * dark for the product-use openings too (see the policy note below). */
export const INVICTA_PLAY_PATH='/apps/invicta/play';
export const INVICTA_PLAY_PRIVACY_PATH=INVICTA_PLAY_PATH+'/privacy';
export const INVICTA_PLAY_DELETE_PATH=INVICTA_PLAY_PATH+'/delete-account';
export const INVICTA_PLAY_MANIFEST='/manifest-invicta-play.json';
export const INVICTA_PLAY_HEADER='x-invicta-distribution';
export const INVICTA_PLAY_HEADER_VALUE='google-play';
export function isInvictaPlayPath(path:string){return path===INVICTA_PLAY_PATH||path.startsWith(INVICTA_PLAY_PATH+'/')}
/** Play actions switch (owner rulings, Dec 27, 2026): the product-use
 * openings for the Play surface (chat, jobs, studio, job review, re-run,
 * job-finished push) were built under the 06:10 ET unblock ruling, then
 * re-gated under the 06:16 ET ruling — "Hold the opening until Google
 * decides, then ship it as the next version." INVICTA_PLAY_ACTIONS is
 * that switch: default OFF in every environment, set to 'true' in the
 * platform's config stores only on approval day. With it off, every
 * verdict in this module is exactly the submitted app's behavior —
 * the consumption-only surface Google is reviewing. Commerce is NOT
 * behind this switch: the commerce seal below applies in both states,
 * because Google's payments rule regulates payment in every version.
 *
 * Amendment (owner ruling, Dec 27, 2026, 06:12 ET): ONE purchase path
 * is sanctioned inside the app — Google Play Billing subscriptions for
 * the three Invicta plans (lib/invicta/play-billing.ts). Play's own
 * register is not the web storefront: the carve-out below names the
 * exact billing endpoint, and that endpoint grants nothing until the
 * purchase is verified server-side against Google's API. Every other
 * commerce path — the store, web checkout, upgrades, trial starts,
 * steering links — stays sealed exactly as before. The billing lane
 * composed the purchase UI (the Plans tab) under this same switch; the
 * endpoint itself stands apart from the seal by their design, with
 * server-side verification as its control. */
export const INVICTA_PLAY_ACTIONS_ENV='INVICTA_PLAY_ACTIONS';
export function playActionsEnabled(value?:string|null):boolean{
  const resolved=value??(typeof process!=='undefined'?process.env?.[INVICTA_PLAY_ACTIONS_ENV]:undefined);
  return resolved==='true'||resolved==='1';
}
export const INVICTA_PLAY_RUN_ACTIONS=['approve','reject','rerun'] as const;
export type InvictaPlayRunAction=typeof INVICTA_PLAY_RUN_ACTIONS[number];
const PLAY_RUN_ACTION_PATTERN=/^\/api\/apps\/invicta\/play\/runs\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/(approve|reject|rerun)$/i;
export function playRunActionFromPath(path:string):InvictaPlayRunAction|null{
  const match=PLAY_RUN_ACTION_PATTERN.exec(path);
  return match?(match[1].toLowerCase() as InvictaPlayRunAction):null;
}
export const INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH='/api/apps/invicta/play/push-subscription';
/** The Play action POST paths (run review / re-run / push registration). */
export function isPlayActionPath(path:string):boolean{
  return path===INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH||playRunActionFromPath(path)!==null;
}
/** The product-use openings the Dec 27 unblock introduced — the exact
 * set whose guard verdicts changed that day: the Studio pages, and every
 * non-GET Invicta API except the Play endpoint itself (jobs, chat, the
 * action routes, ideas, goals). Behind INVICTA_PLAY_ACTIONS these stay
 * blocked; with the switch on they are open to signed-in customers.
 * Paths the pre-unblock guard already allowed (GET APIs, the Play
 * endpoint's own POST, the Play pages) are NOT openings and stay
 * reachable in both states — the submitted app depends on them. */
export function isPlayUsageOpening(path:string,method:string):boolean{
  if(path==='/apps/invicta/studio'||path.startsWith('/apps/invicta/studio/'))return true;
  return method!=='GET'&&method!=='HEAD'&&path.startsWith('/api/apps/invicta/')&&path!=='/api/apps/invicta/play';
}
/** The one sanctioned in-app purchase endpoint (Play Billing, owner
 * ruling Dec 27, 2026, 06:12 ET): the client posts a Google purchase
 * token here; the server verifies it against Google before anything is
 * granted. Exact path only — no subpath inherits this carve-out. */
export const INVICTA_PLAY_BILLING_PATH='/api/apps/invicta/play/billing';
export function isPlayBillingPath(path:string){return path===INVICTA_PLAY_BILLING_PATH}
export function isInvictaPlayRequest(headers:Pick<Headers,'get'>):boolean{
  if(headers.get(INVICTA_PLAY_HEADER)===INVICTA_PLAY_HEADER_VALUE)return true;
  try{
    const ref=new URL(headers.get('referer')??'');
    return ref.origin==='https://www.elevateforhumanity.org'&&isInvictaPlayPath(ref.pathname);
  }catch{return false}
}
/** Defense in depth for Play navigation/API requests reaching commerce
 * or — while INVICTA_PLAY_ACTIONS is off — the gated product-use
 * openings. This isn't identity or security authorization: the APIs
 * behind the open paths verify the signed-in customer themselves,
 * exactly as on the web. */
/** Commerce paths stay sealed on the Play surface, without exception and
 * in both switch states: the store, checkout, upgrade, trial starts, and
 * every API that sells or starts a paid relationship. The product-use
 * openings (see isPlayUsageOpening) are blocked too until
 * INVICTA_PLAY_ACTIONS is on. `method` is retained in the signature for
 * call-site compatibility; commerce is sealed for every method, because
 * a purchase path that exists only for GET is still a purchase path. */
export function isPlayCommerceOrPaidMutation(path:string,method:string,options?:{playActionsEnabled?:boolean}){
  // Play Billing carve-out (owner ruling, Dec 27, 2026, 06:12 ET): the
  // exact billing endpoint is Google's register, not the web store —
  // it is never commerce under this guard, in either switch state. It
  // stands apart from the sealed list below on purpose, so a future
  // broadening of the sealed commerce patterns cannot silently swallow
  // it; the endpoint's own server-side verification is the control
  // that decides grants.
  if(isPlayBillingPath(path))return false;
  if(path==='/store'||path.startsWith('/store/')||path==='/checkout'||path.startsWith('/checkout/'))return true;
  if(path==='/apps/invicta'||path==='/apps/invicta/start-trial'||path.startsWith('/apps/invicta/start-trial/'))return true;
  if(path==='/api/store'||path.startsWith('/api/store/')||path==='/api/apps/upgrade'||path.startsWith('/api/apps/upgrade/')||path.startsWith('/api/checkout/'))return true;
  if(path==='/api/apps/invicta/checkout'||path.startsWith('/api/apps/invicta/checkout/')||
    path==='/api/apps/invicta/start-trial'||path.startsWith('/api/apps/invicta/start-trial/'))return true;
  if(/^\/api\/apps\/invicta\/plugins\/[^/]+\/trial\/?$/.test(path))return true;
  const actionsEnabled=options?.playActionsEnabled??playActionsEnabled();
  if(!actionsEnabled&&isPlayUsageOpening(path,method))return true;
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
