import type { AIProvider, ChatCompletionOptions, ChatCompletionResult } from '../types';

// Keep currently supported Gemini text models in a cost-efficient order for
// long-form Course Builder generation. Older Gemini 2.x/2.5 models have been
// retired or restricted for new API users and were returning 404 in production.
const GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.1-pro-preview',
];
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Google Gemini provider — free/low-cost Flash models are preferred for
 * high-volume Course Builder generation, with larger models as fallbacks.
 */
export class GeminiProvider implements AIProvider {
  readonly name = 'gemini' as const;

  isAvailable(): boolean {
    const key = process.env.GEMINI_API_KEY?.trim();
    return Boolean(key && key.length > 10);
  }

  async chat(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new Error('GEMINI_API_KEY not configured');

    const systemMsg = options.messages.find((m) => m.role === 'system')?.content || '';
    const userMsgs = options.messages.filter((m) => m.role !== 'system');

    // Only honor an explicit model when it is actually a Gemini model. Course
    // Builder callers often use provider-neutral/OpenAI model labels, which must
    // not be sent to Google's model endpoint.
    if(options.strictModelReceipt && !options.model?.startsWith('gemini-')) throw new Error('Selected Gemini model unavailable');
    const models = options.model?.startsWith('gemini-') ? [options.model] : GEMINI_MODELS;
    let lastError: Error | null = null;

    for (const m of models) {
      try {
        const url = `${GEMINI_API_BASE}/${m}:generateContent?key=${apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          signal: options.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
            contents: userMsgs.map((msg) => ({
              role: msg.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: msg.content }],
            })),
            generationConfig: {
              temperature: options.temperature ?? 0.7,
              maxOutputTokens: options.maxTokens || 2048,
              responseMimeType: options.jsonMode === false ? 'text/plain' : 'application/json',
            },
          }),
        });

        if (!res.ok) {
          const responseText = await res.text().catch(() => '');
          const error = new Error(
            `Gemini ${m} returned ${res.status}${responseText ? `: ${responseText.slice(0, 240)}` : ''}`,
          );
          lastError = error;
          // Retired/unavailable/capacity/rate-limit failures fall through to the
          // next supported Gemini model before the global provider circuit opens.
          if (res.status === 429) throw error;
          if ([404, 503].includes(res.status)) continue;
          throw error;
        }

        const data = await res.json();
        if(options.strictModelReceipt && (data.modelVersion!==options.model || !data.usageMetadata)) throw new Error('Exact Gemini model receipt unavailable');
        const content = data.candidates?.[0]?.content?.parts
          ?.map((part: { text?: string }) => part?.text || '')
          .join('') || '';

        if (!content.trim()) {
          lastError = new Error(`Gemini ${m} returned no text content`);
          continue;
        }

        return {
          content,
          model: typeof data.modelVersion === 'string' && data.modelVersion ? data.modelVersion : m,
          usage: data.usageMetadata
            ? {
                promptTokens: data.usageMetadata.promptTokenCount || 0,
                completionTokens: data.usageMetadata.candidatesTokenCount || 0,
                totalTokens: data.usageMetadata.totalTokenCount || 0,
              }
            : undefined,
        };
      } catch (e) {
        if (options.signal?.aborted) throw e;
        lastError = e as Error;
        if (lastError.message.includes(' returned 429')) throw lastError;
      }
    }

    throw lastError || new Error('All Gemini models failed');
  }

  /**
   * Streaming variant of chat(): the same model order, the same
   * fallthrough rules and the same strict-receipt checks, over the
   * API's server-sent-events form (:streamGenerateContent?alt=sse).
   * Yields content deltas as they arrive and RETURNS the accumulated
   * result — modelVersion and usageMetadata ride the stream's chunks —
   * so a caller that meters the turn (the Invicta chat governor path)
   * settles from the same receipt the non-stream path produces.
   * A failure before the first delta falls through to the next model,
   * exactly like chat(); a failure after content has flowed surfaces
   * as-is rather than splicing a second generation onto the first.
   */
  async *chatStream(
    options: ChatCompletionOptions,
  ): AsyncGenerator<string, ChatCompletionResult | undefined> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) throw new Error('GEMINI_API_KEY not configured');

    const systemMsg = options.messages.find((m) => m.role === 'system')?.content || '';
    const userMsgs = options.messages.filter((m) => m.role !== 'system');

    if (options.strictModelReceipt && !options.model?.startsWith('gemini-')) throw new Error('Selected Gemini model unavailable');
    const models = options.model?.startsWith('gemini-') ? [options.model] : GEMINI_MODELS;
    let lastError: Error | null = null;

    for (const m of models) {
      let yielded = false;
      try {
        const url = `${GEMINI_API_BASE}/${m}:streamGenerateContent?alt=sse&key=${apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          signal: options.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            system_instruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
            contents: userMsgs.map((msg) => ({
              role: msg.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: msg.content }],
            })),
            generationConfig: {
              temperature: options.temperature ?? 0.7,
              maxOutputTokens: options.maxTokens || 2048,
              responseMimeType: options.jsonMode === false ? 'text/plain' : 'application/json',
            },
          }),
        });

        if (!res.ok || !res.body) {
          const responseText = res.ok ? '' : await res.text().catch(() => '');
          const error = new Error(
            `Gemini ${m} returned ${res.status}${responseText ? `: ${responseText.slice(0, 240)}` : ''}`,
          );
          lastError = error;
          if (res.status === 429) throw error;
          if ([404, 503].includes(res.status)) continue;
          throw error;
        }

        let content = '';
        let modelVersion: string | undefined;
        let usage: ChatCompletionResult['usage'];
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const handleEvent = (raw: string): string[] => {
          const deltas: string[] = [];
          for (const line of raw.split(/\r?\n/)) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            let chunk: any;
            try { chunk = JSON.parse(data); } catch { continue; }
            if (typeof chunk?.modelVersion === 'string' && chunk.modelVersion) modelVersion = chunk.modelVersion;
            if (chunk?.usageMetadata) {
              usage = {
                promptTokens: chunk.usageMetadata.promptTokenCount || 0,
                completionTokens: chunk.usageMetadata.candidatesTokenCount || 0,
                totalTokens: chunk.usageMetadata.totalTokenCount || 0,
              };
            }
            const text = (chunk?.candidates?.[0]?.content?.parts ?? [])
              .map((part: { text?: string }) => part?.text || '')
              .join('');
            if (text) deltas.push(text);
          }
          return deltas;
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (value) buffer += decoder.decode(value, { stream: !done });
          let boundary: number;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const event = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            for (const delta of handleEvent(event)) {
              yielded = true;
              content += delta;
              yield delta;
            }
          }
          if (done) break;
        }
        if (buffer.trim()) {
          for (const delta of handleEvent(buffer)) {
            yielded = true;
            content += delta;
            yield delta;
          }
        }

        if (!content.trim()) {
          lastError = new Error(`Gemini ${m} returned no text content`);
          continue;
        }
        if (options.strictModelReceipt && (modelVersion !== options.model || !usage)) {
          throw new Error('Exact Gemini model receipt unavailable');
        }
        return {
          content,
          model: modelVersion || m,
          usage,
        };
      } catch (e) {
        if (options.signal?.aborted) throw e;
        if (yielded) throw e;
        lastError = e as Error;
        if (lastError.message.includes(' returned 429')) throw lastError;
      }
    }

    throw lastError || new Error('All Gemini models failed');
  }
}
