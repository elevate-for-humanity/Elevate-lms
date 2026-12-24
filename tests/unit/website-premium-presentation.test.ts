import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Elizabeth's standing direction (Dec 23, 2026): builder output must look
// premium the way a high-end human-designed site does — humanized, vibrant,
// professional — and must NOT read as AI-generated. The previous premium
// layer produced that generated look. These pins keep it from returning.
const css = readFileSync('components/tenant/website-premium.css', 'utf8');

describe('premium website presentation (human editorial)', () => {
  it('never paints heroes near-black', () => {
    expect(css).not.toContain('#08111c');
    expect(css).not.toMatch(/--premium-hero\s*:/);
  });
  it('shows hero photography naturally — no forced portrait crop or offset frame', () => {
    expect(css).not.toContain('aspect-ratio: 4 / 5');
    expect(css).not.toContain('.tenant-hero-media::before');
    expect(css).not.toContain('120px 4px 4px 4px');
  });
  it('keeps the hero on a light, brand-tinted paper wash', () => {
    expect(css).toContain('--premium-wash');
    expect(css).toMatch(/\.tenant-hero \{ background: var\(--premium-wash\)/);
  });
  it('reserves full brand saturation for the closing call to action', () => {
    expect(css).toContain('.tenant-cta > div');
    expect(css).not.toMatch(/\.tenant-mobile-menu \{ background: var\(--premium-hero\)/);
  });
});
