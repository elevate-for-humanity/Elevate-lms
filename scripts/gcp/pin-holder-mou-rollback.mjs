import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verifyHolderWriter } from '../supabase/holder-mou-receipt-schema.mjs';

const project = 'elegant-racer-299721';
const region = 'us-central1';
const tag = 'holder-mou-rollback';

export async function pinHolderRollback(service, sha, run, request = fetch) {
  if (!['lms', 'marketing'].includes(service) || !/^[a-f0-9]{40}$/.test(sha)) throw Error('Invalid writer release');
  const name = 'elevate-' + service + '-migration';
  const flags = ['--project=' + project, '--region=' + region];
  const inspect = () => JSON.parse(run(['run','services','describe',name,...flags,'--format=json']));
  const serving = snapshot => {
    const live = (snapshot.status?.traffic ?? []).filter(entry => entry.percent > 0);
    if (live.length !== 1 || live[0].percent !== 100 || !live[0].revisionName?.startsWith(name + '-')) {
      throw Error('Holder writer requires one accepted revision serving all traffic');
    }
    return live[0].revisionName;
  };
  let snapshot = inspect();
  const revision = serving(snapshot);
  const canonical = service === 'lms' ? 'https://lms.elevateforhumanity.org' : 'https://www.elevateforhumanity.org';
  const current = await verifyHolderWriter(canonical, service, request, sha);
  if (current.revision !== revision) throw Error('Holder writer traffic and public identity disagree');
  let rollback = snapshot.status.traffic.find(entry => entry.tag === tag);
  if (!rollback) {
    run(['run','services','update-traffic',name,...flags,'--update-tags=' + tag + '=' + revision,'--quiet']);
    snapshot = inspect();
    if (serving(snapshot) !== revision) throw Error('Holder writer traffic changed during tagging');
    rollback = snapshot.status.traffic.find(entry => entry.tag === tag);
    if (rollback?.revisionName !== revision) throw Error('Holder rollback tag changed during creation');
  }
  const expectedHost = new RegExp('^https://' + tag + '---' + name + '-[a-z0-9.-]+\\.run\\.app$');
  if (!expectedHost.test(rollback?.url ?? '')) throw Error('Compatible holder rollback tag is unavailable');
  const pinned = await verifyHolderWriter(rollback.url, service, request);
  if (pinned.revision !== rollback.revisionName) throw Error('Holder rollback tag and running revision disagree');
  return rollback.url;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const service of ['lms','marketing']) {
    const url = await pinHolderRollback(service, process.env.RELEASE_PINNED_SHA??process.env.GITHUB_SHA,
      args => execFileSync('gcloud', args, {encoding:'utf8'}));
    appendFileSync(process.env.GITHUB_OUTPUT, service + '=' + url + '\n');
  }
}
