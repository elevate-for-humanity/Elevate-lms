import {pathToFileURL} from 'node:url';
const repo='elevate-for-humanity/Elevate-lms';
// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function requireApprovedStudioRelease(env,{verifyCI=noCIRequired,attempts=1}={}){
 const caller=env.GITHUB_WORKFLOW_REF;
 const native=`${repo}/.github/workflows/release-approved-google-web.yml@refs/heads/main`;
 const direct=`${repo}/.github/workflows/repair-google-studio-browser.yml@refs/heads/main`;
 if(env.GITHUB_REPOSITORY!==repo||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
    env.GOOGLE_RELEASE_HOLD!=='false'||!(/^[a-f0-9]{40}$/.test(env.REQUESTED_SHA||''))||env.REQUESTED_SHA!==(env.RELEASE_PINNED_SHA??env.GITHUB_SHA)||
    !((caller===native&&env.STUDIO_CANDIDATE_ONLY==='false')||(caller===direct&&env.STUDIO_CANDIDATE_ONLY==='true'))) {
  throw Error('STUDIO_APPROVED_SOURCE_REQUIRED');
 }
 await verifyCI(env,{attempts,intervalMs:10000});
 return {approvedSha:env.REQUESTED_SHA,candidateOnly:env.STUDIO_CANDIDATE_ONLY==='true'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
 try{console.log(JSON.stringify(await requireApprovedStudioRelease(process.env,{attempts:process.argv.includes('--wait')?90:1})));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
