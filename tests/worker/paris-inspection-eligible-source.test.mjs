import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverRepeatedInspection,checkInspectionBudget} from '../../lib/devstudio/paris-inspection-budget.mjs';

const action={type:'search',query:'refrigeration diagnostic'};
const history=['search:refrigeration diagnostic'];
const source='lib/hvac/refrigeration.ts';

test('ineligible directory-list filenames cannot consume the twelve ranked source slots',()=>{
  const entries=Array.from({length:12},(_,i)=>({type:'file',path:`docs/refrigeration-diagnostic-${i}.md`}));
  entries.push({type:'file',path:source});
  assert.deepEqual(recoverRepeatedInspection(history,action,[`LIST /: ${JSON.stringify(entries)}`],[], 'refrigeration diagnostic'),{type:'read',path:source});
});

test('unfocused recovery skips binary fixtures and retains the next valid source',()=>{
  assert.deepEqual(recoverRepeatedInspection(history,action,[],['lib/hvac/refrigeration.png',source]),{type:'read',path:source});
});

test('recovery still excludes exhausted, malformed, and unrelated candidates',()=>{
  const exhausted=[...history,`read:${source}`];
  const candidates=[source,'lib/../secret.ts','lib/.env','lib/other.ts'];
  assert.equal(recoverRepeatedInspection(exhausted,action,[],candidates,'refrigeration diagnostic'),null);
  assert.equal(checkInspectionBudget(exhausted,{type:'read',path:source}).decision,'redirect');
  assert.equal(recoverRepeatedInspection([],action,[],[source]),null);
});
