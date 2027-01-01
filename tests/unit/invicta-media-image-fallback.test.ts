// @vitest-environment node
import { test, vi } from 'vitest';
import assert from 'node:assert/strict';

/**
 * The creation seam's fallback order (owner's rule, Dec 30, 2026):
 * generation first, licensed stock second, a named failure last.
 * Proof job f5d34f7a is the reason this file exists: generation
 * was refused (429 — the account was out of credits) and the job
 * passed with drawn art where the photograph belonged. Inside
 * this seam, a generation failure now tries the platform's
 * licensed-stock channel (Pexels) for a REAL photograph, and only
 * when stock cannot supply one either does the seam throw — with
 * both failures named in the error the job record will carry.
 */

const generation = vi.hoisted(() => ({ mode: 'fail' as 'fail' | 'ok' }));
vi.mock('@/lib/ai/image-generator', () => ({
  generateImage: async () => {
    if (generation.mode === 'fail') throw new Error('429 You have no credits remaining.');
    return [{ b64Json: Buffer.from('generated-image-bytes').toString('base64') }];
  },
}));

const stock = vi.hoisted(() => ({ mode: 'ok' as 'ok' | 'empty' | 'fail' }));
vi.mock('@/lib/studio/media-acquisition/pexels-client', () => ({
  PexelsClient: class {
    async searchPhotos(_query: string) {
      if (stock.mode === 'fail') throw new Error('PEXELS_HTTP_500');
      if (stock.mode === 'empty') return [];
      return [{
        provider: 'pexels', providerItemId: '42', title: 'Fresh bread in a bakery',
        itemUrl: 'https://www.pexels.com/photo/42/', downloadUrl: 'https://images.pexels.com/42.jpg',
        mimeType: 'image/jpeg', kind: 'image', creatorName: 'Pat Baker',
        creatorUrl: 'https://www.pexels.com/@pat/',
      }];
    }
    async download() {
      return { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]), mimeType: 'image/jpeg' };
    }
  },
}));

import { createInvictaImageBytes, stockQueryFromPrompt } from '@/lib/invicta/media';

function fakeDb() {
  const inserted: Array<Record<string, unknown>> = [];
  return {
    inserted,
    from: (_table: string) => ({
      select: (..._args: unknown[]) => {
        const chain: Record<string, unknown> = {
          eq: () => chain,
          gte: async () => ({ count: 0, error: null }),
        };
        return chain;
      },
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return {
          select: () => ({
            single: async () => ({
              data: {
                id: '00000000-0000-0000-0000-000000000099', kind: 'image',
                prompt: row.prompt, uri: row.uri, provider: row.provider,
                credits_charged: row.credits_charged, created_at: new Date().toISOString(),
              },
              error: null,
            }),
          }),
        };
      },
    }),
  };
}

const PROMPT = "Photograph for a customer's page: photo of the bakery on the page. Context from the customer's own brief: Build a website for Mabel's Oven, a bakery.";

test('stock query is the prompt subject, not the provisioning scaffolding', () => {
  assert.equal(stockQueryFromPrompt(PROMPT), 'the bakery on the page');
});

test('generation failure falls back to a licensed stock photograph, recorded as stock and charged nothing', async () => {
  generation.mode = 'fail';
  stock.mode = 'ok';
  const db = fakeDb();
  const result = await createInvictaImageBytes(db as never, 'owner-1', PROMPT);
  assert.deepEqual([...result.bytes], [0xff, 0xd8, 0xff, 0xe0, 7, 7, 7], 'the delivered bytes are the stock photograph');
  assert.equal(result.contentType, 'image/jpeg');
  assert.equal(result.creditsCharged, 0, 'no creation charge for a stock photo');
  assert.equal(result.item.provider, 'pexels');
  assert.match(result.item.prompt, /Licensed stock photo \(Pexels\)/, 'the media record names the stock provenance');
  assert.match(result.item.prompt, /429 You have no credits remaining/, 'the media record carries why generation did not supply it');
  assert.equal(db.inserted.length, 1, 'exactly the stock item was recorded — no phantom generation record');
});

test('when generation and stock both fail, the seam throws naming BOTH failures', async () => {
  generation.mode = 'fail';
  stock.mode = 'empty';
  const db = fakeDb();
  let caught: Error | null = null;
  try { await createInvictaImageBytes(db as never, 'owner-1', PROMPT); } catch (e) { caught = e as Error; }
  assert.ok(caught, 'the seam must throw — never substitute drawn art, never succeed silently');
  assert.match(caught.message, /image creation failed: 429 You have no credits remaining/);
  assert.match(caught.message, /licensed stock fallback also failed: no licensed stock photo matched/);
  assert.equal(db.inserted.length, 0, 'nothing is recorded for a picture that does not exist');
});

test('generation success never touches the stock channel', async () => {
  generation.mode = 'ok';
  stock.mode = 'fail';
  const db = fakeDb();
  const result = await createInvictaImageBytes(db as never, 'owner-1', PROMPT);
  assert.equal(result.bytes.toString('utf8'), 'generated-image-bytes');
  assert.equal(db.inserted.length, 1);
  assert.doesNotMatch(String(db.inserted[0].prompt), /Licensed stock/, 'the generation record is a generation record');
});
