import { describe, expect, it } from 'vitest';
import { hasCertifiedRepair, certifiedRepairSha, pendingRepairOutcome } from '@/lib/ai/runtime/repair-certification.mjs';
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
      const verification={...row.verification,acceptedReleaseSha:releaseSha,runtimeOrigins:origins(releaseSha??'')};
      expect(Boolean(hasCertifiedRepair({...row,verification}))).toBe(expected);
    });
  });
});


it('certifies a separately verified successor without relabeling the original merge',()=>{
 const merge='a'.repeat(40),successor='b'.repeat(40);
 const row={status:'verified',release_sha:merge,verification:{tests:'passed',deployments:'passed',exactRuntimeSha:true,
  runtimeVerifiedAt:'2026-12-01T22:00:00Z',acceptedReleaseSha:successor,runtimeOrigins:origins(successor),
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
  runtimeVerifiedAt:'2026-12-01T22:00:00Z',runtimeOrigins:origins(accepted),webDeploymentEvidence,
 }});
 expect(certifiedRepairSha(make(web))).toBe(accepted);
 expect(certifiedRepairSha(make({...web,sha:'b'.repeat(40)}))).toBe(null);
 expect(certifiedRepairSha(make({...web,productionJobIds:[1,2,3,4]}))).toBe(null);
 expect(certifiedRepairSha(make({...web,components:[...web.components.slice(0,2),web.components[0]]}))).toBe(null);
});

it('keeps the original Business Administration video repair pending after a verified deployment', () => {
  const sha = 'a'.repeat(40);
  const proof = {
    id: 'a7e8d23d-3a47-49c3-9f5f-0067deb7cd2e',
    status: 'verified',
    source_job_id: null,
    release_sha: sha,
    verification: {
      tests: 'passed', deployments: 'passed', exactRuntimeSha: true,
      runtimeVerifiedAt: '2026-12-07T13:00:00Z', acceptedReleaseSha: sha, runtimeOrigins: origins(sha),
    },
  };
  const unrelated = { ...proof, id: 'another-repair' };
  expect(pendingRepairOutcome(unrelated)).toBeNull();
  expect(certifiedRepairSha(unrelated)).toBe(sha);
  expect(pendingRepairOutcome(proof)).toMatchObject({state: 'pending', reason: expect.stringContaining('queue')});
  expect(certifiedRepairSha(proof)).toBeNull();
  expect(hasCertifiedRepair({
    ...proof,
    verification: {
      ...proof.verification,
      courseExecution: { state: 'passed' },
      originalOutcome: { state: 'passed', claimed: 1, qualityGatePassed: true },
    },
  })).toBe(false);
});
