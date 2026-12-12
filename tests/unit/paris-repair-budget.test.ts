import {expect,it} from 'vitest';
import {budgetRepairMessages,repairCompletionTokens,repairRetryGoal,REPAIR_INFERENCE_TIMEOUT_MS,REPAIR_MODEL_PROBE_TIMEOUT_MS} from '@/lib/devstudio/repair-inference-budget.mjs';
import {budgetRepairTurn,estimatePromptTokens} from '@/lib/devstudio/repair-inference-time-budget.mjs';
import {elevateCompletionBudget} from '@/lib/ai/providers/elevate';
it('retains task authority while fitting eight large source observations in the owned context',()=>{
 const task='Fix the known bug. Preserve all existing learner records.';
 const messages=[{role:'system',content:'Preserve rules. '.repeat(150)},{role:'user',content:JSON.stringify({task,turn:5,writes:0,observations:Array.from({length:8},(_,i)=>`READ file-${i}: `+'source "\\n'.repeat(4000))})}];
 const result=budgetRepairMessages(messages);
 expect(JSON.parse(result[1].content).task).toBe(task);
 expect(result[0]).toBe(messages[0]);
 expect(result[1].content).toContain('READ file-7');
 expect(result[1].content).toContain('Partial diagnostic excerpt');
 expect(elevateCompletionBudget({messages:result as any,maxTokens:2400})).toBe(2400);
});
it('refuses to silently truncate an oversized task or its system rules',()=>{
 expect(()=>budgetRepairMessages([{role:'system',content:'Rules'},{role:'user',content:JSON.stringify({task:'x'.repeat(40000),observations:[]})}])).toThrow('PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT');
});
it('fits the observed 7104-character immutable CPU task within the configured model without dropping authority',()=>{
 const system={role:'system',content:'Authority rules. '.repeat(100)};
 const task='Original authorized repair. '+ 'x'.repeat(5500);
 const messages=[system,{role:'user',content:JSON.stringify({task,observations:['READ exact.ts: '+ 'source'.repeat(1000)]})}];
 const result=budgetRepairMessages(messages,8192,512,'cpu');
 expect(result[0]).toBe(system);
 expect(JSON.parse(result[1].content).task).toBe(task);
 expect(result[1].content).toContain('READ exact.ts:');
 expect(result[0].content.length+result[1].content.length).toBeLessThanOrEqual((4096-512-512-24)*3);
 expect(()=>budgetRepairMessages(messages,3072,512,'cpu')).toThrow('PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT');
});
it('replaces retry diagnostics without accumulating old patches or losing the original scope',()=>{
 const original='Fix the workbook; preserve learner records and access controls.';
 let goal=original;
 for(let attempt=0;attempt<10;attempt++) goal=repairRetryGoal(goal,'attempt '+attempt+' '+ 'patch'.repeat(3000));
 expect(goal.startsWith(original)).toBe(true);
 expect(goal).toContain('attempt 9');
 expect(goal).not.toContain('attempt 8');
 expect(goal.length).toBeLessThan(original.length+2100);
 const legacy=original+'\nThe previous attempt failed independent checks or main publication. old patch';
 expect(repairRetryGoal(legacy,'current')).not.toContain('old patch');
});
it('gives owned inference its supported deadline with workflow headroom',()=>{
 expect(REPAIR_INFERENCE_TIMEOUT_MS).toBe(210000);
 expect(REPAIR_INFERENCE_TIMEOUT_MS + REPAIR_MODEL_PROBE_TIMEOUT_MS).toBeLessThan(285000);
});

it('bounds private CPU discovery and editing while preserving GPU capacity',()=>{
 expect(repairCompletionTokens('cpu',['SEARCH ai.chat','READ_REJECTED lib/ai/chat'])).toBe(384);
 expect(repairCompletionTokens('cpu',['READ lib/ai/ai-service.ts (sha verified):'])).toBe(1536);
 expect(repairCompletionTokens('gpu',[])).toBe(2400);
});

