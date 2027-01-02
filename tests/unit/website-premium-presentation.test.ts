import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Elizabeth's standing direction (Dec 23, 2026): builder output must look
// premium the way a high-end human-designed site does — humanized, vibrant,
// professional — and must NOT read as AI-generated. The previous premium
// layer produced that generated look. These pins keep it from returning.
const css = readFileSync('components/tenant/website-premium.css', 'utf8');
const renderer = readFileSync('components/tenant/PublicTenantComposableSite.tsx', 'utf8');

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
  it("uses the customer's own full-strength primary with paper headline contrast", () => {
    expect(css).toMatch(/\.tenant-hero \{ background: var\(--tenant-primary\); color: var\(--tenant-paper\)/);
    expect(css).toMatch(/\.tenant-hero h1 \{[^}]+color: var\(--tenant-paper\)/);
    expect(css).toMatch(/\.tenant-hero :is\(em, \.tenant-title-highlight\) \{ color: var\(--tenant-accent\)/);
  });
  it('keeps band card headings on the site text color, never the band paper ink', () => {
    // The band section paints the deep primary field with paper type, but
    // its cards are white: card content must return to the site's own text
    // color or headings inherit paper-on-white and disappear (Carlina,
    // Jan 2, 2027: #FAF7EF on #FFFFFF = 1.07:1).
    expect(css).toMatch(/\.tenant-cards\[data-variant="band"\] \.tenant-card-grid > article \{ color: var\(--tenant-text/);
    expect(renderer).toContain("'--tenant-text': textColor");
  });
  it('uses the brand CTA and preserves the readable compact menu', () => {
    expect(css).toContain('.tenant-cta > div');
    expect(css).toMatch(/\.tenant-cta a \{[^}]+background: var\(--tenant-accent\) !important; color: var\(--tenant-primary\)/);
    expect(css).toMatch(/\.tenant-mobile-menu \{ background: var\(--tenant-paper\); color: var\(--tenant-primary\)/);
    expect(css).not.toMatch(/\.tenant-mobile-menu \{ background: var\(--premium-hero\)/);
  });
});
