import { google, PROJECT } from './runtime-config.mjs';
const service = 'elevate-marketing-migration';
const region = 'us-central1';
const publicRoot = 'https://www.elevateforhumanity.org';
export async function requireMarketingReader({sha, read = args => JSON.parse(google([...args, '--project='+PROJECT, '--format=json'])), request=fetch}={}) {
  if (!/^[a-f0-9]{40}$/.test(sha || '')) throw Error('MARKETING_READER_SOURCE_REQUIRED');
  const describe = () => read(['run','services','describe',service,'--region='+region]);
  const before = describe();
  const traffic = (before.status?.traffic || []).filter(row => Number(row.percent)>0);
  if (traffic.length !== 1 || traffic[0].percent !== 100 || !new RegExp('^'+service+'-[a-z0-9-]+$').test(traffic[0].revisionName || '')) throw Error('MARKETING_READER_NOT_READY');
  const revision = traffic[0].revisionName;
  const metadata = read(['run','revisions','describe',revision,'--region='+region]);
  if (!/@sha256:[a-f0-9]{64}$/.test(metadata.spec?.containers?.[0]?.image || '')) throw Error('MARKETING_READER_NOT_READY');
  const serviceUrl = before.status?.url;
  if (!serviceUrl || new URL(serviceUrl).protocol !== 'https:' || !new URL(serviceUrl).hostname.endsWith('.run.app')) throw Error('MARKETING_READER_NOT_READY');
  for (const root of [serviceUrl, publicRoot]) {
    for (const endpoint of ['/api/health', '/api/ready']) {
      let response, state;
      try {
        response = await request(root+endpoint+'?reader='+sha,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
        state = response.ok ? await response.json() : null;
      } catch { throw Error('MARKETING_READER_NOT_READY'); }
      if (!state || state.service !== 'marketing' || (state.commitSha || state.commit || state.sha) !== sha || state.ready !== true ||
        (endpoint === '/api/health' && (state.healthy !== true || state.revision !== revision || state.configuration?.ok !== true || state.dependencies?.supabase?.ok !== true))) throw Error('MARKETING_READER_NOT_READY');
    }
  }
  const after = (describe().status?.traffic || []).filter(row => Number(row.percent)>0);
  if (after.length !== 1 || after[0].revisionName !== revision || after[0].percent !== 100) throw Error('MARKETING_READER_NOT_READY');
  return {verified:true,commit:sha,revision,traffic:100};
}
// Controller only: never wait while holding the shared runtime deployment lock.
export async function waitForMarketingReader({assertCurrentMain = async()=>{}, ...options}, {attempts=240,intervalMs=15000,pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}) {
  for (let attempt=1;attempt<=attempts;attempt++) {
    await assertCurrentMain();
    try {
      const result = await requireMarketingReader(options);
      await assertCurrentMain();
      return result;
    }
    catch (error) {
      if (error.message !== 'MARKETING_READER_NOT_READY') throw error;
      await assertCurrentMain();
      if (attempt === attempts) throw Error('MARKETING_READER_TIMEOUT');
      await pause(intervalMs);
    }
  }
}
