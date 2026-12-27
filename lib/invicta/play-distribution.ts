/** Play is a separate consumption-only surface, not the web storefront. */
export const INVICTA_PLAY_PATH='/apps/invicta/play';
export const INVICTA_PLAY_PRIVACY_PATH=INVICTA_PLAY_PATH+'/privacy';
export const INVICTA_PLAY_DELETE_PATH=INVICTA_PLAY_PATH+'/delete-account';
export const INVICTA_PLAY_MANIFEST='/manifest-invicta-play.json';
export const INVICTA_PLAY_HEADER='x-invicta-distribution';
export const INVICTA_PLAY_HEADER_VALUE='google-play';
export function isInvictaPlayPath(path:string){return path===INVICTA_PLAY_PATH||path.startsWith(INVICTA_PLAY_PATH+'/')}
/** Post-approval Play actions (job review, re-run, job-finished push).
 * Prepared ahead of the Play review verdict (owner order, Dec 27, 2026)
 * but INERT until INVICTA_PLAY_ACTIONS is set to 'true' in the platform's
 * config stores on approval day. Default is OFF in every environment, and
 * with it off every function in this module behaves exactly as it did
 * before the actions existed — the submitted app's surface is unchanged. */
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
/** The only Play POST paths the post-approval actions add. Everything
 * else about the guard is untouched. */
export function isPlayActionPath(path:string):boolean{
  return path===INVICTA_PLAY_PUSH_SUBSCRIPTION_PATH||playRunActionFromPath(path)!==null;
}
export function isInvictaPlayRequest(headers:Pick<Headers,'get'>):boolean{
  if(headers.get(INVICTA_PLAY_HEADER)===INVICTA_PLAY_HEADER_VALUE)return true;
  try{
    const ref=new URL(headers.get('referer')??'');
    return ref.origin==='https://www.elevateforhumanity.org'&&isInvictaPlayPath(ref.pathname);
  }catch{return false}
}
/** Defense in depth for accidental Play navigation/API requests. This isn't
 * identity or security authorization: the dedicated UI and owned API never
 * generate purchase links or accept paid job instructions in the first place. */
export function isPlayCommerceOrPaidMutation(path:string,method:string,options?:{playActionsEnabled?:boolean}){
  // Post-approval actions only: with the flag on, the three run actions
  // and the push-subscription registration are permitted from the Play
  // surface. With it off (the default), this exception never fires and
  // the guard's verdicts are byte-for-byte the pre-actions behavior.
  if(options?.playActionsEnabled&&method==='POST'&&isPlayActionPath(path))return false;
  if(path==='/store'||path.startsWith('/store/')||path==='/checkout'||path.startsWith('/checkout/')||
    path==='/apps/invicta'||path==='/apps/invicta/studio'||path.startsWith('/apps/invicta/studio/'))return true;
  if(path==='/api/store'||path.startsWith('/api/store/')||path==='/api/apps/upgrade'||path.startsWith('/api/checkout/'))return true;
  return method!=='GET'&&method!=='HEAD'&&path.startsWith('/api/apps/invicta/')&&path!=='/api/apps/invicta/play';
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
