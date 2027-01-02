import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasCertifiedRepair, certifiedRepairSha } from '@/lib/ai/runtime/repair-certification.mjs';
import { certifiedRepairSha as certifiedRepairShaServer } from '@/lib/ai/runtime/repair-certification.server.mjs';
import { evidenceCheckpoint } from '@/lib/ai/runtime/completion-evidence-checkpoint.mjs';
const hosts=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org'];
const origins=(commit:string)=>hosts.map(origin=>({origin,commit,verified:true}));
/** The complete certification receipt the shared reader now requires on
 * every certified row (execution-lease contract): sealed completion
 * evidence, the protected-merge receipt bound to the PR, exact-commit CI,
 * the native web deployment evidence, and the exact browser/accessibility
 * release-acceptance receipts. Keyed to the row's accepted SHA; the merge
 * receipt stays bound to the row's own release_sha. */
const fullReceipt=(accepted:string,mergeCommitSha:string,headSha='b'.repeat(40))=>({
  pullRequest:{number:3210,headSha},
  protectedMergeResult:{merged:true,mergeCommitSha,headSha,prNumber:3210},
  ciEvidence:{runId:48061261511,sha:accepted,workflow:'ci.yml',conclusion:'success'},
  webDeploymentEvidence:{sha:accepted,parentRunId:23,productionJobIds:[1,2,3,4,5],
    components:['admin','lms','marketing'].map((component,index)=>({component,jobIds:[1,2,3,4].map(n=>10*index+n)}))},
  releaseAcceptance:[
    {workflow:'e2e-desktop-chrome.yml',sha:accepted,runId:24,attempt:1,jobIds:[1,2,3,4,5,6,7,8,9]},
    {workflow:'accessibility-monitor.yml',sha:accepted,runId:25,attempt:1,jobIds:[9]},
  ],
  completionEvidence:{complete:true,sourceCommitSha:headSha},
});
describe('PARIS shared certification receipt', () => {
  const cases = [
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    true
  ],
  [
    {
      "status": "blocked",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": null,
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "release-sha",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": null
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "failed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "pending",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": false,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "invalid"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      },
      "source_job_id": "source"
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z",
        "courseExecution": {
          "state": "passed"
        }
      },
      "source_job_id": "source"
    },
    true
  ]
] as const;
  cases.forEach(([row, expected], index) => {
    it('case ' + index, () => {
      const releaseSha=row.release_sha;
      // Every case carries the complete certification receipt (keyed to a
      // valid accepted SHA); the case's own fields then override it, so a
      // negative case fails for its stated reason alone. A null
      // verification stays null.
      const receiptSha=/^[a-f0-9]{40}$/.test(releaseSha??'')?releaseSha:'a'.repeat(40);
      const verification=row.verification==null?row.verification
        :{...fullReceipt(receiptSha,receiptSha),...row.verification,acceptedReleaseSha:releaseSha,runtimeOrigins:origins(releaseSha??'')};
      expect(Boolean(hasCertifiedRepair({...row,verification}))).toBe(expected);
    });
  });
});


it('certifies a separately verified successor without relabeling the original merge',()=>{
 const merge='a'.repeat(40),successor='b'.repeat(40);
 const row={status:'verified',release_sha:merge,verification:{tests:'passed',deployments:'passed',exactRuntimeSha:true,
  runtimeVerifiedAt:'2026-12-01T22:00:00Z',acceptedReleaseSha:successor,runtimeOrigins:origins(successor),
  // The receipt is keyed to the accepted successor SHA, while the merge
  // receipt itself stays bound to the original merge commit.
  ...fullReceipt(successor,merge,'c'.repeat(40)),
  releaseReconciliation:{state:'validated-newer-target',currentMainSha:successor,immutableReleaseSha:merge,independentlyValidated:true}}};
 expect(certifiedRepairSha(row)).toBe(successor);
 expect(certifiedRepairSha({...row,verification:{...row.verification,acceptedReleaseSha:merge}})).toBe(null);
 expect(certifiedRepairSha({...row,verification:{...row.verification,runtimeOrigins:origins(merge)}})).toBe(null);
 expect(certifiedRepairSha({...row,verification:{...row.verification,releaseReconciliation:undefined}})).toBe(null);
 expect(certifiedRepairSha({...row,verification:{...row.verification,acceptedReleaseSha:undefined}})).toBe(null);
});

