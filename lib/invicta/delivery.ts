/**
 * Invicta job delivery — the staged-delivery record a completed general
 * job leaves on its run row (lib/invicta/customer-general-executor.ts,
 * GeneralResult): the customer's own repository, the run-specific
 * branch, the commit, and every staged file with its blob SHA. The
 * executor verifies the delivery by readback before recording it, and
 * its receipt is explicit about what it does NOT verify (tests,
 * deployment, merge-readiness) — this module carries those flags
 * through untouched so a surface can show the delivery exactly as
 * proven, never dressed up.
 *
 * Pure and shape-strict: anything that is not a complete staged
 * delivery (a workspace-verification proof, a candidate result, a
 * partial record) parses to null and renders nothing.
 */

export interface InvictaDeliveryFile {
  path: string;
  blobSha: string;
}

export interface InvictaDelivery {
  repo: string;
  branch: string;
  commit: string;
  baseSha: string;
  files: InvictaDeliveryFile[];
  /** The executor's own verification scope, carried verbatim. */
  testsVerified: boolean;
  deploymentVerified: boolean;
  readyToMerge: boolean;
}

const HEX40 = /^[a-f0-9]{40}$/;
const REPO_SHAPE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseInvictaDelivery(result: unknown): InvictaDelivery | null {
  if (!isRecord(result)) return null;
  if (result.status !== 'general_staged') return null;
  const { repo, branch, commit, baseSha, files } = result;
  if (typeof repo !== 'string' || !REPO_SHAPE.test(repo)) return null;
  if (typeof branch !== 'string' || branch.trim() === '' || /\s/.test(branch)) return null;
  if (typeof commit !== 'string' || !HEX40.test(commit)) return null;
  if (typeof baseSha !== 'string' || !HEX40.test(baseSha)) return null;
  if (!Array.isArray(files) || files.length === 0) return null;
  const parsedFiles: InvictaDeliveryFile[] = [];
  for (const file of files) {
    if (!isRecord(file)) return null;
    if (typeof file.path !== 'string' || file.path.trim() === '') return null;
    if (typeof file.blobSha !== 'string' || !HEX40.test(file.blobSha)) return null;
    parsedFiles.push({ path: file.path, blobSha: file.blobSha });
  }
  return {
    repo,
    branch,
    commit,
    baseSha,
    files: parsedFiles,
    testsVerified: result.testsVerified === true,
    deploymentVerified: result.deploymentVerified === true,
    readyToMerge: result.readyToMerge === true,
  };
}

/** The staged branch in the customer's own GitHub repository. */
export function invictaDeliveryBranchUrl(delivery: InvictaDelivery): string {
  return `https://github.com/${delivery.repo}/tree/${delivery.branch}`;
}

/** The delivery commit in the customer's own GitHub repository. */
export function invictaDeliveryCommitUrl(delivery: InvictaDelivery): string {
  return `https://github.com/${delivery.repo}/commit/${delivery.commit}`;
}
