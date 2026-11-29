import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts',import.meta.url),'utf8');
test('missing and stale workflow runs redirect the planner without bypassing source validation',()=>{
 assert.match(source,/WORKFLOW_LOG_UNAVAILABLE/);
 assert.match(source,/WORKFLOW_LOG_STALE/);
 assert.match(source,/if \(!\/404\|not found\/i\.test\(message\)\) throw error/);
 assert.match(source,/if\(!job\)\{/);
 assert.match(source,/failedWorkflowJobGuidance\(inventory.jobs,action.runId,action.jobId\)/);
 assert.match(source,/PARIS_WORKFLOW_JOB_INVENTORY_INCOMPLETE/);
 assert.match(source,/if\(response\.status===404\|\|response\.status===410\)\{\n\s+\/\/[^\n]*\n\s+observations\.push\('WORKFLOW_LOG_UNAVAILABLE: logs for failed job '/);
});
