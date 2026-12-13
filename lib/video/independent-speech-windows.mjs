import { narrationCoverage } from './narration-coverage.mjs';

/** Re-decode the same audio with bounded, independent ASR windows. Expected
 * lesson words are used only by the caller's score, never as a decoder prompt. */
export async function independentSpeechWindows({read,coverage,minimumCoverage,delivery = null}) {
  // Only a fully covered source warrants a second opinion on caption disagreement.
  // Incomplete delivered files must still fail the independent final quality gate.
  const checkDelivery = delivery?.expectedScript?.trim() &&
    narrationCoverage(delivery.expectedScript, delivery.captions) === 1 &&
    narrationCoverage(delivery.expectedScript, delivery.transcript) === 1;
  let best;
  const attempts=[];
  for(const profile of ['default','wide','nonoverlap']) {
    const transcript=await read(profile);
    const score=coverage(transcript);
    if(typeof transcript!=='string'||!transcript.trim()||!Number.isFinite(score))
      throw Error('TRANSCRIPTION_INDEPENDENT_DECODE_REQUIRED');
    attempts.push({profile,coverage:score});
    if(!best||score>best.coverage)best={transcript,coverage:score,profile};
    if (score < minimumCoverage) continue;
    if (!checkDelivery) break;
    // One actual decode must pass all three checks. Never favor a shorter,
    // less complete reading just because it fits the captions.
    if (score >= best.coverage &&
        narrationCoverage(transcript, delivery.captions) >= 0.9 &&
        narrationCoverage(transcript, delivery.transcript) >= 0.9)
      return {transcript, coverage: score, profile, attempts};
  }
  return {...best,attempts};
}
