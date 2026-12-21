import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasCertifiedRepair, certifiedRepairSha } from '@/lib/ai/runtime/repair-certification.mjs';
import { certifiedRepairSha as certifiedRepairShaServer } from '@/lib/ai/runtime/repair-certification.server.mjs';
import { evidenceCheckpoint } from '@/lib/ai/runtime/completion-evidence-checkpoint.mjs';
import { certifiedVerificationFixture } from '../helpers/paris-certification-fixture';
const hosts=['https://admin.elevateforhumanity.org','https://app.elevateforhumanity.org','https://www.elevateforhumanity.org'];
const origins=(commit:string)=>hosts.map(origin=>({origin,commit,verified:true}));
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
      const verification=row.verification===null?null:{
        ...certifiedVerificationFixture({releaseSha:releaseSha??'',course:'courseExecution' in row.verification}),
        ...row.verification,acceptedReleaseSha:releaseSha,runtimeOrigins:origins(releaseSha??''),
      };
      expect(Boolean(hasCertifiedRepair({...row,verification}))).toBe(expected);
    });
  });
});

it('keeps historical status, test and runtime labels uncertified without the original proof receipts',()=>{
 const accepted='a'.repeat(40);
 const row={status:'verified',release_sha:accepted,verification:{
  tests:'passed',deployments:'passed',exactRuntimeSha:true,acceptedReleaseSha:accepted,
  runtimeVerifiedAt:'2026-12-01T22:00:00Z',runtimeOrigins:origins(accepted),
 }};
 const original=structuredClone(row);
 expect(certifiedRepairSha(row)).toBeNull();
 expect(certifiedRepairShaServer(row)).toBeNull();
 expect(row).toEqual(original);
});

it.each(['completionEvidence','releaseAcceptance','protectedMergeResult','pullRequest','ciEvidence','webDeploymentEvidence'])(
 'refuses a receipt missing %s without changing its original evidence',field=>{
  const row={status:'verified',release_sha:'a'.repeat(40),verification:certifiedVerificationFixture()};
  expect(certifiedRepairShaServer(row)).toBe(row.release_sha);
  delete (row.verification as Record<string,unknown>)[field];
  const original=structuredClone(row);
  expect(certifiedRepairSha(row)).toBeNull();
  expect(certifiedRepairShaServer(row)).toBeNull();
  expect(row).toEqual(original);
 });

it('binds certification to the original pull request, patch head and merge SHA',()=>{
 const row={status:'verified',release_sha:'a'.repeat(40),verification:certifiedVerificationFixture()};
 const v=row.verification;
 const original=structuredClone(row);
 expect(certifiedRepairShaServer(row)).toBe(row.release_sha);
 for(const verification of [
  {...v,pullRequest:{...v.pullRequest,headSha:'c'.repeat(40)}},
  {...v,pullRequest:{...v.pullRequest,number:v.pullRequest.number+1}},
  {...v,protectedMergeResult:{...v.protectedMergeResult,mergeCommitSha:'c'.repeat(40)}},
  {...v,completionEvidence:{...v.completionEvidence,sourceCommitSha:'c'.repeat(40)}},
 ]){
  expect(certifiedRepairSha({...row,verification})).toBeNull();
  expect(certifiedRepairShaServer({...row,verification})).toBeNull();
 }
 expect(row).toEqual(original);
});


it('certifies a separately verified successor without relabeling the original merge',()=>{
 const merge='a'.repeat(40),successor='b'.repeat(40);
 const row={status:'verified',release_sha:merge,verification:{...certifiedVerificationFixture({releaseSha:merge,sourceSha:'c'.repeat(40),acceptedSha:successor}),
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
  ...certifiedVerificationFixture({releaseSha:accepted}),webDeploymentEvidence,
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
        ...certifiedVerificationFixture({releaseSha:accepted}),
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
