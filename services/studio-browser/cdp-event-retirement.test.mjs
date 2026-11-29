import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {CdpBrowser} from './cdp-browser.mjs';

function fixture() {
 const connection=new EventEmitter();connection.send=async()=>({});
 const browser=new CdpBrowser({connection});
 let reject;
 const page={sessionId:'main',context:{closed:false},closed:false,
  dispatch:()=>new Promise((_resolve,no)=>{reject=no;})};
 browser.targets.set('target',page);
 return {browser,page,reject:error=>reject(error)};
}
const stale=()=>Object.assign(new Error('CDP command failed (-32001)'),{code:-32001});
test('an in-flight event command may retire with its own closed page or context',async()=>{
 for(const owner of ['page','context']){
  const f=fixture();const pending=f.browser.dispatch({method:'Fetch.requestPaused',sessionId:'main'});
  (owner==='page'?f.page:f.page.context).closed=true;
  f.reject(stale());await pending;
 }
});
test('a detached iframe event does not close its still-live parent or another session',async()=>{
 const f=fixture();f.browser.frameSessions.set('iframe',{page:f.page});
 const pending=f.browser.dispatch({method:'Fetch.requestPaused',sessionId:'iframe'});
 f.browser.frameSessions.delete('iframe');f.reject(stale());await pending;
 assert.equal(f.page.closed,false);assert.equal(f.page.context.closed,false);
 assert.equal(f.browser.targets.get('target'),f.page);
});
test('active targets and unexpected protocol errors still fail instead of manufacturing acceptance',async()=>{
 for(const [closed,code] of [[false,-32001],[true,-32000]]){
  const f=fixture();const pending=f.browser.dispatch({method:'Fetch.requestPaused',sessionId:'main'});
  f.page.closed=closed;const error=Object.assign(new Error('protocol failure'),{code});
  f.reject(error);await assert.rejects(pending,error);
 }
});
