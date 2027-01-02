import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ParisSupervisionPanel from '@/components/admin/ParisSupervisionPanel';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('rejects a successful HTTP response with an unrelated payload without crashing the panel', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ builds: [], acquisitions: [] }),
  }));
  render(<ParisSupervisionPanel />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid PARIS supervision response.');
  expect(screen.queryByText(/recent execution observations/)).not.toBeInTheDocument();
});

it('shows observations from a complete, well-formed supervision response', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      observedAt: '2026-10-23T18:00:00Z',
      events: [{
        id: 'event-1', operation: 'build', status: 'failed',
        created_at: '2026-10-23T17:59:00Z', next_action: 'Inspect the failed job',
      }],
      courses: [],
    }),
  }));
  render(<ParisSupervisionPanel />);
  expect(await screen.findByText(/1 recent execution observations; 1 failure or approval observations/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

function showRepair(receipt:Record<string,unknown>,limit:number|'Infinity'|null=3) {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({
    ok:true,
    json:async()=>({
      observedAt:'2026-12-02T06:00:00Z',events:[],courses:[],
      codeRepair:{available:true,policy:{enabled:true,max_daily_repairs:limit},repairs:[{
        id:'repair-1',status:'verified',source_job_id:null,release_sha:null,
        workflow_run_id:46734410924,error_code:null,...receipt,
      }]},
    }),
  }));
  render(<ParisSupervisionPanel />);
}

it('distinguishes an uncertified historical closeout while preserving its execution evidence',async()=>{
  showRepair({verification:{auditCloseout:{verifiedRepair:false,disposition:'historical_incident_recovered'}}});
  expect(await screen.findByText('Historical closeout · not certified')).toBeInTheDocument();
  expect(screen.getByText(/This closeout did not certify a repair/)).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Execution log'})).toHaveAttribute('href','https://github.com/elevate-for-humanity/Elevate-lms/actions/runs/46734410924');
  expect(screen.queryByText('Certified repair receipt')).not.toBeInTheDocument();
});

it('does not certify a recorded verified status that has no acceptance receipt',async()=>{
  showRepair({verification:null});
  expect(await screen.findByText('Recorded verified · acceptance unverified')).toBeInTheDocument();
  expect(screen.queryByText('Certified repair receipt')).not.toBeInTheDocument();
});

const acceptedEvidence={tests:'passed',deployments:'passed',exactRuntimeSha:true,runtimeVerifiedAt:'2026-12-02T05:00:00Z',
  acceptedReleaseSha:'a'.repeat(40),runtimeOrigins:['admin','app','www'].map(subdomain=>({origin:'https://'+subdomain+'.elevateforhumanity.org',commit:'a'.repeat(40),verified:true})),
  // The shared reader now requires the complete certification receipt:
  // PR/merge binding, exact-commit CI, native web deployment evidence,
  // the browser/accessibility acceptance receipts, and completed
  // completion evidence whose source matches the PR head.
  pullRequest:{number:3210,headSha:'b'.repeat(40)},
  protectedMergeResult:{merged:true,mergeCommitSha:'a'.repeat(40),headSha:'b'.repeat(40),prNumber:3210},
  ciEvidence:{runId:48061261511,sha:'a'.repeat(40),workflow:'ci.yml',conclusion:'success'},
  webDeploymentEvidence:{sha:'a'.repeat(40),parentRunId:23,productionJobIds:[1,2,3,4,5],
    components:['admin','lms','marketing'].map((component,index)=>({component,jobIds:[1,2,3,4].map(n=>10*index+n)}))},
  releaseAcceptance:[
    {workflow:'e2e-desktop-chrome.yml',sha:'a'.repeat(40),runId:24,attempt:1,jobIds:[1,2,3,4,5,6,7,8,9]},
    {workflow:'accessibility-monitor.yml',sha:'a'.repeat(40),runId:25,attempt:1,jobIds:[9]}],
  completionEvidence:{complete:true,sourceCommitSha:'b'.repeat(40)}};

it('recognizes a certified receipt only with the shared test, deployment and runtime evidence',async()=>{
  showRepair({serverCertified:true,release_sha:'a'.repeat(40),verification:acceptedEvidence});
  expect(await screen.findByText('Certified repair receipt')).toBeInTheDocument();
  expect(screen.queryByText('Historical closeout · not certified')).not.toBeInTheDocument();
});

it.each([false, undefined])('refuses a plausible receipt when server confirmation is %s',async(serverCertified)=>{
  showRepair({serverCertified,release_sha:'a'.repeat(40),verification:{
    ...acceptedEvidence,completionEvidence:{complete:true,checkpoint:'altered'},
  }});
  expect(await screen.findByText('Recorded verified · acceptance unverified')).toBeInTheDocument();
  expect(screen.queryByText('Certified repair receipt')).not.toBeInTheDocument();
});

it('keeps a source-linked course repair uncertified until its correlated course passes',async()=>{
  showRepair({serverCertified:true,source_job_id:'course-job',release_sha:'a'.repeat(40),verification:{...acceptedEvidence,courseExecution:{state:'pending'}}});
  expect(await screen.findByText('Recorded verified · acceptance unverified')).toBeInTheDocument();
});

it('does not override an explicit historical non-certification with contradictory receipt fields',async()=>{
  showRepair({serverCertified:true,release_sha:'a'.repeat(40),verification:{...acceptedEvidence,auditCloseout:{verifiedRepair:false}}});
  expect(await screen.findByText('Historical closeout · not certified')).toBeInTheDocument();
  expect(screen.queryByText('Certified repair receipt')).not.toBeInTheDocument();
});

it.each([3,0,null,'Infinity'] as const)('does not claim unlimited automatic repairs from a policy limit of %s',async(limit)=>{
  showRepair({status:'blocked',error_code:'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED'},limit);
  expect(await screen.findByText('Enabled · One repair at a time.')).toBeInTheDocument();
  expect(screen.getByText('blocked')).toBeInTheDocument();
  expect(screen.queryByText(/Unlimited automatic repairs/)).not.toBeInTheDocument();
});
