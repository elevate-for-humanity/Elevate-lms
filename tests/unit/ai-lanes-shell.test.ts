/**
 * Shell audit 2026-12-12 — AI lanes: identity, ELLIE/ZORA consumer,
 * registry honesty, ELLIE checks, ZORA alarm, job_queue consumer.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  drainLaneQueue,
  type AiLaneAgent,
  type LizzyExecutor,
  type LizzyTaskRow,
  type LizzyTaskStore,
} from '@/lib/ai/lizzy/engine';
import { AgentRegistry, AgentStatus } from '@/lib/ai/agent-registry';
import { dropoutScore, lessonPaceFlag } from '@/lib/ellie/checks';
import { zoraSecretStatus } from '@/lib/ai/zora-alarm';
import { processJobQueue } from '@/lib/jobs/process-job-queue';
import { executeAICommand } from '@/lib/ai/runtime/command-executor';
import { AI_TOOL_REGISTRY, canAgentUseTool, getAITool } from '@/lib/ai/tools/registry';
import { AGENT_WRITE_CAPABILITIES, authorizeAgentWrite } from '@/lib/ai/write-capabilities';

class LaneStore implements LizzyTaskStore {
  rows: LizzyTaskRow[];
  constructor(public agentType: AiLaneAgent, rows: LizzyTaskRow[]) {
    this.rows = rows.map((r) => ({ ...r }));
  }
  async fetchTasks(statuses: readonly string[]) {
    return this.rows.filter((r) => r.agent_type === this.agentType && statuses.includes(r.status)).map((r) => ({ ...r }));
  }
  async updateTask(id: string, patch: Record<string, unknown>, guard: { expectedStatus: string; expectedAttempts?: number | null }) {
    const row = this.rows.find((r) => r.id === id);
    if (!row || row.agent_type !== this.agentType || row.status !== guard.expectedStatus) return false;
    if (guard.expectedAttempts !== undefined && (row.attempts ?? null) !== guard.expectedAttempts) return false;
    Object.assign(row, patch);
    return true;
  }
  get(id: string) { return this.rows.find((r) => r.id === id)!; }
}

const NOW = new Date('2026-12-12T13:00:00.000Z');
function row(agent: AiLaneAgent, overrides: Partial<LizzyTaskRow>): LizzyTaskRow {
  return {
    id: `${agent.toLowerCase()}-1`, agent_type: agent, status: 'queued',
    title: 'Check course health', command: 'check course health',
    tool_name: 'courses.health', tool_input: {}, attempts: 0,
    created_at: NOW.toISOString(), requested_by: 'admin-1', ...overrides,
  };
}
const okExecutor = (tool = 'courses.health'): LizzyExecutor => vi.fn(async () => ({
  ok: true, executed: true, status: 'completed' as const, message: 'done', tool, payload: {}, traceId: 't1',
}));

describe('AI lane consumer + identity', () => {
  it('ELLIE queued task drains and executes as ELLIE, not PARIS', async () => {
    const execute = okExecutor();
    const store = new LaneStore('ELLIE', [row('ELLIE', {})]);
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ELLIE');
    expect(summary.completed).toBe(1);
    expect(execute).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ agent: 'ELLIE' }));
    expect(store.get('ellie-1').result_json).toMatchObject({ agent: 'ELLIE', role: 'CURRICULUM', engine: 'ellie-engine-v1' });
  });

  it('ZORA can create scoped compliance work but cannot award credentials', async () => {
    const execute = okExecutor('compliance.findings.create');
    const store = new LaneStore('ZORA', [row('ZORA', {
      tool_name: 'compliance.findings.create',
      tool_input: { title: 'Missing evidence', description: 'The required training evidence is not present.' },
      command: 'create a compliance finding',
    })]);
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ZORA');
    expect(summary.completed).toBe(1);
    expect(execute).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ agent: 'ZORA' }));
  });

  it('ZORA cannot award credentials even when the tool is allowlisted', async () => {
    const execute = okExecutor('certificates.issue');
    const store = new LaneStore('ZORA', [row('ZORA', { tool_name: 'certificates.issue', command: 'issue certificates' })]);
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ZORA');
    expect(summary.blocked).toBe(1);
    expect(execute).not.toHaveBeenCalled();
    expect(store.get('zora-1').error_message).toContain('ZORA_TOOL_NOT_PERMITTED');
  });

  it('ELLIE cannot run PARIS engineering/repair', async () => {
    const execute = okExecutor('studio.engineering.execute');
    const store = new LaneStore('ELLIE', [row('ELLIE', { tool_name: 'studio.engineering.execute', command: 'fix the code', user_id: 'admin-1' })]);
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'ELLIE');
    expect(summary.blocked).toBe(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it('executeAICommand preserves caller lane in its refusal identity', async () => {
    const result = await executeAICommand('send an invoice now', {
      agent: 'LIZZY', actorId: 'admin-1', actorRoles: ['admin'],
      idempotencyKey: 'test-lizzy-identity', adminOrigin: 'https://admin.example.test',
      appOrigin: 'https://app.example.test',
    } as never);
    expect(result.status).toBe('blocked');
    expect(result.message).toContain('LIZZY cannot execute');
    expect(result.message).not.toContain('PARIS cannot');
  });
});

describe('LIZZY registry honesty (Dec 23, 2026 audit)', () => {
  // The registry no longer advertises LIZZY for other lanes' tools
  // her scope map always denied — the listing and the authorization
  // now agree, in both directions.
  it.each([
    'applications.approve',
    'courses.edit',
    'courses.publish',
    'communications.bulkEmail',
    'deployments.autopilot',
    'risk.flagLearner',
    'risk.assignCounselor',
  ])('LIZZY is not advertised for %s and cannot use it', (tool) => {
    const definition = getAITool(tool)!;
    expect(definition.allowedAgents).not.toContain('LIZZY');
    expect(canAgentUseTool(definition, 'LIZZY')).toBe(false);
  });

  it.each([
    'courses.generate',
    'studio.engineering.execute',
    'studio.runtime.exec',
    'workflows.runTests',
    'browser.launch',
    'browser.execute',
    'devstudio.gitPush',
    'documents.sendForSignature',
    'email.sendTest',
    'communications.remind',
    'video.generate',
    'trials.manage',
  ])('LIZZY can use her queue/ops tool %s', (tool) => {
    expect(canAgentUseTool(getAITool(tool)!, 'LIZZY')).toBe(true);
  });

  it('LIZZY engineering dispatch through her engine is no longer vetoed by the scope map', async () => {
    const execute: LizzyExecutor = vi.fn(async () => ({
      ok: true, executed: true, status: 'completed' as const, message: 'dispatched',
      tool: 'studio.engineering.execute',
      payload: { repairId: '00000000-0000-4000-8000-000000000001' }, traceId: 't1',
    }));
    const store = new LaneStore('LIZZY', [row('LIZZY', {
      tool_name: 'studio.engineering.execute', command: 'fix the code',
      user_id: 'admin-1', requested_by: 'admin-1',
    })]);
    const summary = await drainLaneQueue(store, { execute, now: () => NOW }, 10, 'LIZZY');
    // The engine's receipt rules keep an accepted engineering
    // dispatch at 'running' until certification — the point here is
    // it was NOT blocked as TOOL_NOT_PERMITTED before dispatch.
    expect(summary.blocked).toBe(0);
    expect(summary.stillRunning).toBe(1);
    expect(execute).toHaveBeenCalled();
  });
});

describe('ZORA registry honesty (Dec 23, 2026 audit)', () => {
  // The registry no longer advertises ZORA for the Dev Studio
  // execution tools her scope map always denied (repair_branches /
  // testing are PARIS scopes). ZORA's Dev Studio role is
  // verification — reads plus signed verdicts — not execution.
  it.each([
    'studio.runtime.exec',
    'studio.engineering.execute',
    'workflows.runTests',
    'browser.launch',
    'browser.execute',
  ])('ZORA is not advertised for %s and cannot use it', (tool) => {
    const definition = getAITool(tool)!;
    expect(definition.allowedAgents).not.toContain('ZORA');
    expect(canAgentUseTool(definition, 'ZORA')).toBe(false);
  });

  // Her own tools now agree in both directions: the registry lists
  // her AND the scope map authorizes her (the risk pair previously
  // resolved to ELLIE's learner_support scope and vetoed her).
  it.each([
    'risk.flagLearner',
    'risk.assignCounselor',
    'compliance.findings.create',
    'compliance.remediation.create',
    'compliance.release-hold.create',
    'compliance.items.correct',
  ])('ZORA can use her compliance/risk tool %s', (tool) => {
    expect(canAgentUseTool(getAITool(tool)!, 'ZORA')).toBe(true);
  });

  // Verification reads stay hers: she still reads studio state and
  // reports when signing verdicts on other lanes' Dev Studio work.
  it.each([
    'studio.repository.status',
    'studio.runtime.files',
    'reports.run',
  ])('ZORA keeps her Dev Studio verify read %s', (tool) => {
    expect(canAgentUseTool(getAITool(tool)!, 'ZORA')).toBe(true);
  });

  // The hard denial is unchanged: certificates.issue stays unusable
  // even though the registry still lists her (credential_awards is
  // hard-denied for every agent).
  it('ZORA still cannot use certificates.issue (hard-denied scope)', () => {
    expect(canAgentUseTool(getAITool('certificates.issue')!, 'ZORA')).toBe(false);
  });
});

describe('ELLIE registry honesty (Dec 23, 2026 all-lane audit)', () => {
  // studio.engineering.execute listed ELLIE, but its repair_branches
  // scope is PARIS's lane and ELLIE's scope map denies it — she was
  // advertised for engineering execution she could never perform.
  // Engineering execution is not her work: the lane engine blocks any
  // non-LIZZY dispatch of the tool as "engineering/repair is PARIS
  // work", the engineering service is PARIS's own code
  // (lib/devstudio/engineering-execution.ts), and ELLIE's Dev Studio
  // work runs through the courses.* tools, which stay hers.
  it('ELLIE is not advertised for studio.engineering.execute and cannot use it', () => {
    const definition = getAITool('studio.engineering.execute')!;
    expect(definition.allowedAgents).not.toContain('ELLIE');
    expect(canAgentUseTool(definition, 'ELLIE')).toBe(false);
  });

  it.each([
    'courses.edit',
    'courses.publish',
    'courses.generate',
    'enrollments.create',
    'communications.remind',
    'risk.assignCounselor',
  ])('ELLIE can use her curriculum/learner tool %s', (tool) => {
    expect(canAgentUseTool(getAITool(tool)!, 'ELLIE')).toBe(true);
  });

  // risk.flagLearner is registered to ZORA alone by design (her
  // compliance act). ELLIE's scope map would authorize her under her
  // own learner_support scope, but the registry listing gates her
  // off — the reverse direction, deliberate and inert.
  it('ELLIE cannot use risk.flagLearner (registered to ZORA alone)', () => {
    expect(canAgentUseTool(getAITool('risk.flagLearner')!, 'ELLIE')).toBe(false);
  });
});

describe('PARIS registry honesty (Dec 23, 2026 all-lane audit)', () => {
  // PARIS was listed on ELLIE's curriculum tools and LIZZY's ops
  // tools while his scope map denies those lanes' scopes outright —
  // the same false advertisement the LIZZY/ZORA audits removed for
  // their lanes. The listings are gone; his authorization is
  // unchanged (the union rule in canAgentUseTool plus the scope
  // denial produced false before, and still does).
  it.each([
    'courses.edit',
    'courses.publish',
    'video.generate',
    'trials.manage',
  ])('PARIS is not advertised for %s and cannot use it', (tool) => {
    const definition = getAITool(tool)!;
    expect(definition.allowedAgents).not.toContain('PARIS');
    expect(canAgentUseTool(definition, 'PARIS')).toBe(false);
  });

  it.each([
    'studio.runtime.exec',
    'studio.engineering.execute',
    'workflows.runTests',
    'browser.launch',
    'browser.execute',
    'applications.approve',
    'enrollments.create',
    'communications.remind',
    'communications.bulkEmail',
    'deployments.autopilot',
  ])('PARIS can use his engineering/intake tool %s', (tool) => {
    expect(canAgentUseTool(getAITool(tool)!, 'PARIS')).toBe(true);
  });

  // The one union grant: devstudio.gitPush is registered to LIZZY,
  // but PARIS reaches it through the union listing rule under his
  // OWN pull_requests scope. Pinned as intended.
  it('PARIS reaches devstudio.gitPush via the union rule under his own scope', () => {
    const definition = getAITool('devstudio.gitPush')!;
    expect(definition.allowedAgents).not.toContain('PARIS');
    expect(canAgentUseTool(definition, 'PARIS')).toBe(true);
  });

  // The recorded exception: PARIS stays listed on courses.generate
  // (the combined-PARIS Dev Studio surface's governed-builder
  // repertoire, pinned by paris-course-integration.test.ts) — a
  // listing, not an executability grant. He still cannot use it;
  // ELLIE authors it and LIZZY dispatches it.
  it('PARIS stays listed on courses.generate but still cannot use it', () => {
    const definition = getAITool('courses.generate')!;
    expect(definition.allowedAgents).toContain('PARIS');
    expect(canAgentUseTool(definition, 'PARIS')).toBe(false);
    expect(canAgentUseTool(definition, 'ELLIE')).toBe(true);
    expect(canAgentUseTool(definition, 'LIZZY')).toBe(true);
  });
});

describe('all-lane capability matrix (Dec 23, 2026 audit)', () => {
  const AGENTS = ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'] as const;
  // The complete, closed list of advertised write pairs that do not
  // authorize. Every entry is a recorded intent, not cross-lane
  // drift: the PARIS x courses.generate listing exception (above),
  // scopes hard-denied for every agent (human-only money, credential
  // and deletion surfaces), and database_administration, granted to
  // no agent (migrations stay super_admin + human confirmation).
  // Any new pair appearing here fails this test — the mismatch class
  // (LIZZY 6, ZORA 7, ELLIE/PARIS 6) cannot silently regrow.
  const ADVERTISED_BUT_UNAUTHORIZED = [
    'PARIS x courses.generate',
    'LIZZY x quickbooks.syncPayroll',
    'LIZZY x quickbooks.syncExpenses',
    'LIZZY x payouts.markPaid',
    'LIZZY x certificates.issue',
    'ZORA x certificates.issue',
    'LIZZY x migrations.rollback',
    'LIZZY x migrations.run',
    'LIZZY x migrations.applyAll',
  ];

  it('every advertised write pair authorizes, except the pinned exceptions', () => {
    const exceptions: string[] = [];
    for (const tool of AI_TOOL_REGISTRY) {
      if (tool.classification !== 'write') continue;
      for (const agent of AGENTS) {
        if (!tool.allowedAgents.includes(agent)) continue;
        if (!authorizeAgentWrite(agent, tool.name).allowed) exceptions.push(`${agent} x ${tool.name}`);
      }
    }
    expect(exceptions.sort()).toEqual([...ADVERTISED_BUT_UNAUTHORIZED].sort());
  });

  it('every authorization resolves to a scope the agent itself is granted', () => {
    for (const tool of AI_TOOL_REGISTRY) {
      if (tool.classification !== 'write') continue;
      for (const agent of AGENTS) {
        const auth = authorizeAgentWrite(agent, tool.name);
        if (auth.allowed) {
          expect(AGENT_WRITE_CAPABILITIES[agent].allowed).toContain(auth.scope);
        }
      }
    }
  });

  it('no unlisted agent can use a write tool, except PARIS\'s pinned union grant', () => {
    const unionGrants: string[] = [];
    for (const tool of AI_TOOL_REGISTRY) {
      if (tool.classification !== 'write') continue;
      for (const agent of AGENTS) {
        if (!tool.allowedAgents.includes(agent) && canAgentUseTool(tool, agent)) {
          unionGrants.push(`${agent} x ${tool.name}`);
        }
      }
    }
    expect(unionGrants).toEqual(['PARIS x devstudio.gitPush']);
  });

  it('no tool advertises the ROUTER identity', () => {
    for (const tool of AI_TOOL_REGISTRY) {
      expect(tool.allowedAgents).not.toContain('ROUTER');
    }
  });
});

describe('registry honesty', () => {
  it('no fabricated endpoints or heartbeat; health unverified until a real heartbeat', () => {
    const registry = new AgentRegistry();
    for (const agent of registry.getAllAgents()) {
      expect(agent.status).toBe(AgentStatus.ACTIVE); // enabled in config; health below is the unverified part
      expect(agent.endpoint).toBeNull();
    }
    expect(registry.getAvailableAgents()).toEqual([]);
    expect(registry.isHealthy()).toBe(false);
    expect(Object.values(registry.getHealth()).every((h) => h.status === AgentStatus.UNVERIFIED && h.lastHeartbeat === undefined)).toBe(true);
    expect(() => registry.selectAgent('OPS' as never)).toThrow(/No agent available/);
  });
});

describe('ELLIE checks + ZORA alarm (pure)', () => {
  it('dropout score and pace flag', () => {
    expect(dropoutScore(0, 5)).toBe(0);
    expect(dropoutScore(30, 0)).toBe(100);
    expect(lessonPaceFlag({ enrolledDays: 3, completedLast14d: 0 })).toBe('on_pace');
    expect(lessonPaceFlag({ enrolledDays: 30, completedLast14d: 0 })).toBe('stalled');
    expect(lessonPaceFlag({ enrolledDays: 30, completedLast14d: 1 })).toBe('slow');
  });
  it('missing ZORA secret alarms, present secret does not', () => {
    expect(zoraSecretStatus(undefined).configured).toBe(false);
    expect(zoraSecretStatus('').alarm).toContain('ZORA_VERIFICATION_SECRET_MISSING');
    expect(zoraSecretStatus('x'.repeat(32))).toEqual({ configured: true, alarm: null });
  });
});

// Minimal chainable fake for job_queue consumer.
function fakeDb(jobs: Array<Record<string, any>>) {
  const notifications: Array<Record<string, any>> = [];
  const makeQuery = (table: string) => {
    const q: any = { table, filters: [] as Array<[string, any]>, patch: null as any };
    q.select = () => q;
    q.in = (col: string, vals: any[]) => { q.filters.push([col, vals]); return q; };
    q.eq = (col: string, val: any) => { q.filters.push([col, val]); return q; };
    q.lte = () => q; q.lt = () => q; q.order = () => q; q.limit = () => q;
    q.update = (patch: any) => { q.patch = patch; return q; };
    q.upsert = async (row: any) => { notifications.push(row); return { error: null }; };
    const matches = (job: any) => q.filters.every(([col, val]: any) =>
      Array.isArray(val) ? val.includes(job[col]) : job[col] === val);
    q.maybeSingle = async () => {
      const job = jobs.find(matches);
      if (!job) return { data: null, error: null };
      if (q.patch) Object.assign(job, q.patch);
      return { data: { id: job.id }, error: null };
    };
    q.then = (resolve: any) => {
      if (q.patch) {
        const hit = jobs.filter(matches);
        hit.forEach((job) => Object.assign(job, q.patch));
        resolve({ data: hit.map((j) => ({ id: j.id })), error: null });
      } else {
        resolve({ data: jobs.filter(matches), error: null });
      }
    };
    return q;
  };
  return { db: { from: (table: string) => makeQuery(table) }, notifications };
}

describe('job_queue consumer', () => {
  it('sends welcome email, expires stale welcome, notifies certificate', async () => {
    const jobs = [
      { id: 'j1', type: 'welcome_email', status: 'pending', attempts: 0, run_after: NOW.toISOString(), created_at: NOW.toISOString(), payload: { email: 'a@example.test', firstName: 'A', programName: 'HVAC', step: 'day1' } },
      { id: 'j2', type: 'welcome_email', status: 'pending', attempts: 0, run_after: '2026-11-01T00:00:00.000Z', created_at: '2026-11-01T00:00:00.000Z', payload: { email: 'b@example.test', step: 'day3' } },
      { id: 'j3', type: 'certificate_issued', status: 'pending', attempts: 0, run_after: NOW.toISOString(), created_at: NOW.toISOString(), payload: { certificateId: 'cert-1', learnerId: 'learner-1', credentialName: 'EPA 608' } },
    ];
    const { db, notifications } = fakeDb(jobs);
    const sendEmail = vi.fn(async () => true);
    const result = await processJobQueue(db as never, { sendEmail, now: () => NOW });
    expect(result).toMatchObject({ completed: 2, expired: 1, failed: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(1);
    expect(jobs.map((j) => j.status)).toEqual(['completed', 'failed', 'completed']);
  });

  it('failed send retries with backoff, then fails at budget', async () => {
    const jobs = [{ id: 'j9', type: 'send_email', status: 'pending', attempts: 4, max_attempts: 5, run_after: NOW.toISOString(), created_at: NOW.toISOString(), payload: { to: 'x@example.test', subject: 'Hi', html: '<p>hi</p>' } }];
    const { db } = fakeDb(jobs);
    const result = await processJobQueue(db as never, { sendEmail: async () => false, now: () => NOW });
    expect(result.failed).toBe(1);
    expect(jobs[0].status).toBe('failed');
  });
});
