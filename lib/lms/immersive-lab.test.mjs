import { test } from 'node:test';
import assert from 'node:assert/strict';
import {projectEnvironment,scenarioEnvironment,stationPosition} from './immersive-lab.mjs';
import {businessRetailProjects} from './business-retail-workbook.mjs';
test('only supported scored labs receive immersive workspaces',()=>{
  assert.equal(scenarioEnvironment('bookkeeping-month-end-lab'),'accounting');
  assert.equal(scenarioEnvironment('business-operations-lab'),'business');
  assert.equal(scenarioEnvironment('hvac-manifold-gauge-charging'),null);
  assert.equal(scenarioEnvironment('unknown'),null);
});
test('all authored business projects select retail or business',()=>{
  assert.equal(businessRetailProjects.length,20);
  for(const p of businessRetailProjects) assert.ok(['retail','business'].includes(projectEnvironment(p.id)));
  assert.equal(projectEnvironment('merchandising'),'retail');
  assert.equal(projectEnvironment('cash'),'business');
});
test('station layout has distinct finite locations for every task',()=>{
  for(let count=1;count<=20;count++){
    const places=Array.from({length:count},(_,i)=>stationPosition(i,count));
    assert.equal(new Set(places.map(String)).size,count);
    assert.ok(places.flat().every(Number.isFinite));
  }
});
