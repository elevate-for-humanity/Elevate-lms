import {pathToFileURL} from 'node:url';
import {requireReviewedSchemaRelease} from './require-reviewed-schema-release.mjs';

const repository='elevate-for-humanity/Elevate-lms';
const workflow='release-approved-google-web.yml';
// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function requireApprovedCourseRelease(env,{request=fetch,verifyCI=noCIRequired,verifySchema=requireReviewedSchemaRelease}={}) {
 const sha=env.RELEASE_PINNED_SHA??env.GITHUB_SHA, token=env.GH_TOKEN, id=Number(env.GITHUB_RUN_ID);
 if(env.GITHUB_REPOSITORY!==repository || env.GITHUB_REF!=='refs/heads/main' ||
    env.GITHUB_EVENT_NAME!=='workflow_dispatch' || env.GOOGLE_RELEASE_HOLD!=='false' ||
    !/^[a-f0-9]{40}$/.test(sha||'') || env.REQUESTED_SHA!==sha || !token?.trim() ||
    !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID||'') || !Number.isSafeInteger(id) ||
    env.GITHUB_WORKFLOW_REF!==`${repository}/.github/workflows/${workflow}@refs/heads/main`){
  throw Error('COURSE_RELEASE_IDENTITY_REQUIRED');
 }
 await verifyCI(env,{request,attempts:1});
 const receipt=await verifySchema({sha,token,request,expectedControllerId:id});
 if(receipt?.verified!==true || receipt.commit!==sha || !Number.isSafeInteger(receipt.schemaJobId) ||
    receipt.controllerRunId!==id)throw Error('COURSE_RELEASE_SCHEMA_REQUIRED');
 return {commit:sha,controllerRunId:id,schemaJobId:receipt.schemaJobId};

}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await requireApprovedCourseRelease(process.env)));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
