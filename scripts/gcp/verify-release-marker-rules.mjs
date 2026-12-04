import {pathToFileURL} from 'node:url';

export const markerRuleName='Elevate verified release markers';
export const markerPattern='refs/tags/efh-approved-release-claim-*';
export const markerRuleDefinition=Object.freeze({
 name:markerRuleName,target:'tag',enforcement:'active',bypass_actors:[],
 conditions:{ref_name:{include:[markerPattern],exclude:[]}},
 rules:[{type:'update'},{type:'deletion'}],
});
const repository='elevate-for-humanity/Elevate-lms';

export function assertReleaseMarkerRuleset(rule,{adminReadback=false}={}){
 const ref=rule?.conditions?.ref_name;
 const types=Array.isArray(rule?.rules)?rule.rules.map(r=>r.type).sort():[];
 if(rule?.name!==markerRuleName||rule?.target!=='tag'||rule?.enforcement!=='active'||
  JSON.stringify(ref?.include)!==JSON.stringify([markerPattern])||JSON.stringify(ref?.exclude)!=='[]'||
  JSON.stringify(types)!=='["deletion","update"]'||
  (rule.bypass_actors!==undefined&&JSON.stringify(rule.bypass_actors)!=='[]')||
  (adminReadback&&JSON.stringify(rule.bypass_actors)!=='[]')){
    throw Error('RELEASE_MARKER_RULESET_UNVERIFIED');
 }
 return {rulesetId:rule.id,protected:true,adminReadback};
}

export async function verifyReleaseMarkerRules({token,request=fetch,adminReadback=false}={}){
 if(!token?.trim())throw Error('RELEASE_MARKER_RULESET_AUTH_REQUIRED');
 const get=async path=>{
  const response=await request(`https://api.github.com/repos/${repository}/${path}`,{
   method:'GET',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},
  });
  if(!response.ok)throw Error('RELEASE_MARKER_RULESET_READ_FAILED');
  return response.json();
 };
 const inventory=await get('rulesets?includes_parents=true&per_page=100');
 if(!Array.isArray(inventory)||inventory.length>=100)throw Error('RELEASE_MARKER_RULESET_INVENTORY_INCOMPLETE');
 const matches=inventory.filter(rule=>rule.name===markerRuleName);
 if(matches.length!==1||!Number.isSafeInteger(matches[0].id)||matches[0].id<1)throw Error('RELEASE_MARKER_RULESET_REQUIRED');
 const rule=await get('rulesets/'+matches[0].id);
 if(rule.id!==matches[0].id)throw Error('RELEASE_MARKER_RULESET_ID_MISMATCH');
 return assertReleaseMarkerRuleset(rule,{adminReadback});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.includes('--definition'))console.log(JSON.stringify(markerRuleDefinition,null,2));
 else {
  try{console.log(JSON.stringify(await verifyReleaseMarkerRules({token:process.env.GH_TOKEN,adminReadback:true})));}
  catch(e){console.error(e.message);process.exitCode=1;}
 }
}
