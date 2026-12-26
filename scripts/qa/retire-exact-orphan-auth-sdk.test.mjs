import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

test('installed official Auth SDK sends should_soft_delete true on the server-only delete endpoint',async()=>{
 const calls=[];
 const id='00000000-0000-0000-0000-000000000299';
 const admin=createClient('https://qa-sdk-fixture.invalid','not-a-live-key',{
  auth:{autoRefreshToken:false,persistSession:false},
  global:{fetch:async(input,init)=>{
   const url=typeof input==='string'?input:input.url;
   calls.push({url,method:init?.method,body:JSON.parse(init?.body||'{}')});
   return new Response('{}',{status:200,headers:{'content-type':'application/json'}});
  }},
 }).auth.admin;
 const result=await admin.deleteUser(id,true);
 assert.equal(result.error,null);
 assert.deepEqual(calls,[{url:'https://qa-sdk-fixture.invalid/auth/v1/admin/users/'+id,method:'DELETE',body:{should_soft_delete:true}}]);
});
