import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESKTOP_AUTO_RING_STORAGE_KEY,
  detectDeviceKind,
  desktopAutoRingEnabled,
  parsePhoneDeviceKind,
  setDesktopAutoRingEnabled,
} from './device-kind.ts';

test('a coarse pointer or a mobile user agent is the phone; anything else is a desktop browser', () => {
  assert.equal(detectDeviceKind({ matchMedia: () => ({ matches: true }), userAgent: '' }), 'mobile');
  assert.equal(detectDeviceKind({ matchMedia: () => ({ matches: false }), userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }), 'mobile');
  assert.equal(detectDeviceKind({ matchMedia: () => ({ matches: false }), userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }), 'mobile');
  assert.equal(detectDeviceKind({ matchMedia: () => ({ matches: false }), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'desktop');
  assert.equal(detectDeviceKind({}), 'desktop');
});

test('a matchMedia failure falls through to the user agent instead of breaking detection', () => {
  assert.equal(
    detectDeviceKind({ matchMedia: () => { throw new Error('no matchMedia'); }, userAgent: 'iPhone' }),
    'mobile',
  );
  assert.equal(
    detectDeviceKind({ matchMedia: () => { throw new Error('no matchMedia'); }, userAgent: '' }),
    'desktop',
  );
});

test('only the fixed device-kind vocabulary parses; anything else defaults to desktop (secondary)', () => {
  assert.equal(parsePhoneDeviceKind('mobile'), 'mobile');
  assert.equal(parsePhoneDeviceKind('desktop'), 'desktop');
  for (const value of [undefined, null, '', 'primary', 'MOBILE', 'phone', 0, {}]) {
    assert.equal(parsePhoneDeviceKind(value), 'desktop');
  }
});

function memoryStorage(initial = new Map<string, string>()) {
  return {
    getItem: (key: string) => initial.get(key) ?? null,
    setItem: (key: string, value: string) => { initial.set(key, value); },
    removeItem: (key: string) => { initial.delete(key); },
  };
}

test('desktop auto-ring is off unless this browser was explicitly enabled', () => {
  const storage = memoryStorage();
  assert.equal(desktopAutoRingEnabled(storage), false);
  setDesktopAutoRingEnabled(true, storage);
  assert.equal(storage.getItem(DESKTOP_AUTO_RING_STORAGE_KEY), '1');
  assert.equal(desktopAutoRingEnabled(storage), true);
  setDesktopAutoRingEnabled(false, storage);
  assert.equal(desktopAutoRingEnabled(storage), false);
  assert.equal(storage.getItem(DESKTOP_AUTO_RING_STORAGE_KEY), null);
});

test('a storage failure keeps desktop auto-ring off instead of throwing', () => {
  const failing = {
    getItem: () => { throw new Error('storage unavailable'); },
    setItem: () => { throw new Error('storage unavailable'); },
    removeItem: () => { throw new Error('storage unavailable'); },
  };
  assert.equal(desktopAutoRingEnabled(failing), false);
  assert.doesNotThrow(() => setDesktopAutoRingEnabled(true, failing));
});
