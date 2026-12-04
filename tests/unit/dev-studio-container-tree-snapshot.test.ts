import { describe, expect, it } from 'vitest';
import { readContainerTreeSnapshot } from '../../lib/studio/container-tree-snapshot';

const rev = 'a'.repeat(40);

describe('Dev Studio repository tree readback', () => {
  const ok = (stdout: string) => ({ exitCode: 0, stdout });

  it('distinguishes a verified empty checkout from a failed or mutated read', async () => {
    const commands: string[] = [];
    const snapshot = await readContainerTreeSnapshot(async ([command, option]) => {
      commands.push(command);
      if (command === 'ls-files') return ok('');
      return ok(command === 'ls-remote' || option === '--verify' ? rev : 'main');
    });
    expect(snapshot).toEqual({ branch: 'main', commitSha: rev, remoteCommitSha: rev, files: [''] });
    expect(commands).toEqual(['rev-parse', 'rev-parse', 'ls-files', 'ls-remote', 'rev-parse', 'rev-parse']);
  });

  it('does not accept files from an earlier head when the checkout changes mid-read', async () => {
    let captured = false;
    await expect(
      readContainerTreeSnapshot(async ([command, option]) => {
        if (command === 'ls-files') {
          captured = true;
          return ok('file-from-old-revision');
        }
        if (command === 'ls-remote') return ok(rev);
        return ok(option === '--verify' ? (captured ? 'b'.repeat(40) : rev) : 'main');
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('rejects a missing checkout and does not run a sync or file listing automatically', async () => {
    const commands: string[] = [];
    await expect(readContainerTreeSnapshot(async ([command]) => {
      commands.push(command);
      return { exitCode: 1, stdout: '' };
    })).rejects.toMatchObject({ status: 503 });
    expect(commands.every(command => command === 'rev-parse')).toBe(true);
  });

  it('keeps a local tree when only the remote revision is unavailable', async () => {
    const snapshot = await readContainerTreeSnapshot(async ([command, option]) => {
      if (command === 'ls-remote') throw Error('private remote failure');
      return ok(command === 'ls-files' ? 'app.ts' : option === '--verify' ? rev : 'main');
    });
    expect(snapshot).toEqual({ branch: 'main', commitSha: rev, remoteCommitSha: null, files: ['app.ts'] });
  });
});
