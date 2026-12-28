import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const registry = 'us-central1-docker.pkg.dev/elegant-racer-299721/elevate/marketing';
const local = 'elevate-marketing';
const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;

// Only exact local Marketing release references with evidence of a published
// registry digest. Never remove the current release, another service's images,
// unknown tags, containers, volumes, or any remote registry objects.
export function recoverPublishedMarketingImages(currentSha, docker) {
  if (!shaPattern.test(currentSha)) throw new Error('Invalid current release SHA');
  const entries = docker(['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}'])
    .trim().split(/\r?\n/);
  const refs = new Set(entries);
  const removed = [];
  for (const remoteRef of refs) {
    if (!remoteRef.startsWith(registry + ':')) continue;
    const sha = remoteRef.slice(registry.length + 1);
    if (!shaPattern.test(sha) || sha === currentSha) continue;
    const id = docker(['image', 'inspect', '--format', '{{.Id}}', remoteRef]).trim();
    if (!digestPattern.test(id)) continue;
    const digests = JSON.parse(docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', remoteRef]));
    if (!Array.isArray(digests) || !digests.some(d =>
      typeof d === 'string' && d.startsWith(registry + '@') &&
      digestPattern.test(d.slice(registry.length + 1)))) continue;
    if (docker(['ps', '-aq', '--filter', 'ancestor=' + id]).trim()) continue;
    const localRef = local + ':' + sha;
    if (refs.has(localRef)) {
      const localId = docker(['image', 'inspect', '--format', '{{.Id}}', localRef]).trim();
      if (localId !== id) continue;
      docker(['image', 'rm', localRef]);
      removed.push(localRef);
    }
    docker(['image', 'rm', remoteRef]);
    removed.push(remoteRef);
  }
  return removed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.RUNNER_NAME !== 'elevate-marketing-release-runner') {
    throw new Error('Refusing storage maintenance outside the dedicated Marketing runner');
  }
  const docker = args => execFileSync('docker', args, {encoding:'utf8', stdio:['ignore','pipe','inherit']});
  const removed = recoverPublishedMarketingImages(process.env.RELEASE_PINNED_SHA??process.env.GITHUB_SHA ?? '', docker);
  console.log(JSON.stringify({removedLocalMarketingTags: removed}));
}