it('never certifies a native release receipt from the wrong cutover SHA or incomplete production jobs',()=>{
 const accepted='a'.repeat(40);
 const web={sha:accepted,parentRunId:12,productionJobIds:[10,11,12,13,14],
  components:['admin','lms','marketing'].map(component=>({component,jobIds:[1,2,3,4]}))};
 const make=(webDeploymentEvidence:unknown)=>({status:'verified',release_sha:accepted,verification:{
  tests:'passed',deployments:'passed',exactRuntimeSha:true,acceptedReleaseSha:accepted,
  runtimeVerifiedAt:'2026-12-01T22:00:00Z',runtimeOrigins:origins(accepted),
  ...fullReceipt(accepted,accepted),webDeploymentEvidence,
 }});
 expect(certifiedRepairSha(make(web))).toBe(accepted);
 expect(certifiedRepairSha(make({...web,sha:'b'.repeat(40)}))).toBe(null);
 expect(certifiedRepairSha(make({...web,productionJobIds:[1,2,3,4]}))).toBe(null);
 expect(certifiedRepairSha(make({...web,components:[...web.components.slice(0,2),web.components[0]]}))).toBe(null);
});

describe('certification reader split — the client bundle boundary', () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');
  const importSpecifiers = (source: string) =>
    [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

  it('the core reader imports neither node:crypto nor the checkpoint chain', () => {
    const specifiers = importSpecifiers(read('lib/ai/runtime/repair-certification.mjs'));
    expect(specifiers.some((s) => s.startsWith('node:'))).toBe(false);
    expect(specifiers.some((s) => s.includes('completion-evidence'))).toBe(false);
  });

  it('node:crypto lives only in the server-only checkpoint module', () => {
    expect(read('lib/ai/runtime/completion-evidence-checkpoint.mjs')).toContain("from 'node:crypto'");
    const server = importSpecifiers(read('lib/ai/runtime/repair-certification.server.mjs'));
    expect(server).toContain('./completion-evidence-checkpoint.mjs');
    expect(server).toContain('./repair-certification.mjs');
  });

  it('the supervision panel reads through the client-safe core only', () => {
    const specifiers = importSpecifiers(read('components/admin/ParisSupervisionPanel.tsx'));
    expect(specifiers).toContain('@/lib/ai/runtime/repair-certification.mjs');
    expect(specifiers.some((s) => s.includes('repair-certification.server'))).toBe(false);
    expect(specifiers.some((s) => s.includes('completion-evidence'))).toBe(false);
  });

  it('every server call site reads through the server module', () => {
    for (const rel of [
      'apps/admin/app/api/paris/supervision/route.ts',
      'lib/ai/runtime/code-repair.ts',
      'lib/ai/runtime/repair-release-link.mjs',
      'lib/control-plane/workflow-repairs.ts',
      'lib/devstudio/os/task-runner.ts',
      'lib/devstudio/paris-ledger-deletion-guard.mjs',
      'lib/devstudio/repair-dashboard.ts',
    ]) {
      expect(importSpecifiers(read(rel)).some((s) => s.endsWith('repair-certification.server.mjs')), rel).toBe(true);
    }
  });

  it('the server reader seals the guarantee: valid checkpoint certifies, tampered evidence does not', () => {
    const accepted = 'a'.repeat(40);
    const evidence = {
      complete: true,
      sourceCommitSha: 'b'.repeat(40),
      pullRequest: { number: 3210, mergeCommitSha: accepted, via: 'pull-request' },
      ciRun: { runId: 1, sha: accepted, conclusion: 'success' },
      productionCommit: accepted,
      liveVerification: { kind: 'runtime-verification', passed: true },
    };
    const row = {
      status: 'verified', release_sha: accepted,
      verification: {
        tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
        runtimeVerifiedAt: '2026-12-01T22:00:00Z', acceptedReleaseSha: accepted,
        runtimeOrigins: origins(accepted),
        ...fullReceipt(accepted, accepted, 'b'.repeat(40)),
        completionEvidence: { ...evidence, checkpoint: evidenceCheckpoint(evidence) },
      },
    };
    // Untampered: core and server readers agree.
    expect(certifiedRepairSha(row)).toBe(accepted);
    expect(certifiedRepairShaServer(row)).toBe(accepted);
    // Evidence edited after evaluation: the checkpoint no longer seals
    // it, and the server reader — the read that counts — refuses.
    const tampered = {
      ...row,
      verification: {
        ...row.verification,
        completionEvidence: { ...evidence, productionCommit: 'c'.repeat(40), checkpoint: evidenceCheckpoint(evidence) },
      },
    };
    expect(certifiedRepairShaServer(tampered)).toBe(null);
  });
});
