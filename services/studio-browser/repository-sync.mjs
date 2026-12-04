import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

/** Fetch commits and trees without historical media blobs; preserve local edits. */
export async function syncWorkspaceRepository({ root, repoUrl, branch = 'main' }) {
  if (!repoUrl) throw new Error('repository_not_configured');
  await fs.mkdir(root, { recursive: true });
  const run = args => execute('git', args, {
    cwd: root, timeout: 120000, maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const exists = await fs.stat(path.join(root, '.git')).then(() => true, () => false);
  if (!exists) {
    if ((await fs.readdir(root)).length) throw new Error('workspace_not_empty');
    await run(['clone', '--filter=blob:none', '--depth', '1', '--branch', branch, repoUrl, '.']);
  } else {
    // A restored workspace may belong to another project. Never certify or
    // update that checkout as the requested repository, or rewrite its remote.
    const { stdout: origin } = await run(['remote', 'get-url', 'origin']);
    if (origin.trim() !== repoUrl) throw new Error('repository_origin_mismatch');
    // An unchanged remote is a read-only operation. Rewriting Git config and
    // FETCH_HEAD on every reconnect forces a full durable workspace upload.
    const { stdout: advertised } = await run(['ls-remote', '--exit-code', '--heads', 'origin', 'refs/heads/' + branch]);
    const [remoteSha, remoteRef] = advertised.trim().split(/\s+/);
    const localSha = await run(['rev-parse', '--verify', 'HEAD']).then(result => result.stdout.trim(), () => '');
    const localBranch = await run(['symbolic-ref', '--quiet', '--short', 'HEAD']).then(result => result.stdout.trim(), () => '');
    if (/^[a-f0-9]{40,64}$/.test(remoteSha || '') && remoteRef === 'refs/heads/' + branch &&
        localSha === remoteSha && localBranch === branch)
      return { ok: true, branch, sha: remoteSha, changed: false };
    const configure = async (key, value) => {
      let current;
      try { current = (await run(['config', '--get', key])).stdout.trim(); }
      catch (error) { if (error.code !== 1) throw error; }
      if (current !== value) await run(['config', key, value]);
    };
    // Mark the existing remote as a partial clone so checkout lazily retrieves
    // only required blobs. Never fetch a full history of retired video assets.
    await configure('remote.origin.promisor', 'true');
    await configure('remote.origin.partialclonefilter', 'blob:none');
    await run(['fetch', '--filter=blob:none', '--no-tags', 'origin', branch, '--prune']);
    await run(['checkout', branch]);
    // Merge exactly the fetched revision. A second pull would fetch it again
    // without the blob filter. Fast-forward checks preserve divergent work.
    await run(['merge', '--ff-only', 'FETCH_HEAD']);
  }
  const { stdout } = await run(['rev-parse', 'HEAD']);
  return { ok: true, branch, sha: stdout.trim(), changed: true };
}

/** Report checkout and durable persistence separately. Neither phase is replayed on error. */
export async function synchronizeWorkspaceWithCheckpoint({ checkout, checkpoint, log }) {
  let result;
  try {
    result = await checkout();
    if (!result?.ok || !/^[a-f0-9]{40,64}$/.test(result.sha || '')) {
      throw Error('repository_checkout_unverified');
    }
  } catch (error) {
    const blocked = ['workspace_not_empty', 'repository_origin_mismatch'].includes(error?.message);
    const code = blocked ? error.message : 'repository_checkout_failed';
    log({ event: 'workspace_repository_sync_failed', stage: 'checkout', code });
    return {
      status: blocked ? 409 : 502,
      payload: {
        ok: false, stage: 'checkout', error: code, retryable: false,
        message: blocked
          ? 'The checkout does not match the requested repository. Existing workspace files were preserved.'
          : 'The repository checkout was not verified. Inspect the current workspace before retrying.',
      },
    };
  }

  let saved;
  try {
    saved = await checkpoint();
  } catch {
    const code = 'repository_checkpoint_failed';
    log({ event: 'workspace_repository_sync_failed', stage: 'checkpoint', code });
    return {
      status: 503,
      payload: {
        ok: false, stage: 'checkpoint', error: code, retryable: false,
        checkoutCompleted: true, checkoutSha: result.sha,
        message: 'Checkout completed, but its recovery checkpoint could not be saved. Inspect the workspace before attempting another sync.',
      },
    };
  }
  return {
    status: 200,
    payload: { ...result, checkoutCompleted: true, checkpoint: saved?.persistent ? 'saved' : 'not_configured' },
  };
}
