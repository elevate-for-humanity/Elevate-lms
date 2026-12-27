import type { AIProvider, ChatCompletionOptions, ChatCompletionResult } from '../types';
import { normalizeStructuredOutput } from './structured-output';

function configuredModel(): string {
  const model = process.env.CLOUDFLARE_AI_MODEL?.trim();
  if (!model) {
    throw new Error('CLOUDFLARE_AI_MODEL is not configured');
  }
  if (!model.startsWith('@cf/')) {
    throw new Error('CLOUDFLARE_AI_MODEL must be a Cloudflare Workers AI model identifier');
  }
  return model;
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    try { return JSON.stringify(value); } catch { return ''; }
  }
  return value == null ? '' : String(value);
}

function gatewayId(): string {
  return process.env.AI_GATEWAY_ID?.trim() || 'default';
}

/**
 * Whether the Workers AI serving credentials (account + token) are
 * configured, independent of which model CLOUDFLARE_AI_MODEL names.
 * Exact-model lanes (Invicta customer runs) select the model per job,
 * so their availability check is the credential pair, not the
 * platform's configured default model.
 */
export function cloudflareCredentialsConfigured(): boolean {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = (process.env.CLOUDFLARE_AI_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN)?.trim();
  return Boolean(accountId && token && accountId.length > 8 && token.length > 10);
}

function usageFromPayload(payload: any): ChatCompletionResult['usage'] {
  const raw = payload?.result?.usage;
  if (!raw) return undefined;
  const promptTokens = raw.prompt_tokens;
  const completionTokens = raw.completion_tokens;
  const totalTokens = raw.total_tokens;
  if (![promptTokens, completionTokens, totalTokens].every((n) => Number.isSafeInteger(n) && n >= 0)) return undefined;
  return { promptTokens, completionTokens, totalTokens };
}

/** Cloudflare Workers AI provider used as a free/low-cost failover path. */
export class CloudflareProvider implements AIProvider {
  readonly name = 'cloudflare' as const;

  isAvailable(): boolean {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const token = (process.env.CLOUDFLARE_AI_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN)?.trim();
    const model = process.env.CLOUDFLARE_AI_MODEL?.trim();
    return Boolean(accountId && token && model?.startsWith('@cf/') && accountId.length > 8 && token.length > 10);
  }

  async chat(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const token = (process.env.CLOUDFLARE_AI_API_TOKEN || process.env.CLOUDFLARE_API_TOKEN)?.trim();
    if (!accountId || !token) throw new Error('Cloudflare Workers AI credentials not configured');
    // An exact-receipt caller (strictModelReceipt) names the Workers AI
    // model it selected, and the run endpoint serves exactly the model
    // in its path — so the selection is honored verbatim. Every other
    // caller keeps the platform's configured model, unchanged.
    const model = options.strictModelReceipt && options.model?.startsWith('@cf/')
      ? options.model
      : configuredModel();
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'cf-aig-gateway-id': gatewayId(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: options.messages,
          temperature: options.temperature ?? 0.5,
          max_tokens: options.maxTokens || 4096,
        }),
        signal: AbortSignal.timeout(120_000),
      },
    );
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Cloudflare ${model} returned ${response.status}${body ? `: ${body.slice(0, 240)}` : ''}`);
    }

    const payload = await response.json();
    const rawContent = payload?.result?.response ?? payload?.result?.text ?? '';
    const content = contentText(rawContent);
    if (!content.trim()) throw new Error(`Cloudflare ${model} returned no text content`);
    const usage = usageFromPayload(payload);
    // An exact receipt is only as good as its usage record: a strict
    // caller must be able to verify what the selected model consumed,
    // so a response without usage is a failed receipt, not a guess.
    if (options.strictModelReceipt && !usage) {
      throw new Error('Exact Cloudflare model receipt unavailable');
    }
    return { content: normalizeStructuredOutput(content, options), model, ...(usage ? { usage } : {}) };
  }
}
