import { describe, expect, it, vi } from 'vitest';
import { navigateLoginWithRecovery } from '../e2e/helpers/login-navigation';

describe('pre-credential login navigation recovery', () => {
  const base = 'http://localhost:3002';
  const disconnected = new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://localhost:3002/login');

  it('waits for local readiness, then repeats only the failed GET', async () => {
    const order: string[] = [];
    const navigate = vi.fn()
      .mockImplementationOnce(async () => { order.push('GET'); throw disconnected; })
      .mockImplementationOnce(async () => { order.push('GET'); return 'response'; });
    const ready = vi.fn(async () => { order.push('ready'); return true; });
    await expect(navigateLoginWithRecovery(base, navigate, ready)).resolves.toBe('response');
    expect(order).toEqual(['GET', 'ready', 'GET']);
  });

  it('returns an HTTP error response unchanged for the caller to reject', async () => {
    const response = { status: () => 503 };
    const navigate = vi.fn().mockResolvedValue(response);
    const ready = vi.fn().mockResolvedValue(true);
    await expect(navigateLoginWithRecovery(base, navigate, ready)).resolves.toBe(response);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });

  it('does not retry an unclassified error', async () => {
    const error = new Error('page.goto: net::ERR_ABORTED at http://localhost:3002/login');
    const navigate = vi.fn().mockRejectedValue(error);
    const ready = vi.fn().mockResolvedValue(true);
    await expect(navigateLoginWithRecovery(base, navigate, ready)).rejects.toBe(error);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });

  it('retries one local goto timeout after readiness, the dev-server restart signature', async () => {
    // A localhost goto timeout is classified, not unclassified: the dev
    // server crossed its heap threshold, exited, and the relaunched server
    // is still recompiling /login when the navigation budget expires
    // (shard 4/4, 2026-12-17). Still pre-credential, still one retry only,
    // and only after the bounded readiness probe passes.
    const timeout = new Error('page.goto: Timeout 30000ms exceeded');
    const order: string[] = [];
    const navigate = vi.fn()
      .mockImplementationOnce(async () => { order.push('GET'); throw timeout; })
      .mockImplementationOnce(async () => { order.push('GET'); return 'response'; });
    const ready = vi.fn(async () => { order.push('ready'); return true; });
    await expect(navigateLoginWithRecovery(base, navigate, ready)).resolves.toBe('response');
    expect(order).toEqual(['GET', 'ready', 'GET']);
  });

  it('never retries a goto timeout against a non-local origin', async () => {
    const timeout = new Error('page.goto: Timeout 30000ms exceeded');
    const navigate = vi.fn().mockRejectedValue(timeout);
    const ready = vi.fn().mockResolvedValue(true);
    await expect(
      navigateLoginWithRecovery('https://elevateforhumanity.org', navigate, ready),
    ).rejects.toBe(timeout);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(ready).not.toHaveBeenCalled();
  });

  it('fails with the original error if readiness never returns', async () => {
    const navigate = vi.fn().mockRejectedValue(disconnected);
    const ready = vi.fn().mockResolvedValue(false);
    await expect(navigateLoginWithRecovery(base, navigate, ready)).rejects.toBe(disconnected);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('propagates a second failed GET without looping', async () => {
    const second = new Error('page.goto: net::ERR_CONNECTION_RESET');
    const navigate = vi.fn().mockRejectedValueOnce(disconnected).mockRejectedValueOnce(second);
    const ready = vi.fn().mockResolvedValue(true);
    await expect(navigateLoginWithRecovery(base, navigate, ready)).rejects.toBe(second);
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it.each(['https://elevateforhumanity.org', 'http://localhost.example.com', 'https://localhost:3002'])(
    'never retries a non-local HTTP dev-server origin: %s',
    async (origin) => {
      const navigate = vi.fn().mockRejectedValue(disconnected);
      const ready = vi.fn().mockResolvedValue(true);
      await expect(navigateLoginWithRecovery(origin, navigate, ready)).rejects.toBe(disconnected);
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(ready).not.toHaveBeenCalled();
    },
  );
});
