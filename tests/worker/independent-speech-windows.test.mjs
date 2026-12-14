import { narrationCoverage } from '../../lib/video/narration-coverage.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {independentSpeechWindows} from '../../lib/video/independent-speech-windows.mjs';
import {narrationCoverageSeverity} from '../../lib/ultimate-course-builder/instructional/approved-delivery.mjs';
test('failed lexical coverage re-decodes the same audio with independent windows and unchanged threshold',async()=>{
 const calls=[];const result=await independentSpeechWindows({read:async profile=>{calls.push(profile);return profile==='default'?'first decode':'independent decode';},coverage:text=>text==='first decode'?.734:.94,minimumCoverage:.75});
 assert.deepEqual(calls,['default','wide']);assert.equal(result.transcript,'independent decode');assert.equal(result.coverage,.94);
 assert.equal(narrationCoverageSeverity(.734,true),'error');
});
test('recognition disagreement never fabricates a passing transcript',async()=>{
 const calls=[];const result=await independentSpeechWindows({read:async profile=>{calls.push(profile);return profile;},coverage:text=>({default:.734,wide:.74,nonoverlap:.6})[text],minimumCoverage:.75});
 assert.deepEqual(calls,['default','wide','nonoverlap']);assert.equal(result.transcript,'wide');assert.equal(narrationCoverageSeverity(result.coverage,true),'error');
});
test('already passing actual speech does not spend additional decode attempts',async()=>{
 let calls=0;const result=await independentSpeechWindows({read:async()=>{calls++;return 'actual speech';},coverage:()=>.95,minimumCoverage:.9});
 assert.equal(calls,1);assert.equal(result.transcript,'actual speech');
});
test('missing actual speech cannot be replaced with expected teaching',async()=>{
 await assert.rejects(independentSpeechWindows({read:async()=>'',coverage:()=>0,minimumCoverage:.75}),/INDEPENDENT_DECODE_REQUIRED/);
});


const script = 'Measure the liquid carefully before pouring into the clean container';
const vtt = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:04.000\n' + script;
const recognition = (read, captions = vtt, transcript = script) =>
  independentSpeechWindows({
    read, coverage: text => narrationCoverage(script, text), minimumCoverage: 0.75,
    delivery: { captions, transcript, expectedScript: script },
  });

test('a high script score cannot stop decoding before both delivered files agree', async () => {
  const calls = [];
  const result = await recognition(async (...args) => {
    calls.push(args);
    return args[0] === 'default' ? script + ' extra repeated words' : script;
  });
  assert.deepEqual(calls, [['default'], ['wide']]);
  assert.equal(result.profile, 'wide');
  assert.equal(result.transcript, script);
});

test('do not stitch together incomplete evidence or replace decoded words with authored text', async () => {
  const disagreement = script + ' unexpected extra spoken words';
  const result = await recognition(async profile => profile === 'wide' ? 'measure the liquid' : disagreement);
  assert.equal(result.attempts.length, 3);
  assert.equal(result.transcript, disagreement);
  assert.ok(narrationCoverage(result.transcript, vtt) < 0.9);
});

test('truncated captions or transcript cannot be rescued by a shorter recognition', async () => {
  const short = script.split(' ').slice(0, 8).join(' ');
  for (const [captions, transcript] of [[short, script], [vtt, short]]) {
    const result = await recognition(async profile => profile === 'default' ? script : short, captions, transcript);
    assert.equal(result.transcript, script);
    assert.equal(result.attempts.length, 1);
    assert.ok(Math.min(narrationCoverage(script, captions), narrationCoverage(script, transcript)) < 0.9);
  }
});

test('an accepted decode with complete captions and transcript needs only one read', async () => {
  const result = await recognition(async () => script);
  assert.equal(result.profile, 'default');
  assert.equal(result.attempts.length, 1);
});

test('an otherwise admissible lower-coverage decode cannot displace a fuller reading', async () => {
  const full = script + ' unexpected extra words';
  const result = await recognition(async profile =>
    profile === 'default' ? full : script.split(' ').slice(0, 9).join(' '));
  assert.equal(result.transcript, full);
  assert.equal(result.attempts.length, 3);
});
