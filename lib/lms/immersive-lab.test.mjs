import { test } from 'node:test';
import assert from 'node:assert/strict';
import {projectEnvironment,scenarioEnvironment,stationPosition,scenarioStationModel,projectStationModel,selectedStation,workspaceCameraDistance,canRenderWorkspace} from './immersive-lab.mjs';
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

test('authored projects use occupationally specific models and pricing stays in the store',()=>{
  assert.equal(projectEnvironment('pricing'),'retail');
  assert.equal(projectStationModel('inventory','calculations'),'receiving');
  assert.equal(projectStationModel('customer','decision'),'service');
  assert.equal(projectStationModel('merchandising','decision'),'display');
  assert.equal(projectStationModel('pricing','decision'),'checkout');
  assert.equal(projectStationModel('break-even','decision'),'staff');
  assert.equal(projectStationModel('roi','decision'),'receiving');
  assert.equal(projectStationModel('funding','decision'),'budget');
  assert.equal(scenarioStationModel('credit-sale-entry'),'invoice');
  assert.equal(scenarioStationModel('bank-rec'),'bank');
  assert.equal(scenarioStationModel('file-check'),'archive');
  assert.equal(scenarioStationModel('cost-classification'),'budget');
  assert.equal(scenarioStationModel('constructor'),'ledger');
  for(const project of businessRetailProjects) {
    assert.ok(projectStationModel(project.id,'decision'));
    assert.equal(projectStationModel(project.id,'reason'),'archive');
  }
});
test('stale station selection falls back without changing task state',()=>{
  const list=[{id:'case'},{id:'decision'},{id:'reason'}];
  assert.equal(selectedStation(list,null),'case');
  assert.equal(selectedStation(list,'decision'),'decision');
  assert.equal(selectedStation(list,'deleted'),'case');
  assert.equal(selectedStation([], 'deleted'),null);
  assert.deepEqual(list,[{id:'case'},{id:'decision'},{id:'reason'}]);
});

test('portrait and landscape camera fits keep the enclosing room inside both FOVs',()=> {
  for (const aspect of [0.5,0.75,1,1.8,3]) {
    const width=11.4,depth=9.1;
    const sphere=Math.hypot(width/2,depth/2,1.6);
    const camera=workspaceCameraDistance(width,depth,aspect);
    const half=Math.min(46*Math.PI/360, Math.atan(Math.tan(46*Math.PI/360)*aspect));
    assert.ok(Math.asin(sphere/camera)<half);
  }
  assert.ok(workspaceCameraDistance(11.4,9.1,0.6)>workspaceCameraDistance(11.4,9.1,1.8));
  assert.ok(workspaceCameraDistance(3.3,3.8,0.6)<workspaceCameraDistance(11.4,9.1,0.6));
});

test('WebGL2 support probes fail closed on unavailable or throwing contexts',()=> {
  assert.equal(canRenderWorkspace(()=>({getContext:()=>null})),false);
  assert.equal(canRenderWorkspace(()=>({getContext:()=>{throw Error('GPU disabled')}})),false);
  assert.equal(canRenderWorkspace(()=>({getContext:()=>({isContextLost:()=>true})})),false);
  assert.equal(canRenderWorkspace(()=>{throw Error('no DOM')}),false);
});
test('WebGL2 probe releases its temporary context without treating optional extension as required',()=> {
  let released=0, requested=0;
  assert.equal(canRenderWorkspace(()=>({getContext:(kind,options)=>{
    requested++;
    assert.equal(kind,'webgl2');
    assert.deepEqual(options,{alpha:true,antialias:true});
    return {isContextLost:()=>false,getExtension:name=>{
      assert.equal(name,'WEBGL_lose_context');
      return {loseContext:()=>{released++}};
    }};
  }})),true);
  assert.equal(requested,1);
  assert.equal(released,1);
  for(const getExtension of [()=>null,()=>{throw Error('optional extension unavailable')}]) {
    assert.equal(canRenderWorkspace(()=>({getContext:()=>({isContextLost:()=>false,getExtension})})),true);
  }
});
