import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const audit=readFileSync(new URL('../../scripts/audit-schema-drift.ts',import.meta.url),'utf8');
const begin=audit.indexOf('function parseSelectColumns(');
const end=audit.indexOf('\ninterface SelectCall',begin);
assert.ok(begin>=0&&end>begin);
const {outputText}=ts.transpileModule(audit.slice(begin,end),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.None}});
const parseSelectColumns=new Function(outputText+'\nreturn parseSelectColumns;')();

test('PostgREST foreign-key hint plus inner join is not a parent-column regression',()=>{
 const implementation=readFileSync(new URL('../../lib/devstudio/os/command-center.ts',import.meta.url),'utf8');
 const select=implementation.match(/\.select\('([^']*ai_tasks!ai_tasks_agent_id_fkey!inner[^']*)'/)?.[1];
 assert.ok(select,'exercise the actual scoped workload query');
 assert.deepEqual(parseSelectColumns(select),['id']);
});

test('the scanner still checks sibling parent columns around nested embedded selects',()=>{
 const parts='id, active:ai_tasks!ai_tasks_agent_id_fkey!inner(id, related:ai_agents!left(id)), missing_parent_column, details:metadata->name';
 assert.deepEqual(parseSelectColumns(parts),['id','missing_parent_column','metadata']);
 assert.deepEqual(parseSelectColumns('id, profiles!inner(id), not_a_real_column'),['id','not_a_real_column']);
});
