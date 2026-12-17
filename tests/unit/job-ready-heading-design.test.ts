import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Elizabeth's website design rule (2026-11-27): no check marks anywhere on
// the site, no badge/checklist clutter, pages look like a regular website.
// The Job Ready Indy page and the apprenticeship template both carried
// check-mark icons/glyphs, and the JRI page nested a smaller h2 inside its
// aside, breaking heading hierarchy and h2 consistency.
// Repo-root-relative paths like the other source-reading unit tests:
// import.meta.url is not a file: URL under the Vitest environment, so
// new URL(..., import.meta.url) throws ERR_INVALID_URL_SCHEME here.
const jri = readFileSync('apps/marketing/app/jri/page.tsx', 'utf8');
const template = readFileSync(
  'apps/marketing/app/programs/APPRENTICESHIP_TEMPLATE.tsx',
  'utf8',
);

describe('Job Ready heading and design rules', () => {
  it('uses no check marks on the Job Ready Indy page or apprenticeship template', () => {
    for (const source of [jri, template]) {
      expect(source).not.toContain('CheckCircle');
      expect(source).not.toContain('ShieldCheck');
      expect(source).not.toContain('✓');
    }
  });

  it('keeps every JRI section heading an h2 at the same size', () => {
    const h2Classes = [...jri.matchAll(/<h2 className="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(h2Classes.length).toBeGreaterThan(0);
    for (const className of h2Classes) {
      expect(className).toContain('text-3xl');
      expect(className).toContain('font-black');
    }
  });

  it('nests the funding clarification under its section as an h3', () => {
    expect(jri).toMatch(/<h3[^>]*>Funding clarification<\/h3>/);
    expect(jri).not.toMatch(/<h2[^>]*>Funding clarification<\/h2>/);
  });

  it('styles the Job Ready h3 exactly like its sibling benefit headings', () => {
    const siblings = [
      'Get Paid to Learn',
      'Real-World Experience',
      'DOL Registered',
      'Job Ready',
    ].map((title) => {
      const match = template.match(
        new RegExp(`<h3 className="([^"]+)">${title}</h3>`),
      );
      expect(match, title).not.toBeNull();
      return match?.[1];
    });
    expect(new Set(siblings).size).toBe(1);
  });

  it('does not render white text or bullets on the white template background', () => {
    expect(template).not.toContain('text-xl text-white');
    expect(template).not.toContain('w-1.5 h-1.5 bg-white');
  });
});
