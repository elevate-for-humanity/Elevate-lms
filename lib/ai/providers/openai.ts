import OpenAI, { toFile } from 'openai';
import type {
  AIProvider,
  AIImageProvider,
  ChatCompletionOptions,
  ChatCompletionResult,
  ImageGenerationOptions,
  GeneratedImage,
} from '../types';
import { normalizeStructuredOutput, requestsJson } from './structured-output';
import { MODEL_DEFAULTS } from '../model-defaults';
import { requirePaidInferenceContext } from '../paid-inference-context';

/** GPT-image accepts 1024x1024, 1536x1024 and 1024x1536; map any
 * WxH a caller asks for onto the same orientation in that set. */
function gptImageSize(size?: string): '1024x1024' | '1536x1024' | '1024x1536' {
  const match = /^(\d+)x(\d+)$/.exec(size ?? '');
  if (!match) return '1024x1024';
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width > height) return '1536x1024';
  if (height > width) return '1024x1536';
  return '1024x1024';
}

/**
 * OpenAI provider — GPT models for chat, GPT-image for images.
 */
export class OpenAIProvider implements AIProvider, AIImageProvider {
  readonly name = 'openai' as const;
  private client: OpenAI | null = null;

  constructor(private readonly options: { maxRetries?: number } = {}) {}

  private static readonly PLACEHOLDER_KEYS = ['placeholder-build-key', 'sk-placeholder-build-key'];

