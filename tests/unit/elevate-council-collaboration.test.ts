import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  aiChat: vi.fn(),
  requireAdminClient: vi.fn(),
  getCouncilAdvisors: vi.fn(),
  getRequestedCouncilAdvisors: vi.fn(),
  requestCouncilAdvice: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: mocks.requireAdminClient }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: mocks.aiChat }));
vi.mock('@/lib/ai/council-advisors', () => ({
  getCouncilAdvisors: mocks.getCouncilAdvisors,
  getRequestedCouncilAdvisors: mocks.getRequestedCouncilAdvisors,
  requestCouncilAdvice: mocks.requestCouncilAdvice,
  councilAdvisorRoles: { openai: 'Propose', anthropic: 'Review', gemini: 'Check', groq: 'Verify' },
}));
import { ElevateProvider, elevateCompletionBudget } from '@/lib/ai/providers/elevate';
import {
  CouncilSynthesisError,
  getElevateCouncilAvailability,
  runElevateCouncil,
} from '@/lib/ai/elevate-council';

const privateChat = {
  messages: [{ role: 'user' as const, content: 'private student discussion' }],
  systemPrompt: 'private charter and retrieved records',
};
const collaboration = {
  taskBrief: 'Compare public lesson formats.',
  actorId: 'f2605623-5ac9-41f5-b29c-f7d9b5787246',
  requestId: '71618e0d-e82b-4686-9662-91e29126d0f3',
};
const providers = ['openai', 'anthropic', 'gemini'];
function reply(provider: string) {
  return {
    provider,
    status: 'fulfilled',
    model: `${provider}-model`,
    content: `${provider} draft`,
    requestId: `${provider}-receipt`,
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(ElevateProvider.prototype, 'isAvailable').mockReturnValue(true);
  mocks.requireAdminClient.mockResolvedValue({});
  mocks.getCouncilAdvisors.mockReturnValue(providers);
  mocks.getRequestedCouncilAdvisors.mockReturnValue(providers);
  mocks.requestCouncilAdvice.mockImplementation(async ({ provider }) => reply(provider));
  mocks.aiChat.mockResolvedValue({ provider: 'elevate', model: 'owned', content: 'Synthesis' });
});

