// Vitest setup file
import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';
import React from 'react';

// Testing Library's findBy*/waitFor default async timeout is 1000 ms, while
// this suite's vitest testTimeout is 60 s. Under the full suite's parallel
// load (hundreds of files, lazy()-loaded components, audio/SDK setup), async
// UI routinely needs more than 1 s to settle, so whichever tests happen to be
// starved fail intermittently with "Unable to find role/…" even though the
// same tests pass in isolation. Give async queries a budget that matches the
// suite's intent; every test is still bounded by the 60 s testTimeout and no
// assertion changes.
configure({ asyncUtilTimeout: 10000 });

// jsdom does not implement window.matchMedia — provide a default stub so
// any test that imports a component/hook using matchMedia doesn't crash.
// Individual tests can override this with vi.fn() as needed.
if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom does not implement IntersectionObserver — stub it so components
// that use it (e.g. CanonicalVideo) don't throw in unit tests.
if (typeof window !== 'undefined' && !window.IntersectionObserver) {
  class IntersectionObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'IntersectionObserver', {
    writable: true,
    configurable: true,
    value: IntersectionObserverStub,
  });
}

// jsdom's HTMLMediaElement methods are declared but throw "Not implemented".
// Stub them to keep test output focused on real regressions.
if (typeof window !== 'undefined' && window.HTMLMediaElement?.prototype) {
  const mediaProto = window.HTMLMediaElement.prototype;
  Object.defineProperty(mediaProto, 'pause', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(mediaProto, 'load', {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(mediaProto, 'play', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  });
}

// Mock Next.js router
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

// Mock Next.js Image component
vi.mock('next/image', () => ({
  default: ({
    src,
    alt,
    fill: _fill,
    priority: _priority,
    blurDataURL: _blurDataURL,
    ...props
  }: {
    src: string;
    alt: string;
    fill?: boolean;
    priority?: boolean;
    blurDataURL?: string;
    [key: string]: unknown;
  }) => {
    return React.createElement('img', { src, alt, ...props });
  },
}));

// Mock Next.js Link component
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => {
    return React.createElement('a', { href, ...props }, children);
  },
}));
