import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scenarioEnvironment, scenarioStationModel, environmentTitles} from '../../lib/lms/immersive-lab.mjs';

const added = [
 ['barber-chemical-texture-lab','barbershop','station-check','barber-tools'],
 ['cosmetology-color-formulation-lab','salon','levels-of-lift','color-bench'],
 ['esthetician-peel-protocol-lab','treatment','intake-screen','archive'],
 ['nail-gel-system-lab','nail','system-selection','nail-desk'],
 ['emt-patient-assessment-lab','clinic','scene-sizeup','clinic-records'],
 ['cna-resident-care-lab','clinic','call-light','service'],
 ['cdl-pre-trip-inspection-lab','workshop','engine-compartment','guarded-machine'],
 ['culinary-food-safety-lab','workshop','walk-in-check','hazard-storage'],
 ['tax-preparation-practice-lab','accounting','due-diligence','clinic-records'],
];
test('new program scenarios have explicit environment and first-station mappings',()=>{
 for(const [id, env, step, model] of added) {
  assert.equal(scenarioEnvironment(id),env,id);
  assert.ok(environmentTitles[env]);
  assert.equal(scenarioStationModel(step),model,step);
 }
 assert.equal(scenarioEnvironment('not-an-authored-lab'),null);
 assert.equal(scenarioEnvironment('toString'),null);
});
test('station keys are unique and the shared color-ratio control still resolves correctly',()=>{
 const source=readFileSync(new URL('../../lib/lms/immersive-lab.mjs',import.meta.url),'utf8');
 const models=source.match(/const SCENARIO_MODELS = \{([\s\S]*?)\n\};/)?.[1];
 assert.ok(models);
 const keys=[...models.matchAll(/'([^']+)'\s*:/g)].map(m=>m[1]);
 assert.equal(new Set(keys).size, keys.length);
 assert.equal(scenarioStationModel('mix-ratio'),'color-bench');
});
