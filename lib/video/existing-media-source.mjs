/** Pure, read-only checks for an existing media candidate. No lesson or job writes. */
function record(value){return value&&typeof value==="object"&&!Array.isArray(value)?value:null;}

export function resolveExistingMediaInspectionSource(job, videoConfig) {
  const config=record(videoConfig);
  const fingerprint=config?.source_fingerprint;
  if(config?.narration_locked!==true||typeof fingerprint!=="string"||!fingerprint.trim())
    throw Error("MEDIA_SOURCE_VERSION_MISMATCH");
  // Only the job's actual persisted render record can attest the old file.
  // Never synthesize a new storyboard, copy the lesson fingerprint, or rewrite
  // narration to make a legacy candidate appear current.
  const recorded=[job.procedure_schema,job.scene_data].map(record).filter(Boolean);
  const matching=recorded.filter(candidate=>
    record(candidate.source_contract)?.fingerprint===fingerprint&&
    candidate.version==="1.0"&&Array.isArray(candidate.scenes)&&candidate.scenes.length>0&&
    candidate.scenes.every(scene=>record(scene)&&typeof scene.id==="string"&&scene.id&&
      typeof scene.subject==="string"&&scene.subject.trim()&&
      typeof scene.action==="string"&&scene.action.trim()&&
      Number.isFinite(scene.durationSeconds)&&scene.durationSeconds>0)&&
    typeof candidate.captionUrl==="string"&&candidate.captionUrl.trim()&&
    typeof candidate.transcriptUrl==="string"&&candidate.transcriptUrl.trim());
  if(!matching.length)throw Error("MEDIA_EXISTING_CANDIDATE_SOURCE_EVIDENCE_REQUIRED");
  const storyboard=matching[0];
  if(matching.some(candidate=>candidate.promptHash!==storyboard.promptHash||
    JSON.stringify(candidate.scenes)!==JSON.stringify(storyboard.scenes)))
    throw Error("MEDIA_EXISTING_CANDIDATE_SOURCE_EVIDENCE_CONFLICT");
  const script=typeof job.script==="string"?job.script.trim():"";
  if(!script)throw Error("MEDIA_EXISTING_CANDIDATE_SOURCE_EVIDENCE_REQUIRED");
  // The environment used today is not evidence of which voice rendered the
  // candidate. A prior real gate receipt or render-time receipt is required.
  const prior=record(job.quality_evidence);
  const narrationProviderClass=storyboard.narrationProviderClass??prior?.narrationProviderClass;
  if(narrationProviderClass!=="professional")
    throw Error("MEDIA_EXISTING_CANDIDATE_NARRATION_PROVENANCE_REQUIRED");
  const mediaSha256=typeof prior?.mediaSha256==="string"&&/^[a-f0-9]{64}$/i.test(prior.mediaSha256)?prior.mediaSha256.toLowerCase():null;
  return {storyboard,fingerprint,script,narrationProviderClass,mediaSha256};
}

export function protectedLessonSource(lesson){
  return Boolean(lesson?.approved===true||lesson?.is_published===true||lesson?.status==="published"||
    ["generated","verification_ready","certificate_ready","approved","complete","completed","published"].includes(lesson?.generation_status)||
    record(lesson?.video_config)?.narration_locked===true);
}
