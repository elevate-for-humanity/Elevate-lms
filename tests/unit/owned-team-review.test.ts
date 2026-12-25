import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ chat: vi.fn() }));
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: mock.chat }));
import { elevateCompletionBudget } from '@/lib/ai/providers/elevate';
import { isOwnedTeamReviewRequest, runOwnedTeamReview } from '@/lib/devstudio/owned-team-review';

const roles = ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'] as const;
const input = { brief: 'Review a reusable course workbook.', correlationId: 'job-A' };
const result = (role: string) => ({
  provider: 'elevate',
  model: 'elevate-admin-runtime',
  content: `specific ${role} assessment`,
});
beforeEach(() => {
  mock.chat.mockReset();
  mock.chat.mockImplementation(async (opts) => result(opts.correlationId.split(':').at(-1)));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('explicit internal team request', () => {
  it.each([
    '/team review the program',
    '/team',
    'Could you please consult the internal team on this?',
    'Ask all four owned roles to review this',
    'Have PARIS, ELLIE, LIZZY, and ZORA review this',
  ])('recognizes %s', (text) => {
    expect(isOwnedTeamReviewRequest(text)).toBe(true);
  });
  it.each([
    'Tell me about the internal team',
    'Do not consult the internal team',
    '/teamwork',
    'ask the team about PARIS',
    'ask PARIS, ELLIE, ELLIE, and ZORA to handle this',
    'Can you fix the workbook and its approvals?',
    'Compare Gemini and Claude',
    'What does /team do?',
  ])('ordinary text does not trigger work: %s', (text) => {
    expect(isOwnedTeamReviewRequest(text)).toBe(false);
  });
});

describe('owned-only PARIS team review', () => {
  it('requests four distinct roles serially and synthesizes only attributable results on the owned gateway', async () => {
    const out = await runOwnedTeamReview(input);
    expect(mock.chat).toHaveBeenCalledTimes(5);
    let active = 0;
    const prompts = new Set();
    for (const [i, [opts]] of mock.chat.mock.calls.entries()) {
      expect(opts.providerPolicy).toBe('owned-only');
      expect(opts.tools).toBeUndefined();
      expect(opts.signal).toBeInstanceOf(AbortSignal);
      if (i < 4) {
        expect(opts.messages).toHaveLength(2);
        expect(opts.messages[1].content).toBe(input.brief);
        expect(opts.messages[0].content).toContain(`Your role is ${roles[i]}`);
        expect(opts.correlationId).toBe(`${input.correlationId}:team:${roles[i]}`);
        prompts.add(opts.messages[0].content);
      } else {
        for (const role of roles) expect(opts.messages[2].content).toContain(result(role).content);
      }
      active++;
    }
    expect(active).toBe(5);
    expect(prompts.size).toBe(4);
    expect(out).toMatchObject({ roles, complete: true, synthesisModel: 'elevate-admin-runtime' });
    expect(out.content).toContain('Roles that contributed: PARIS, ELLIE, LIZZY, ZORA.');
    expect(out.contributions.map((draft) => draft.content)).toEqual(
      roles.map((role) => result(role).content),
    );
  });

  it('rejects empty, substituted and failed drafts and names the single genuine contributor', async () => {
    mock.chat
      .mockRejectedValueOnce(new Error('no connection'))
      .mockResolvedValueOnce({ ...result('ELLIE'), provider: 'openai' })
      .mockResolvedValueOnce({ ...result('LIZZY'), content: '  ' });
    const out = await runOwnedTeamReview(input);
    expect(out).toMatchObject({
      roles: ['ZORA'],
      complete: false,
      synthesisModel: 'elevate-admin-runtime',
    });
    expect(out.content).toContain('No response from PARIS, ELLIE, LIZZY.');
    expect(mock.chat.mock.calls[4]![0].messages.at(-1).content).not.toContain(
      'specific ELLIE assessment',
    );
  });

  it('does not call synthesis or credit any role when all roles are unavailable', async () => {
    mock.chat.mockRejectedValue(new Error('offline'));
    const out = await runOwnedTeamReview(input);
    expect(mock.chat).toHaveBeenCalledTimes(4);
    expect(out).toMatchObject({ complete: false, roles: [], contributions: [] });
    expect(out.synthesisModel).toBeUndefined();
  });

  it('preserves real role replies and marks incomplete when final synthesis fails, then resumes synthesis without replaying them', async () => {
    mock.chat.mockImplementation(async (opts) => {
      const r = opts.correlationId.split(':').at(-1);
      if (r === 'synthesis') throw new Error('offline');
      return result(r);
    });
    const previous = await runOwnedTeamReview(input);
    expect(previous).toMatchObject({ roles, complete: false });
    expect(previous.content).toContain('could not complete the synthesis');
    mock.chat.mockReset().mockResolvedValue(result('synthesis'));
    const out = await runOwnedTeamReview({ ...input, previous });
    expect(mock.chat).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ roles, complete: true });
    expect(await runOwnedTeamReview({ ...input, previous: out })).toBe(out);
    expect(mock.chat).toHaveBeenCalledTimes(1);
  });

  it('resumes only missing roles on a server-validated partial receipt', async () => {
    mock.chat.mockRejectedValueOnce(new Error('network'));
    const previous = await runOwnedTeamReview(input);
    mock.chat.mockClear();
    const out = await runOwnedTeamReview({ ...input, previous });
    expect(out.roles).toEqual(roles);
    expect(mock.chat.mock.calls.map(([opts]) => opts.correlationId)).toEqual([
      'job-A:team:PARIS',
      'job-A:team:synthesis',
    ]);
  });

  it('checkpoints each new real contribution before the next inference and propagates write failures', async () => {
    const checkpoints: string[][] = [];
    const onContribution = vi.fn(async (drafts: { role: string }[]) => {
      checkpoints.push(drafts.map((d) => d.role));
      if (drafts.length === 2) throw new Error('durable save failed');
    });
    await expect(runOwnedTeamReview({ ...input, onContribution })).rejects.toThrow(
      'durable save failed',
    );
    expect(mock.chat).toHaveBeenCalledTimes(2);
    expect(checkpoints).toEqual([['PARIS'], ['PARIS', 'ELLIE']]);
  });

  it('forwards cancellation and halts future roles on client disconnect', async () => {
    const ctrl = new AbortController();
    mock.chat.mockImplementationOnce(async (opts) => {
      ctrl.abort();
      expect(opts.signal.aborted).toBe(true);
      return result('PARIS');
    });
    await expect(runOwnedTeamReview({ ...input, signal: ctrl.signal })).rejects.toThrow();
    expect(mock.chat).toHaveBeenCalledTimes(1);
  });

  it('gives later roles time when one transport stalls and excludes its late answer from synthesis', async () => {
    const timers: Array<{ duration: number; controller: AbortController }> = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((duration) => {
      const controller = new AbortController();
      timers.push({ duration, controller });
      return controller.signal;
    });
    mock.chat.mockImplementationOnce(() => {
      queueMicrotask(() => timers[1]!.controller.abort());
      return new Promise(() => {});
    });
    const out = await runOwnedTeamReview(input);
    expect(timers[0]!.duration).toBe(270000);
    expect(timers[1]!.duration).toBeLessThanOrEqual(54000);
    expect(out.roles).toEqual(['ELLIE', 'LIZZY', 'ZORA']);
    expect(out.complete).toBe(false);
  });

  it('bounds the actual owned synthesis and never repeats the 8,000-character brief', async () => {
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '8192');
    const brief = 'z'.repeat(8000);
    mock.chat.mockImplementation(async (opts) => {
      expect(elevateCompletionBudget(opts)).toBe(opts.maxTokens);
      return { ...result('owned'), content: 'draft'.repeat(4000) };
    });
    const out = await runOwnedTeamReview({ ...input, brief });
    expect(out.complete).toBe(true);
    const synthesis = mock.chat.mock.calls.at(-1)![0].messages;
    expect(
      synthesis
        .map((m: { content: string }) => m.content)
        .join(' ')
        .split(brief),
    ).toHaveLength(2);
    expect(out.contributions.every((d) => d.content.length <= 1600)).toBe(true);
  });

  it('requires an actionable bounded brief and fails early on a small configured context', async () => {
    for (const brief of ['/team', '', 'z'.repeat(8001)])
      await expect(runOwnedTeamReview({ ...input, brief })).rejects.toThrow('brief');
    vi.stubEnv('ELEVATE_LLM_CONTEXT_TOKENS', '2048');
    await expect(runOwnedTeamReview({ ...input, brief: 'x'.repeat(8000) })).rejects.toThrow(
      'too large',
    );
    expect(mock.chat).not.toHaveBeenCalled();
  });
});
