/** Play is a separate consumption-only surface, not the web storefront. */
export const INVICTA_PLAY_PATH='/apps/invicta/play';
export const INVICTA_PLAY_PRIVACY_PATH=INVICTA_PLAY_PATH+'/privacy';
export const INVICTA_PLAY_DELETE_PATH=INVICTA_PLAY_PATH+'/delete-account';
export const INVICTA_PLAY_MANIFEST='/manifest-invicta-play.json';
export const INVICTA_PLAY_HEADER='x-invicta-distribution';
export const INVICTA_PLAY_HEADER_VALUE='google-play';
export function isInvictaPlayPath(path:string){return path===INVICTA_PLAY_PATH||path.startsWith(INVICTA_PLAY_PATH+'/')}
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
export function isPlayCommerceOrPaidMutation(path:string,method:string){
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
