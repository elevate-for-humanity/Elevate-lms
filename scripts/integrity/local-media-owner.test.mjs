import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {mediaPathForOwner} from './local-media-owner.mjs';

test('each app owns its local public assets, shared assets remain available everywhere',()=>{
 const root=mkdtempSync(path.join(tmpdir(),'media-owner-'));
 try{
  for(const dir of ['public/images','apps/marketing/public/images','apps/lms/public/images','apps/admin/public/images'])mkdirSync(path.join(root,dir),{recursive:true});
  writeFileSync(path.join(root,'public/images/shared.png'),'shared');
  for(const app of ['marketing','admin','lms']){
   writeFileSync(path.join(root,`apps/${app}/public/images/${app}.png`),'own');
   const owner=`apps/${app}/app/route/page.tsx`;
   assert.ok(mediaPathForOwner(root,'/images/shared.png',owner));
   assert.ok(mediaPathForOwner(root,`/images/${app}.png`,owner));
   assert.equal(mediaPathForOwner(root,`/images/${app}.png`,'components/shared.tsx'),null);
   for(const other of ['marketing','admin','lms'].filter(name=>name!==app))assert.equal(mediaPathForOwner(root,`/images/${app}.png`,`apps/${other}/app/page.tsx`),null);
  }
  assert.ok(mediaPathForOwner(root,'/images/shared.png','components/shared.tsx'));
  assert.equal(mediaPathForOwner(root,'/images/missing.png','apps/marketing/app/page.tsx'),null);
  assert.equal(mediaPathForOwner(root,'/images/../secret','apps/marketing/app/page.tsx'),null);
 }finally{rmSync(root,{recursive:true,force:true});}
});