it('keeps the latest source excerpt and task inside the private CPU time budget',()=>{
 const rules={role:'system',content:'Repository and actor restrictions. '.repeat(60)};
 const input={task:'Inspect the exact failure',turn:6,observations:['READ lib/source.ts: '+('line of real source\n'.repeat(1800))]};
 const messages=[rules,{role:'user',content:JSON.stringify(input)}];
 const cpu=budgetRepairMessages(messages,8192,768,'cpu');
 const gpu=budgetRepairMessages(messages,8192,2400,'gpu');
 expect(cpu[0]).toBe(rules);
 expect(JSON.parse(cpu[1].content).task).toBe(input.task);
 expect(cpu[1].content).toContain('READ lib/source.ts');
 expect(cpu[1].content).toContain('Partial diagnostic excerpt');
 expect(cpu[0].content.length+cpu[1].content.length).toBeLessThanOrEqual((3072-768-512-24)*3);
 expect(gpu[1].content.length).toBeGreaterThan(cpu[1].content.length);
});

it('preserves a 11965-character source-free repair goal using configured 8K CPU context',()=>{
 const task='Restore authorized CI repair while preserving student records and approval boundaries. '+ 'x'.repeat(11870);
 const system={role:'system',content:'Trusted actor and repository authority rules. '.repeat(50)};
 const messages=[system,{role:'user',content:JSON.stringify({task,turn:2,observations:['READ path: '+ 'source'.repeat(1200)]})}];
 const output=budgetRepairMessages(messages,8192,512,'cpu');
 expect(output[0]).toBe(system);
 expect(JSON.parse(output[1].content).task).toBe(task);
 expect(output[1].content).toContain('Partial diagnostic excerpt');
 expect(()=>budgetRepairMessages(messages,4096,512,'cpu')).toThrow('PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT');
});

it('never admits a CPU prompt the time budget cannot process (budget coordination)',()=>{
 // e1dcee6e shape: small immutable task, observations piled up across
 // turns. The context cap alone admitted ~2157 tokens, which the 210s
 // guard then deferred (PARIS_REPAIR_TURN_EXCEEDS_TIME_BUDGET) and the
 // repair died at preparation. The coordinated cap admits at most the
 // guard's own ceiling (2990 tokens at the planning rates, against
 // the guard's 165s effective deadline after the 45s reserve).
 const system={role:'system',content:'Repair rules and authority. '.repeat(20)};
 const task='Diagnose and correct the failed Course Builder job; preserve the checkpoint.';
 const messages=[system,{role:'user',content:JSON.stringify({task,turn:3,observations:Array.from({length:8},(_,i)=>`READ lib/file-${i}.ts: `+'exact source line\n'.repeat(300))})}];
 const out=budgetRepairMessages(messages,8192,384,'cpu');
 expect(out[0]).toBe(system);
 expect(JSON.parse(out[1].content).task).toBe(task);
 expect(out[1].content).toContain('READ lib/file-');
 expect(estimatePromptTokens(out as any)).toBeLessThanOrEqual(2990);
 expect(budgetRepairTurn({messages:out as any,maxTokens:384,deadlineMs:REPAIR_INFERENCE_TIMEOUT_MS,tier:'cpu'}).fits).toBe(true);
 // GPU turns are not time-budgeted; their window is unchanged.
 const gpu=budgetRepairMessages(messages,8192,2400,'gpu');
 expect(estimatePromptTokens(gpu as any)).toBeGreaterThan(1482);
});


it('uses the guard’s exact per-message token rounding at a fully occupied CPU cap',()=>{
 const system={role:'system',content:'x'.repeat(3385)};
 const task='Preserve the authorized source.';
 const messages=[system,{role:'user',content:JSON.stringify({task,observations:['READ lib/source.ts: '+ 'a'.repeat(10000)]})}];
 const out=budgetRepairMessages(messages,8192,384,'cpu');
 expect(out[0]).toBe(system);
 expect(JSON.parse(out[1].content).task).toBe(task);
 expect(estimatePromptTokens(out as any)).toBe(2177);
 expect(budgetRepairTurn({messages:out as any,maxTokens:384,deadlineMs:REPAIR_INFERENCE_TIMEOUT_MS,tier:'cpu'}).fits).toBe(true);
});
