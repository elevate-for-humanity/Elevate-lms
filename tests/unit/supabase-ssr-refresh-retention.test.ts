// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServerClient } from '@supabase/ssr';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { createBrowserAuthFetch } from '@/lib/supabase/browser-auth-fetch';
const origin='https://fixture.supabase.co',name='fixture-auth-token';
const user={id:'fixture-user',aud:'authenticated',role:'authenticated',email:'fixture@example.invalid',created_at:'2026-01-01T00:00:00Z'};
function jwt(exp:number){const encode=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url');return encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub:user.id,aud:'authenticated',role:'authenticated',exp})+'.fixture';}
afterEach(()=>vi.useRealTimers());
describe('real SSR cookie refresh',()=>{
 it.each([
  {adapter:false,status:429,retained:false},
  ...[408,429,500,502,503,504,507].map(status=>({adapter:true,status,retained:true})),
  ...[400,401].map(status=>({adapter:true,status,retained:false})),
 ])('adapter=$adapter HTTP$status retains=$retained',async({adapter,status,retained})=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-24T00:00:00Z'));
  const expires_at=Math.floor(Date.now()/1000)+3600;
  const serialized='base64-'+Buffer.from(JSON.stringify({access_token:jwt(expires_at),refresh_token:'fixture-original',expires_at,token_type:'bearer',user})).toString('base64url');
  const jar=new Map([[name,serialized],['unrelated','preserve']]);
  const writes:Array<{name:string;value:string;options?:{maxAge?:number}}>=[];
  let upstreamStatus=status;
  const upstream=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
   const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
   expect(url.origin).toBe(origin);
   if(url.pathname==='/auth/v1/user')return Response.json(user);
   expect(url.pathname).toBe('/auth/v1/token');expect(url.searchParams.get('grant_type')).toBe('refresh_token');expect(init?.method).toBe('POST');
   if(upstreamStatus===429)return Response.json({code:'over_request_rate_limit',msg:'Rate limited'},{status:429,headers:{'retry-after':'60'}});
   if(upstreamStatus===400||upstreamStatus===401)return Response.json({code:'refresh_token_not_found',msg:'Invalid Refresh Token: Refresh Token Not Found'},{status:upstreamStatus});
   if(upstreamStatus!==200)return Response.json({code:'temporarily_unavailable',msg:'Try again'},{status:upstreamStatus,headers:{'retry-after':'60'}});
   return Response.json({access_token:jwt(Math.floor(Date.now()/1000)+3600),refresh_token:'fixture-next',token_type:'bearer',expires_in:3600,user});
  });
  const client=createServerClient(origin,'fixture-public-key',{cookieOptions:{name},global:{fetch:adapter?createBrowserAuthFetch(origin,{fetchImpl:upstream}):upstream},cookies:{
   getAll:()=>[...jar].map(([name,value])=>({name,value})),
   setAll:cookies=>{writes.push(...cookies);for(const c of cookies){if(c.options.maxAge===0||c.value==='')jar.delete(c.name);else jar.set(c.name,c.value);}}
  }});
  await client.auth.initialize();vi.setSystemTime(new Date('2026-10-24T02:00:00Z'));
  const pending=client.auth.getSession();await vi.advanceTimersByTimeAsync(35_000);const result=await pending;
  expect(result.error).toBeTruthy();expect(isAuthRetryableFetchError(result.error)).toBe(retained);expect(upstream).toHaveBeenCalledTimes(1);expect(jar.get('unrelated')).toBe('preserve');
  const authWrites=writes.filter(w=>w.name===name);
  if(!retained){expect(jar.has(name)).toBe(false);expect(authWrites.some(w=>w.options?.maxAge===0)).toBe(true);return;}
  expect(jar.get(name)).toBe(serialized);expect(authWrites).toHaveLength(0);
  upstreamStatus=200;await vi.advanceTimersByTimeAsync(61_000);
  const recovered=await client.auth.getSession();expect(recovered.error).toBeNull();expect(recovered.data.session?.refresh_token).toBe('fixture-next');
  const persisted=JSON.parse(Buffer.from(jar.get(name)!.slice(7),'base64url').toString());expect(persisted.refresh_token).toBe('fixture-next');expect(upstream).toHaveBeenCalledTimes(2);
  const verified=await client.auth.getUser();expect(verified.error).toBeNull();expect(verified.data.user?.id).toBe(user.id);expect(upstream).toHaveBeenCalledTimes(3);
 });
});

describe('unexpired SSR session identity verification', () => {
 it.each([408, 429, 500, 502, 503, 504, 507, 401])('validates the user with Supabase after HTTP %i', async status => {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const serialized = 'base64-' + Buffer.from(JSON.stringify({
    access_token: jwt(expiresAt), refresh_token: 'fixture-original',
    expires_at: expiresAt, token_type: 'bearer', user,
  })).toString('base64url');
  const writes = vi.fn();
  let upstreamStatus = status;
  const upstream = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    expect(url.href).toBe(origin + '/auth/v1/user');
    expect(init?.method).toBe('GET');
    if (upstreamStatus === 200) return Response.json(user);
    return Response.json({ code: upstreamStatus === 401 ? 'bad_jwt' : 'temporarily_unavailable', msg: 'Verification failed' }, { status: upstreamStatus });
  });
  const client = createServerClient(origin, 'fixture-public-key', {
    cookieOptions: { name },
    global: { fetch: createBrowserAuthFetch(origin, { fetchImpl: upstream }) },
    cookies: { getAll: () => [{ name, value: serialized }], setAll: writes },
  });
  const blocked = await client.auth.getUser();
  expect(blocked.data.user).toBeNull();
  expect(blocked.error).toBeTruthy();
  expect(isAuthRetryableFetchError(blocked.error)).toBe(status !== 401);
  if (status === 401) return;
  expect(writes).not.toHaveBeenCalled();
  upstreamStatus = 200;
  const recovered = await client.auth.getUser();
  expect(recovered.error).toBeNull();
  expect(recovered.data.user?.id).toBe(user.id);
  expect(upstream).toHaveBeenCalledTimes(2);
 });
});
