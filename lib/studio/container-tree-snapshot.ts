type GitResult = { exitCode: number; stdout?: string };

export class ContainerTreeSnapshotError extends Error {
  constructor(message: string, readonly status: 409 | 503) {
    super(message);
  }
}

const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

/** Read one checkout without starting synchronization or accepting a mixed-revision file list. */
export async function readContainerTreeSnapshot(runGit: (args: string[]) => Promise<GitResult>) {
  async function readIdentity() {
    const revision = await runGit(['rev-parse', '--verify', 'HEAD']);
    const branch = await runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const commitSha = revision.stdout?.trim() ?? '';
    const branchName = branch.stdout?.trim() ?? '';
    if (revision.exitCode !== 0 || branch.exitCode !== 0 || !shaPattern.test(commitSha) || !branchName) {
      throw new ContainerTreeSnapshotError(
        'No verified checkout is available. Use Sync container with main to connect it.',
        503,
      );
    }
    return { commitSha, branch: branchName };
  }

  try {
    const before = await readIdentity();
    const files = await runGit(['ls-files', '--cached', '--others', '--exclude-standard']);
    if (files.exitCode !== 0 || typeof files.stdout !== 'string') {
      throw new ContainerTreeSnapshotError('The repository file list could not be read.', 503);
    }
    const remote = await runGit([
      'ls-remote', '--exit-code', '--heads', 'origin', 'refs/heads/main',
    ]).catch(() => ({ exitCode: 1, stdout: '' }));
    const after = await readIdentity();
    if (before.commitSha !== after.commitSha || before.branch !== after.branch) {
      throw new ContainerTreeSnapshotError(
        'The checkout changed while files were loading. Refresh repository status.',
        409,
      );
    }
    const advertised = remote.exitCode === 0 ? remote.stdout?.trim().split(/\s+/)[0] ?? '' : '';
    return {
      ...after,
      files: files.stdout.split('\n'),
      remoteCommitSha: shaPattern.test(advertised) ? advertised : null,
    };
  } catch (error) {
    if (error instanceof ContainerTreeSnapshotError) throw error;
    throw new ContainerTreeSnapshotError(
      'The checkout could not be verified. Retry Refresh repository status or use Sync container with main.',
      503,
    );
  }
}
