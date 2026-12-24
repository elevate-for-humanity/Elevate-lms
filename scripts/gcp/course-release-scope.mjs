import {execFileSync} from 'node:child_process';

// Preserve the existing automatic source scope. Dispatch ownership changes,
// not which source inputs may require the paid worker build.
export const workerSourcePatterns=Object.freeze([
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  ".npmrc",
  "packages/laminar-runtime/**",
  "packages/bounded-braces/**",
  "lib/observability/**",
  "lib/supabase/public-config.ts",
  "lib/supabase/normalize-url.ts",
  "lib/resilience/**",
  "lib/industry/**",
  "lib/onet/**",
  "lib/apprenticeship/registered-program-contract.ts",
  "lib/compliance/appendix-a-standards.ts",
  "lib/curriculum/blueprints/**",
  "lib/curriculum/registered-beauty/**",
  "lib/supabase/admin.ts",
  "lib/supabase/timed-fetch.ts",
  "lib/media/licensed-course-media.ts",
  "lib/studio/media-acquisition/**",
  "lib/lms/manufacturing-simulation.ts",
  "lib/lms/manufacturing-simulation-reference.mjs",
  "lib/lms/manufacturing-simulation-store.ts",
  "lib/config/**",
  "lib/cloudflare-r2.ts",
  "lib/logger.ts",
  "lib/secrets.ts",
  "server/video-generator/visual-intelligence.ts",
  "public/**",
  "docs/ultimate-course-builder/lessons/**",
  ".dockerignore",
  "scripts/gcp/dispatch-course-job.mjs",
  "scripts/gcp/resume-repaired-course-jobs.mjs",
  "scripts/gcp/resume-repaired-course-jobs.test.mjs",
  "scripts/gcp/execute-course-job.mjs",
  "tests/integration/google-lesson-author.test.ts",
  "tests/integration/approved-teaching-recaps.test.ts",
  "tests/unit/ultimate-registered-profile.test.ts",
  "tests/unit/ultimate-renderer-assignments.test.mjs",
  "tests/worker/**",
  "workers/**",
  "lib/ultimate-course-builder/**",
  "lib/video/**",
  "lib/ai/**",
  "lib/storage/**",
  "remotion-src/**",
  "packages/ultimate-course-worker/**",
  "packages/bounded-picomatch-2/**",
  "packages/bounded-picomatch-4/**",
  "packages/bounded-domutils-3/**",
  "scripts/gcp/preflight-billing.mjs",
  "scripts/gcp/preflight-billing.test.mjs",
  "Dockerfile.ultimate-worker",
  "tsconfig.ultimate-worker.json",
  "scripts/gcp/deploy-course-job.mjs",
  "scripts/gcp/deploy-lesson-autopilots.mjs",
  "scripts/gcp/deploy-lesson-autopilots.test.mjs",
  "scripts/gcp/dispatch-lesson-autopilots.mjs",
  "scripts/gcp/dispatch-lesson-autopilots.test.mjs",
  "supabase/migrations/20261027182305_parallel_lesson_autopilots.sql",
  "supabase/migrations/*_lesson_autopilot_runtime.sql",
  "scripts/gcp/prepare-course-authoring-access.mjs",
  "scripts/gcp/prepare-course-authoring-access.test.mjs",
  "scripts/audits/october-course-builder-diff-inventory.mjs",
  "scripts/gcp/verify-course-runtime-contract.mjs",
  "scripts/gcp/audit-course-production.mjs",
  "scripts/gcp/audit-course-production.test.mjs",
  "workers/admin-speech-cache.mjs"
]);
const matches=workerSourcePatterns.map(pattern=>new RegExp('^'+pattern.split('**')
  .map(part=>part.split('*').map(text=>text.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('[^/]*'))
  .join('.*')+'$'));
const sha=/^[a-f0-9]{40}$/;
export function classifyCourseSourcePaths(paths){
  if(!Array.isArray(paths)||paths.some(path=>typeof path!=='string'||!path||path.startsWith('/')||path.split('/').includes('..'))){
    throw Error('COURSE_RELEASE_SOURCE_PATHS_INVALID');
  }
  return {required:paths.some(path=>matches.some(test=>test.test(path)))};
}
export function courseSourceScope({lastVerifiedWorkerSha,approvedSha,execute=execFileSync}={}){
  if(!sha.test(lastVerifiedWorkerSha||'')||!sha.test(approvedSha||''))throw Error('COURSE_RELEASE_SOURCE_IDENTITY_REQUIRED');
  // Do not use only the first parent: a prior worker source change may still
  // be unshipped when a later unrelated commit arrives.
  execute('git',['merge-base','--is-ancestor',lastVerifiedWorkerSha,approvedSha],{stdio:'pipe',timeout:10000});
  const changes=execute('git',['diff','--no-renames','--name-only','-z',lastVerifiedWorkerSha,approvedSha,'--'],
    {encoding:'utf8',timeout:20000,maxBuffer:8*1024*1024});
  if(typeof changes!=='string'||(changes&&!changes.endsWith('\0')))throw Error('COURSE_RELEASE_SOURCE_INVENTORY_INVALID');
  return {...classifyCourseSourcePaths(changes?changes.slice(0,-1).split('\0'):[]),approvedSha,lastVerifiedWorkerSha};
}
