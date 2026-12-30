// @vitest-environment node
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';

/**
 * The image request shape (Dec 30, 2026 — proof job 4661a42d).
 *
 * Production evidence: that job's picture creation WAS attempted and
 * the provider answered "400 Unknown parameter: 'response_format'"
 * (recorded verbatim on the job's turn record), so the job fell back
 * to drawn artwork. The provider was still speaking DALL-E: model
 * 'dall-e-3' plus the DALL-E-only parameters response_format and
 * style, against an account whose image API is the GPT-image family
 * (the same API editImage targets). These tests pin the corrected
 * request: GPT-image model, no response_format, no style, sizes
 * mapped onto the GPT-image set, base64 bytes mapped through.
 */

const generateCalls: Array<Record<string, unknown>> = [];

vi.mock('openai', () => {
  class FakeOpenAI {
    images = {
      generate: async (params: Record<string, unknown>) => {
        generateCalls.push(params);
        return { data: [{ b64_json: Buffer.from('fake-png-bytes').toString('base64') }] };
      },
      edit: async () => ({ data: [] }),
    };
    chat = { completions: { create: async () => ({ choices: [] }) } };
    responses = { create: async () => ({ output_text: '' }) };
  }
  return { default: FakeOpenAI, toFile: async () => ({}) };
});

process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'sk-test-harness-not-a-real-key';
delete process.env.OPENAI_IMAGE_MODEL;

const { OpenAIProvider } = await import('@/lib/ai/providers/openai');
const { runWithPaidInferenceContext } = await import('@/lib/ai/paid-inference-context');

test('generateImage sends a GPT-image request: no response_format, no style', async () => {
  generateCalls.length = 0;
  const provider = new OpenAIProvider();
  const images = await runWithPaidInferenceContext('test-image-shape', () =>
    provider.generateImage({ prompt: 'a bakery storefront', format: 'b64_json', style: 'natural', size: '1024x1024' }),
  );
  assert.equal(generateCalls.length, 1);
  const params = generateCalls[0];
  assert.equal(params.model, 'gpt-image-1.5');
  assert.ok(!('response_format' in params), 'response_format must not be sent — it is the parameter the API rejected');
  assert.ok(!('style' in params), 'style is DALL-E-only and must not be sent');
  assert.equal(params.output_format, 'png');
  assert.equal(params.size, '1024x1024');
  assert.equal(images.length, 1);
  assert.equal(images[0].b64Json, Buffer.from('fake-png-bytes').toString('base64'));
});

test('generateImage maps DALL-E sizes onto the GPT-image size set', async () => {
  const provider = new OpenAIProvider();
  const cases: Array<[string, string]> = [
    ['1792x1024', '1536x1024'],
    ['1024x1792', '1024x1536'],
    ['1024x1024', '1024x1024'],
    ['1536x1024', '1536x1024'],
  ];
  for (const [asked, expected] of cases) {
    generateCalls.length = 0;
    await runWithPaidInferenceContext('test-image-size', () =>
      provider.generateImage({ prompt: 'x', size: asked as never }),
    );
    assert.equal(generateCalls[0].size, expected, `${asked} should map to ${expected}`);
  }
});
