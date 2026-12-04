import test from 'node:test';
import assert from 'node:assert/strict';
import {markerRuleDefinition,verifyReleaseMarkerRules,assertReleaseMarkerRuleset,markerPattern} from './verify-release-marker-rules.mjs';
const rule={...markerRuleDefinition,id:18};
test('an active narrowly scoped tag ruleset protects update and deletion without blocking creation',()=>{
 assert.deepEqual(assertReleaseMarkerRuleset(rule,{adminReadback:true}),{rulesetId:18,protected:true,adminReadback:true});
 assert.equal(markerPattern,'refs/tags/efh-approved-release-claim-*');
});
test('bypass, broad rule, wrong kind, disabled status, restriction of creates or missing permissions fail closed',()=>{
 for(const patch of [{bypass_actors:[{actor_id:1}]},{target:'branch'},{enforcement:'disabled'},
 {rules:[{type:'update'}]},{rules:[...rule.rules,{type:'creation'}]},
 {conditions:{ref_name:{include:['refs/tags/*'],exclude:[]}}},
 {conditions:{ref_name:{include:[markerPattern],exclude:[markerPattern]}}},{bypass_actors:undefined}]){
  assert.throws(()=>assertReleaseMarkerRuleset({...rule,...patch},{adminReadback:true}),/UNVERIFIED/);
 }
});
test('ruleset verification performs GET only and distinguishes absence and unobservable protection',async()=>{
 const calls=[];
 const good=await verifyReleaseMarkerRules({token:'fixture',request:async(url,options)=>{
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error');calls.push(url);
  return Response.json(calls.length===1?[{name:rule.name,id:rule.id}]:rule);
 }});
 assert.equal(good.protected,true);assert.equal(calls.length,2);
 await assert.rejects(verifyReleaseMarkerRules({token:'fixture',request:async()=>Response.json([])}),/RULESET_REQUIRED/);
 await assert.rejects(verifyReleaseMarkerRules({token:'fixture',request:async()=>new Response('{}',{status:403})}),/READ_FAILED/);
});
