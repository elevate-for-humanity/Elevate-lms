import test from 'node:test';
import assert from 'node:assert/strict';
import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import {verifyReleaseMarkerWitness} from './release-marker-origin.mjs';
import {markerWitnessFixture} from './release-marker-origin-fixture.mjs';
const sha='a'.repeat(40),tagObjectSha='b'.repeat(40),token='fixture-only';

test('accepts only the exact current-original creation witness, including same-owner later attempt',async()=>{
 const f=markerWitnessFixture({sha,tagObjectSha,creationAttempt:1,currentAttempt:2});
 const result=await readApprovedReleaseClaim({sha,token,request:async url=>f.request(url)});
 assert.equal(result.runId,123);assert.equal(result.creationAttempt,1);
 assert.equal(result.tagObjectSha,tagObjectSha);assert.equal(result.provenance.artifactId,741);
 assert.equal(result.provenance.providerDigest,'sha256:'+f.witness.digest);
});

test('a witness created from a later main tip verifies by ancestry (release window, Dec 27 ruling)',async()=>{
 // The creating controller was dispatched when the tip had already
 // advanced past the pin: run, job and artifact all carry the tip
 // head, and the compare API proves the tip contains the pin.
 const tip='c'.repeat(40);
 const f=markerWitnessFixture({sha,tagObjectSha,headSha:tip,overrides:{compareStatus:'ahead'}});
 const result=await verifyReleaseMarkerWitness({...f.subject,token,request:async url=>f.request(url)});
 assert.equal(result.artifactId,741);
 // A head that does not contain the pin still fails as a mismatch.
 const diverged=markerWitnessFixture({sha,tagObjectSha,headSha:tip,overrides:{compareStatus:'diverged'}});
 await assert.rejects(verifyReleaseMarkerWitness({...diverged.subject,token,request:async url=>diverged.request(url)}),/RUN_MISMATCH/);
});

test('a tag-only writer cannot borrow a genuine run or promote root to a different scope',async()=>{
 const actual=markerWitnessFixture({sha,tagObjectSha});
 const otherObject='c'.repeat(40);
 await assert.rejects(verifyReleaseMarkerWitness({...actual.subject,tagObjectSha:otherObject,token,
  request:async url=>actual.request(url)}),/WITNESS_ARTIFACT_MISMATCH/);
 await assert.rejects(verifyReleaseMarkerWitness({...actual.subject,scope:'admin-child',token,
  request:async()=>assert.fail('unrelated scope may not make a provider request')}),/IDENTITY_REQUIRED/);
 const expected=markerWitnessFixture({sha,tagObjectSha});
 const noArtifact=markerWitnessFixture({sha,tagObjectSha,overrides:{listEntries:[]}});
 await assert.rejects(readApprovedReleaseClaim({sha,token,request:async url=>noArtifact.request(url)}),/MISSING_OR_AMBIGUOUS/);
 await assert.rejects(readApprovedReleaseClaim({sha,token,request:async url=>{
  if(url.includes('/git/tags/'))return Response.json({tag:expected.claimTag,message:'elevate-approved-release:v1:123',sha:tagObjectSha,object:{type:'commit',sha}});
  return expected.request(url);
 }}),/WITNESS_REQUIRED/);
});

test('rejects wrong content/digest, artifact ancestry and expiry, incomplete provider data and producer failure',async()=>{
 const now=Date.now();
 for(const [overrides,error] of [
  [{detail:{digest:'sha256:'+'0'.repeat(64)}},/ARTIFACT_MISMATCH/],
  [{detail:{expired:true}},/ARTIFACT_MISMATCH/],
  [{detail:{expires_at:new Date(now-1).toISOString()}},/ARTIFACT_MISMATCH/],
  [{detail:{workflow_run:{id:999}}},/ARTIFACT_MISMATCH/],
  [{detail:{created_at:new Date(now-3600000).toISOString()}},/ARTIFACT_MISMATCH/],
  [{run:{head_sha:'c'.repeat(40)}},/RUN_MISMATCH/],
  [{run:{run_attempt:0}},/RUN_MISMATCH/],
  [{job:{conclusion:'failure'}},/JOB_UNVERIFIED/],
  [{job:{run_attempt:2}},/JOB_UNVERIFIED/],
  [{job:{steps:[]}},/STEPS_UNVERIFIED/],
  [{artifactStatus:403},/PROVIDER_READ_FAILED/],
 ]){
  const f=markerWitnessFixture({sha,tagObjectSha,now,overrides});
  await assert.rejects(verifyReleaseMarkerWitness({...f.subject,token,now,request:async url=>f.request(url)}),error);
 }
});

test('a matching artifact name alone cannot certify different raw bytes even when both API views agree',async()=>{
 const normal=markerWitnessFixture({sha,tagObjectSha});
 const falseDigest='sha256:'+'f'.repeat(64);
 const f=markerWitnessFixture({sha,tagObjectSha,overrides:{listEntries:[{...normal.artifact,digest:falseDigest}],
  detail:{digest:falseDigest}}});
 await assert.rejects(verifyReleaseMarkerWitness({...f.subject,token,request:async url=>f.request(url)}),/WITNESS_ARTIFACT_MISMATCH/);
});
