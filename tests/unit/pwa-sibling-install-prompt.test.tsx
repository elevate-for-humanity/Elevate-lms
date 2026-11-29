import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CanonicalPwaRegistration } from '@/components/pwa/CanonicalPwaRegistration';
import { capturePwaInstallPrompt, consumePwaInstallPrompt } from '@/lib/pwa/install-prompt';
vi.mock('@/components/pwa/PwaUpdateNotice', () => ({ PwaUpdateNotice: () => null }));
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it('discards the old manifest prompt when client navigation changes installed applications', () => {
  vi.stubEnv('NODE_ENV', 'production');
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
    controller: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    getRegistrations: vi.fn().mockResolvedValue([]),
    register: vi.fn().mockResolvedValue({ addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  } });
  const view = render(<CanonicalPwaRegistration application="admin" />);
  const prompt = Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn(), userChoice: Promise.resolve({ outcome: 'accepted' as const }) });
  capturePwaInstallPrompt(prompt);
  view.rerender(<CanonicalPwaRegistration application="phone" />);
  expect(consumePwaInstallPrompt()).toBeNull();
});
