// @vitest-environment jsdom
/**
 * Item 9 — Studio chat intake + engineering doors (Dec 28, 2026).
 *
 * Root cause pinned here: the Studio chat route returned 503
 * OWNED_MODEL_UNAVAILABLE from its owned-engine probe BEFORE any
 * persistence, and the chat surface had no repair-filing path at all —
 * so an engineering filing attempted in chat evaporated (no
 * paris_code_repairs row, no paris_repair_events 'intake' event).
 * The fix files explicit repair requests through the ONE intake
 * (enqueueEngineeringRepair → enqueueParisRepair) BEFORE the probe.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  rate: vi.fn(),
  probe: vi.fn(),
  enqueue: vi.fn(),
  stream: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: h.auth }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: h.rate }));
vi.mock('@/lib/audit/withApiAudit', () => ({
  withApiAudit: (_name: string, handler: unknown) => handler,
}));
vi.mock('@/lib/ai/providers/owned-model-health.mjs', () => ({ probeOwnedModel: h.probe }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChatStream: h.stream }));
vi.mock('@/lib/devstudio/engineering-execution', () => ({
  enqueueEngineeringRepair: h.enqueue,
}));
vi.mock('@/lib/devstudio/studio-team-review-admission', () => ({
  admitStudioTeamReview: vi.fn(async () => new Response('', { status: 500 })),
}));
vi.mock('@/lib/platform/rag', () => ({ getRAGContext: vi.fn(async () => '') }));
vi.mock('@/lib/studio/master-runtime', () => ({
  createMasterStudioRun: vi.fn(async () => ({
    run: { id: 'run' },
    plan: { id: 'plan', steps: [] },
  })),
}));
vi.mock('@/lib/devstudio/studio-run', () => ({ appendStudioRunEvent: vi.fn(async () => {}) }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ from: h.from }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock('@/lib/secrets', () => ({ hydrateProcessEnv: async () => {} }));
vi.mock('@/lib/devstudio/ultimate-course-control', () => ({
  DevStudioUltimateCourseControl: class {},
}));
vi.mock('@/lib/studio/runtime-command', () => ({ executeStudioCommand: vi.fn() }));
vi.mock('@/lib/devstudio/paris-ledger-status', () => ({
  readParisLedgerStatusWithRemedy: vi.fn(async () => ''),
}));
vi.mock('@/lib/devstudio/browser-audit', () => ({ runStudioBrowserAudit: vi.fn() }));
vi.mock('@/lib/platform/knowledge-graph', () => ({
  ROUTE_DEPENDENCIES: {},
  lookupRoute: () => null,
  lookupTable: () => [],
}));
vi.mock('@/lib/platform/system-registry', () => ({
  PROGRAM_REGISTRY: [],
  getProgramBySlug: () => null,
}));
vi.mock('@/lib/platform/admin-ai-assistant', () => ({
  buildAdminAiSystemPrompt: () => 'system',
  isOperationalDiagnosticRequest: () => false,
}));
vi.mock('@/lib/devstudio/platform-control-plane', () => ({ getAiCharterContext: () => '' }));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { POST } from '@/apps/admin/app/api/admin/dev-studio/chat/route';
import {
  extractEngineeringRepairGoal,
  isEngineeringRepairRequest,
} from '@/lib/devstudio/engineering-intent';

const REPAIR_ID = '33333333-3333-4333-8333-333333333333';
const KEY = '11111111-1111-4111-8111-111111111111';

function chatRequest(body: Record<string, unknown>, key?: string) {
  return new NextRequest('http://localhost/api/admin/dev-studio/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    body: JSON.stringify({ provider: 'elevate', ...body }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.mockResolvedValue({ userId: 'operator', id: 'operator' });
  h.rate.mockResolvedValue(null);
  h.probe.mockResolvedValue({ verified: false, status: 'unavailable', configured: true });
  h.enqueue.mockResolvedValue({ id: REPAIR_ID });
  h.from.mockImplementation(() => ({ insert: async () => ({ error: null }) }));
  h.stream.mockImplementation(async function* () {
    yield 'A normal answer';
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('engineering filing intent', () => {
  it('recognises explicit filings and extracts the goal', () => {
    expect(extractEngineeringRepairGoal('/repair The phone screen shows a dead number')).toBe(
      'The phone screen shows a dead number',
    );
    expect(extractEngineeringRepairGoal('File a repair: the deploy button does nothing')).toBe(
      'the deploy button does nothing',
    );
    expect(extractEngineeringRepairGoal('repair: Studio chat loses filings')).toBe(
      'Studio chat loses filings',
    );
    expect(isEngineeringRepairRequest('Queue a PARIS repair for the broken link')).toBe(true);
  });
  it('never files ordinary discussion', () => {
    for (const text of [
      'How would we fix the barber page?',
      'What is wrong with the repair queue?',
      'Discuss repairs and compliance together.',
      'Tell me about the HVAC program.',
    ]) {
      expect(isEngineeringRepairRequest(text)).toBe(false);
    }
  });
});

describe('Studio chat door — filing survives a degraded engine', () => {
  it('files through the one intake BEFORE the engine probe can refuse it', async () => {
    const reply = await POST(
      chatRequest({ message: '/repair The install phone screen shows a number that does not work' }, KEY),
    );
    expect(reply.status).toBe(202);
    expect(h.enqueue).toHaveBeenCalledTimes(1);
    expect(h.enqueue).toHaveBeenCalledWith({
      actorId: 'operator',
      goal: 'The install phone screen shows a number that does not work',
      fingerprint: `studio-chat:operator:${KEY}`,
    });
    const body = await reply.text();
    expect(body).toContain(REPAIR_ID);
    expect(body).toContain('queued');
    expect(body).toContain('"engineeringRepairFiled":true');
    expect(h.stream).not.toHaveBeenCalled();
  });

  it('files a structured engineeringTask even when the chat text is conversational', async () => {
    const reply = await POST(
      chatRequest({ message: 'please handle this', engineeringTask: 'Fix the broken deploy button' }),
    );
    expect(reply.status).toBe(202);
    expect(h.enqueue).toHaveBeenCalledWith({ actorId: 'operator', goal: 'Fix the broken deploy button' });
    expect(await reply.text()).toContain(REPAIR_ID);
  });

  it('a failed intake is an honest 503 that claims nothing was queued', async () => {
    h.enqueue.mockRejectedValueOnce(new Error('db down'));
    const reply = await POST(chatRequest({ message: '/repair Anything' }));
    expect(reply.status).toBe(503);
    const body = await reply.json();
    expect(body.code).toBe('ENGINEERING_INTAKE_FAILED');
    expect(body.error).toContain('nothing was queued');
  });

  it('ordinary chat is unchanged: engine down still 503s and files nothing', async () => {
    const reply = await POST(chatRequest({ message: 'What programs do we offer?' }));
    expect(reply.status).toBe(503);
    expect((await reply.json()).code).toBe('OWNED_MODEL_UNAVAILABLE');
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it('happy path: engine up, ordinary chat streams and files nothing', async () => {
    h.probe.mockResolvedValue({ verified: true });
    const reply = await POST(chatRequest({ message: 'What programs do we offer?' }));
    expect(reply.status).toBe(200);
    expect(await reply.text()).toContain('A normal answer');
    expect(h.enqueue).not.toHaveBeenCalled();
  });

  it('happy path filing: engine up, an explicit filing still files instead of chatting', async () => {
    h.probe.mockResolvedValue({ verified: true });
    const reply = await POST(chatRequest({ message: 'File a repair: the Studio tools list is missing Engineering' }));
    expect(reply.status).toBe(202);
    expect(h.enqueue).toHaveBeenCalledTimes(1);
    expect(h.stream).not.toHaveBeenCalled();
  });
});
