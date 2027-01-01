import {pathToFileURL} from 'node:url';
import {readApprovedReleaseClaim} from './claim-approved-release.mjs';
import {requireReviewedSchemaRelease} from './require-reviewed-schema-release.mjs';
const repository='elevate-for-humanity/Elevate-lms';
const workflows=Object.freeze({admin:'deploy-admin.yml',lms:'deploy-google-lms-trigger.yml',
 marketing:'deploy-google-marketing-trigger.yml',store:'deploy-google-store-runtime.yml'});
// Owner order (Elizabeth Greene, Dec 23, 2026): releases no longer require
// exact-commit CI success. verifyCI stays an injectable seam for tests.
const noCIRequired = async () => {};
export async function requireApprovedWebChild(env,{request=fetch,read=readApprovedReleaseClaim,
 verifyCI=noCIRequired,verifySchema=requireReviewedSchemaRelease,
 pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),schemaAttempts=12,schemaIntervalMs=5000}={}){
 const {REQUESTED_SHA:sha,GH_TOKEN:token,REQUESTED_CONTROLLER_ID:parentId,GITHUB_RUN_ID:runId,RELEASE_COMPONENT:component}=env;
 if(env.GITHUB_REPOSITORY!==repository||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
  !Object.hasOwn(workflows,component)||env.GITHUB_WORKFLOW_REF!==`${repository}/.github/workflows/release-approved-google-web.yml@refs/heads/main`||
  env.GOOGLE_RELEASE_HOLD!=='false'||!(/^[a-f0-9]{40}$/.test(sha||''))||
  (env.RELEASE_PINNED_SHA!==undefined&&env.RELEASE_PINNED_SHA!==sha)||
  !(/^[1-9]\d{0,14}$/.test(parentId||''))||!(/^[1-9]\d{0,14}$/.test(runId||''))||parentId!==runId||!token?.trim())throw Error('WEB_CHILD_IDENTITY_REQUIRED');
 const options={sha,token,request};
 const root=await read(options);
 if(String(root?.runId)!==parentId)throw Error('WEB_CHILD_NO_OWNED_PARENT');
 const check=()=>verifyCI(env,{request,attempts:1});
 await check();
 // The schema verification reads the controller run's whole job
 // inventory, and that inventory is still growing while the child
 // releases register their jobs: a read across the growth reports a
 // shifting total_count and fails SCHEMA_RELEASE_JOB_INVENTORY_INCOMPLETE
 // even though nothing is wrong. Store ownership on controller
 // 52609888290 hit exactly that window (2026-12-29T22:04Z) while the
 // admin and lms ownership checks in the same run, seconds apart, read
 // a settled inventory and passed. INCOMPLETE is transient by
 // construction, so it — and only it — is retried on a bounded pause.
 // Every identity, ownership, and schema verdict is still judged once,
 // on a complete inventory, and is never retried.
 let schema;
 for(let attempt=1;attempt<=schemaAttempts;attempt++){
  try{schema=await verifySchema({...options,expectedControllerId:Number(parentId)});break;}
  catch(error){
   if(error.message!=='SCHEMA_RELEASE_JOB_INVENTORY_INCOMPLETE'||attempt===schemaAttempts)throw error;
   await pause(schemaIntervalMs);
  }
 }
 if(!schema?.verified||schema.commit!==sha||String(schema.controllerRunId)!==parentId||!Number.isSafeInteger(schema.schemaJobId))throw Error('WEB_CHILD_SCHEMA_REQUIRED');
 return {component,sha,parentRunId:Number(parentId),runId:Number(runId),schemaJobId:schema.schemaJobId};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await requireApprovedWebChild(process.env)));}
 catch(error){console.error(error.message);process.exitCode=1;}
}