describe('PARIS council collaboration', () => {
  it('runs each participant once on only the shared brief and supplies all distinct drafts to one owned synthesis', async () => {
    const result = await runElevateCouncil({ ...privateChat, collaboration });
    expect(mocks.requestCouncilAdvice.mock.calls.map(([input]) => input.provider)).toEqual(
      providers,
    );
    for (const [input] of mocks.requestCouncilAdvice.mock.calls) {
      expect(input).toStrictEqual({
        provider: expect.any(String),
        brief: collaboration.taskBrief,
        actorId: collaboration.actorId,
        jobId: collaboration.requestId,
        signal: expect.any(AbortSignal),
        db: {},
      });
      expect(JSON.stringify(input)).not.toContain('private');
    }
    expect(mocks.aiChat).toHaveBeenCalledTimes(1);
    const synthesis = mocks.aiChat.mock.calls[0]![0];
    expect(synthesis).toMatchObject({
      providerPolicy: 'owned-only',
      correlationId: collaboration.requestId,
    });
    expect(JSON.stringify(synthesis.messages)).toContain(privateChat.systemPrompt);
    expect(synthesis.messages).toContainEqual(privateChat.messages[0]);
    for (const provider of providers)
      expect(synthesis.messages.at(-1).content).toContain(`${provider} draft`);
    expect(result).toMatchObject({
      provider: 'elevate',
      mode: 'collaborative',
      contributors: providers,
      degraded: false,
      collaborationStatus: 'complete',
    });
    expect(result.outcomes.map((o) => [o.role, o.status, o.requestId])).toEqual(
      providers.map((p, i) => [['Propose', 'Review', 'Check'][i], 'fulfilled', `${p}-receipt`]),
    );
  });

  it('keeps earlier private chat requests owned and never reserves a paid participant from conversation history', async () => {
    const result = await runElevateCouncil(privateChat);
    expect(result).toMatchObject({
      mode: 'owned-only',
      contributors: [],
      outcomes: [],
      collaborationStatus: 'not-requested',
      degraded: false,
    });
    expect(mocks.aiChat.mock.calls[0]![0].providerPolicy).toBe('owned-only');
    expect(mocks.getCouncilAdvisors).not.toHaveBeenCalled();
    expect(mocks.requireAdminClient).not.toHaveBeenCalled();
    expect(mocks.requestCouncilAdvice).not.toHaveBeenCalled();
  });

  it('reports unavailable, approved but empty, and successful participants separately', async () => {
    mocks.getCouncilAdvisors.mockReturnValue(['anthropic', 'gemini']);
    mocks.requestCouncilAdvice.mockImplementation(async ({ provider }) => ({
      ...reply(provider),
      content: provider === 'gemini' ? '  ' : 'Draft',
    }));
    expect(getElevateCouncilAvailability()).toEqual({
      openai: false,
      anthropic: true,
      gemini: true,
      groq: false,
    });
    const result = await runElevateCouncil({ ...privateChat, collaboration });
    expect(result).toMatchObject({
      contributors: ['anthropic'],
      collaborationStatus: 'single-advisor',
      degraded: true,
    });
    expect(result.outcomes.map((o) => o.status)).toEqual(['unavailable', 'fulfilled', 'failed']);
  });

  it('discloses budget denial and never accepts a substitute provider as the assigned adviser', async () => {
    mocks.requestCouncilAdvice.mockImplementation(async ({ provider }) =>
      provider === 'openai' ? { provider, status: 'budget_exceeded' } : reply('groq'),
    );
    const result = await runElevateCouncil({ ...privateChat, collaboration });
    expect(result).toMatchObject({
      contributors: [],
      collaborationStatus: 'unavailable',
      degraded: true,
    });
    expect(result.outcomes.map((o) => o.status)).toEqual(['budget_exceeded', 'failed', 'failed']);
    expect(mocks.requestCouncilAdvice).toHaveBeenCalledTimes(3);
  });

  it('honors the optional fourth adviser and treats a transport failure as a partial result', async () => {
    mocks.getCouncilAdvisors.mockReturnValue([...providers, 'groq']);
    mocks.getRequestedCouncilAdvisors.mockReturnValue([...providers, 'groq']);
    mocks.requestCouncilAdvice.mockImplementation(async ({ provider }) => {
      if (provider === 'gemini') throw new Error('provider failed');
      return reply(provider);
    });
    const result = await runElevateCouncil({ ...privateChat, collaboration });
    expect(result).toMatchObject({
      contributors: ['openai', 'anthropic', 'groq'],
      collaborationStatus: 'partial',
      degraded: true,
    });
    expect(result.outcomes.find((o) => o.provider === 'gemini')?.status).toBe('failed');
  });

  it('retains a requested but unconfigured fourth advisor and excludes providers deliberately outside the roster', async () => {
    mocks.getRequestedCouncilAdvisors.mockReturnValue(['gemini', 'groq']);
    mocks.getCouncilAdvisors.mockReturnValue(['gemini']);
    const result = await runElevateCouncil({ ...privateChat, collaboration });
    expect(result.contributors).toEqual(['gemini']);
    expect(result.outcomes.map((o) => [o.provider, o.status])).toEqual([
      ['gemini', 'fulfilled'],
      ['groq', 'unavailable'],
    ]);
    expect(result).toMatchObject({ collaborationStatus: 'single-advisor', degraded: true });
    mocks.getRequestedCouncilAdvisors.mockReturnValue([]);
    mocks.getCouncilAdvisors.mockReturnValue([]);
    expect(await runElevateCouncil({ ...privateChat, collaboration })).toMatchObject({
      outcomes: [],
      degraded: true,
      collaborationStatus: 'unavailable',
    });
  });

  it('rejects absent or overlong explicit briefs instead of using private history', async () => {
    for (const taskBrief of [' ', 'x'.repeat(8001)]) {
      await expect(
        runElevateCouncil({ ...privateChat, collaboration: { ...collaboration, taskBrief } }),
      ).rejects.toThrow('shared brief');
    }
    expect(mocks.requestCouncilAdvice).not.toHaveBeenCalled();
    expect(mocks.aiChat).not.toHaveBeenCalled();
  });

  it('cancels subsequent paid calls and synthesis on disconnect', async () => {
    const ctrl = new AbortController();
    mocks.requestCouncilAdvice.mockImplementationOnce(async () => {
      ctrl.abort();
      return reply('openai');
    });
    await expect(
      runElevateCouncil({ ...privateChat, collaboration, signal: ctrl.signal }),
    ).rejects.toThrow();
    expect(mocks.requestCouncilAdvice).toHaveBeenCalledTimes(1);
    expect(mocks.aiChat).not.toHaveBeenCalled();
  });

  it('fits the maximum shared brief and four full replies into the real 8192-token owned context, without repeating the brief', async () => {
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '8192');
    try {
      const taskBrief = 'X'.repeat(8000);
      mocks.getCouncilAdvisors.mockReturnValue([...providers, 'groq']);
      mocks.getRequestedCouncilAdvisors.mockReturnValue([...providers, 'groq']);
      mocks.requestCouncilAdvice.mockImplementation(async ({ provider }) => ({
        ...reply(provider),
        content: `${provider}-first` + 'Q'.repeat(8192),
      }));
      await runElevateCouncil({
        ...privateChat,
        messages: [{ role: 'user', content: taskBrief }],
        collaboration: { ...collaboration, taskBrief },
      });
      const final = mocks.aiChat.mock.calls[0]![0];
      expect(
        final.messages
          .map((m: { content: string }) => m.content)
          .join(' ')
          .split(taskBrief),
      ).toHaveLength(2);
      expect(elevateCompletionBudget(final)).toBe(1800);
      for (const name of [...providers, 'groq'])
        expect(final.messages.at(-1).content).toContain(name + '-first');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('detects an impossible synthesis context or absent owned configuration before any paid call', async () => {
    await expect(
      runElevateCouncil({ ...privateChat, systemPrompt: 'P'.repeat(80000), collaboration }),
    ).rejects.toThrow('too large');
    vi.spyOn(ElevateProvider.prototype, 'isAvailable').mockReturnValue(false);
    await expect(runElevateCouncil({ ...privateChat, collaboration })).rejects.toThrow(
      'synthesis provider is unavailable',
    );
    expect(mocks.requestCouncilAdvice).not.toHaveBeenCalled();
  });

  it('retains actual adviser receipts without exposing content when owned synthesis fails', async () => {
    mocks.aiChat.mockRejectedValue(new Error('private exception'));
    const failure = await runElevateCouncil({ ...privateChat, collaboration }).catch(
      (error) => error,
    );
    expect(failure).toBeInstanceOf(CouncilSynthesisError);
    expect(failure.outcomes.map((o: { requestId: string }) => o.requestId)).toEqual(
      providers.map((p) => p + '-receipt'),
    );
    expect(JSON.stringify(failure)).not.toContain('draft');
    expect(failure.message).not.toContain('private exception');
  });

  it('requires real owned final output before completing the joint request', async () => {
    mocks.aiChat.mockResolvedValue({
      provider: 'openai',
      model: 'external',
      content: 'substituted',
    });
    await expect(runElevateCouncil({ ...privateChat, collaboration })).rejects.toThrow(
      'complete the final synthesis',
    );
    mocks.aiChat.mockResolvedValue({ provider: 'elevate', model: 'owned', content: '  ' });
    await expect(runElevateCouncil(privateChat)).rejects.toThrow('complete the final synthesis');
  });
});