  private getClient(): OpenAI {
    requirePaidInferenceContext('openai');
    if (this.client) return this.client;
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey || OpenAIProvider.PLACEHOLDER_KEYS.includes(apiKey)) {
      throw new Error('OPENAI_API_KEY not configured');
    }
    this.client = new OpenAI({ apiKey, ...this.options });
    return this.client;
  }

  isAvailable(): boolean {
    const key = process.env.OPENAI_API_KEY;
    return !!(key && !OpenAIProvider.PLACEHOLDER_KEYS.includes(key));
  }

  async chat(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    const client = this.getClient();
    const res = await client.chat.completions.create({
      model: options.model || MODEL_DEFAULTS.openaiChat,
      messages: options.messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens || 2048,
      ...(requestsJson(options) ? { response_format: { type: 'json_object' as const } } : {}),
    }, { signal: options.signal });

    const choice = res.choices[0];
    return {
      content: normalizeStructuredOutput(choice.message.content || '', options),
      model: res.model,
      usage: res.usage
        ? {
            promptTokens: res.usage.prompt_tokens,
            completionTokens: res.usage.completion_tokens,
            totalTokens: res.usage.total_tokens,
          }
        : undefined,
    };
  }

  /**
   * Returns a streaming chat completion as an async iterable of content
   * deltas. Each yielded string is a raw text chunk from the model. The
   * generator RETURNS the accumulated completion (content, model, and —
   * via stream_options.include_usage — the provider's own usage counts),
   * so a metering caller settles a streamed turn from the same receipt
   * the non-stream chat() produces instead of an estimate.
   */
  async *chatStream(
    options: ChatCompletionOptions,
  ): AsyncGenerator<string, ChatCompletionResult | undefined> {
    const client = this.getClient();
    const stream = await client.chat.completions.create({
      model: options.model || MODEL_DEFAULTS.openaiChat,
      messages: options.messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens || 2048,
      stream: true,
      stream_options: { include_usage: true },
    });
    let content = '';
    let model = options.model || MODEL_DEFAULTS.openaiChat;
    let usage: ChatCompletionResult['usage'];
    for await (const chunk of stream) {
      if (typeof chunk.model === 'string' && chunk.model) model = chunk.model;
      if (chunk.usage) {
        usage = {
          promptTokens: chunk.usage.prompt_tokens,
          completionTokens: chunk.usage.completion_tokens,
          totalTokens: chunk.usage.total_tokens,
        };
      }
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) {
        content += delta;
        yield delta;
      }
    }
    if (!content) return undefined;
    return { content, model, usage };
  }

  /**
   * Stream a chat completion with OpenAI function calling.
   * Yields ToolStreamEvent — text deltas and tool_call events.
   */
  async *chatStreamWithTools(options: {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    tools: Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }>;
    model?: string;
    temperature?: number;
    maxTokens?: number;
  }): AsyncIterable<{ type: 'delta'; content: string } | { type: 'tool_call'; name: string; args: Record<string, unknown> }> {
    const client = this.getClient();
    const stream = await client.chat.completions.create({
      model: options.model ?? MODEL_DEFAULTS.openaiChat,
      messages: options.messages,
      tools: options.tools as OpenAI.Chat.Completions.ChatCompletionTool[],
      tool_choice: 'auto',
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 1200,
      stream: true,
    });

    const toolCallAccum: Record<number, { name: string; args: string }> = {};

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;

      if (delta.content) {
        yield { type: 'delta', content: delta.content };
      }

      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          if (!toolCallAccum[idx]) toolCallAccum[idx] = { name: '', args: '' };
          if (tc.function?.name) toolCallAccum[idx].name += tc.function.name;
          if (tc.function?.arguments) toolCallAccum[idx].args += tc.function.arguments;
        }
      }

      if (chunk.choices[0]?.finish_reason === 'tool_calls') {
        for (const tc of Object.values(toolCallAccum)) {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc.args); } catch { /* malformed */ }
          yield { type: 'tool_call', name: tc.name, args };
        }
      }
    }
  }

  async editImage(input: { bytes: Buffer; mime: string; prompt: string; transparent?: boolean }): Promise<GeneratedImage[]> {
    const client = this.getClient();
    const result = await client.images.edit({
      model: process.env.OPENAI_IMAGE_EDIT_MODEL || 'gpt-image-1.5',
      image: await toFile(input.bytes, 'source.png', {type: input.mime}),
      prompt: input.prompt, n: 1, output_format: 'png',
      ...(input.transparent ? {background: 'transparent' as const} : {}),
    }, {timeout:120_000,maxRetries:0});
    const images = (result.data ?? []).filter(image => image.b64_json).map(image => ({b64Json: image.b64_json}));
    if (!images.length) throw new Error('IMAGE_EDIT_EMPTY_RESPONSE');
    return images;
  }

  async describeImage(imageDataUrl: string): Promise<string> {
    const client = this.getClient();
    const response = await client.responses.create({
      model: process.env.OPENAI_VISION_MODEL || MODEL_DEFAULTS.openaiChat,
      store: false,
      max_output_tokens: 180,
      input: [{role: 'user', content: [
        {type: 'input_text', text: 'Write concise accessible alt text describing only what is visibly present in this image. Do not infer identities or hidden facts. Return only the description.'},
        {type: 'input_image', image_url: imageDataUrl, detail: 'low'},
      ]}],
    }, {timeout:60_000,maxRetries:0});
    if (!response.output_text?.trim()) throw new Error('IMAGE_DESCRIPTION_EMPTY_RESPONSE');
    return response.output_text.trim();
  }

  async generateImage(options: ImageGenerationOptions): Promise<GeneratedImage[]> {
    const client = this.getClient();
    // The account's image API is the GPT-image family — the same API
    // editImage above already targets. It takes NO response_format
    // and NO style: both are DALL-E-only parameters, and sending
    // response_format is a hard 400 ("Unknown parameter:
    // 'response_format'"), proven in production Dec 30, 2026 — proof
    // job 4661a42d's picture creation failed on exactly this and the
    // job fell back to drawn artwork. GPT-image answers always carry
    // base64 bytes, which is the form the delivery path prefers
    // anyway (generateImageBytes takes bytes first; a DALL-E URL
    // expires, bytes in hand do not). Sizes are mapped onto the
    // GPT-image size set for the same reason: the DALL-E sizes
    // callers pass (1792x1024 / 1024x1792) are not GPT-image sizes
    // and would be rejected the same way.
    const res = await client.images.generate({
      model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1.5',
      prompt: options.prompt,
      n: options.count || 1,
      size: gptImageSize(options.size),
      output_format: 'png',
    });

    return (res.data ?? []).map((img: any) => ({
      url: img.url,
      b64Json: img.b64_json,
    }));
  }
}
