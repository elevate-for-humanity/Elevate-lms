// @vitest-environment node
import { renderToPipeableStream } from 'react-dom/server';
import { PassThrough } from 'node:stream';
import { text } from 'node:stream/consumers';
import { expect, it, vi } from 'vitest';
import TradePage from '@/apps/marketing/app/partners/host-shops/[trade]/page';
import Hub from '@/apps/marketing/app/partners/host-shops/page';
import { getHostShopNetwork } from '@/lib/programs/host-shop-network';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/programs/host-shop-network', () => ({ getHostShopNetwork: vi.fn() }));
vi.mock('@/components/partners/HostShopNetworkDirectory', () => ({
  default: () => <div>Directory rendered</div>,
}));

async function renderRoute(page: React.ReactElement) {
  const output = new PassThrough();
  const stream = renderToPipeableStream(page, {
    onAllReady() { stream.pipe(output); },
    onError(error) { output.destroy(error as Error); },
  });
  return text(output);
}

it.each(['esthetician', 'nail-technician'])('preserves %s navigation when directory reads fail', async trade => {
  vi.mocked(getHostShopNetwork).mockRejectedValueOnce(new Error('private diagnostic'));
  const html = await renderRoute(await TradePage({ params: Promise.resolve({ trade }) }));
  expect(html).toMatch(/<h1[^>]*>.*Host Shops<\/h1>/);
  expect(html).toContain('href="/partners/host-shop/apply"');
  expect(html).toContain('temporarily unavailable');
  expect(html).not.toContain('private diagnostic');
  expect(html).not.toContain('Directory rendered');
});

it('keeps trade links without claiming zero approved shops on an outage', async () => {
  vi.mocked(getHostShopNetwork).mockRejectedValueOnce(new Error('unavailable'));
  const html = await renderRoute(await Hub());
  expect(html).toContain('href="/partners/host-shops/esthetician"');
  expect(html).toContain('href="/partners/host-shops/nail-technician"');
  expect(html).not.toContain('0 approved');
  expect(html).toContain('temporarily unavailable');
});
