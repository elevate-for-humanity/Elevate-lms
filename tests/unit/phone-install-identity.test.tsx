import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { usePwaInstall } from '@/hooks/usePwaInstall';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('does not treat an existing Admin standalone window as a Phone installation', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const { result } = renderHook(() => usePwaInstall(false));
  expect(result.current.isStandalone).toBe(true);
  expect(result.current.isInstalled).toBe(false);
  act(() => window.dispatchEvent(new Event('appinstalled')));
  expect(result.current.isInstalled).toBe(true);
});

it('preserves standalone detection for existing sibling applications', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const { result } = renderHook(() => usePwaInstall());
  expect(result.current.isInstalled).toBe(true);
});
