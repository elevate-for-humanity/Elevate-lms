import type { BrandKit } from './brand-kit';

/**
 * Generated graphics — tier (d) of the picture pipeline, for the slots
 * where a graphic is the honest answer: backdrops, textures, and
 * decorative backgrounds. These are deterministic SVG artworks composed
 * from the site's own brand kit (its primary, accent and paper), so a
 * decorative slot is filled with the business's own colors — never with
 * a stock photograph pretending to be the business, and never with a
 * generated "person". Photographic slots (heroes, editorials, galleries)
 * are never filled from this tier: a graphic is not a photograph, and
 * the pipeline leaves those slots unresolved rather than dress them in
 * one.
 */

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));
}

export type GeneratedGraphicKind = 'backdrop-wash' | 'arc-texture' | 'contour-texture';

/**
 * Compose a wide decorative SVG in the kit's colors. Three treatments,
 * chosen deterministically from the seed so two sites sharing a palette
 * still differ, and the same site regenerates identically.
 */
export function generateBrandGraphic(kit: BrandKit, seed: string, kind?: GeneratedGraphicKind): { svg: string; kind: GeneratedGraphicKind } {
  const seedNumber = hashSeed(`${seed}:${kit.primaryColor}:${kit.accentColor}`);
  const treatments: GeneratedGraphicKind[] = ['backdrop-wash', 'arc-texture', 'contour-texture'];
  const chosen = kind || treatments[seedNumber % treatments.length];
  const primary = kit.primaryColor;
  const accent = kit.accentColor;
  const paper = kit.backgroundColor;
  const shift = (seedNumber % 5) * 40;

  if (chosen === 'arc-texture') {
    const arcs = Array.from({ length: 7 }, (_, i) => {
      const r = 180 + i * 95;
      return `<circle cx="${1180 - shift}" cy="${-40 + (i % 3) * 30}" r="${r}" fill="none" stroke="${accent}" stroke-opacity="${0.16 + (i % 3) * 0.05}" stroke-width="${i % 2 ? 26 : 10}"/>`;
    }).join('');
    return {
      kind: chosen,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="${escapeXml(kit.businessName)} brand texture"><rect width="1600" height="900" fill="${paper}"/><rect width="1600" height="900" fill="${primary}" fill-opacity="0.05"/>${arcs}<circle cx="${180 + shift}" cy="820" r="150" fill="${primary}" fill-opacity="0.07"/></svg>`,
    };
  }
  if (chosen === 'contour-texture') {
    const paths = Array.from({ length: 6 }, (_, i) => {
      const y = 120 + i * 130;
      const lift = 30 + ((seedNumber >> (i + 2)) % 50);
      return `<path d="M-40 ${y} C 360 ${y - lift}, 720 ${y + lift}, 1080 ${y - lift} S 1560 ${y + lift}, 1660 ${y}" fill="none" stroke="${i % 2 ? accent : primary}" stroke-opacity="${0.13 + (i % 3) * 0.04}" stroke-width="${i % 2 ? 14 : 30}"/>`;
    }).join('');
    return {
      kind: chosen,
      svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="${escapeXml(kit.businessName)} brand texture"><rect width="1600" height="900" fill="${paper}"/>${paths}</svg>`,
    };
  }
  return {
    kind: 'backdrop-wash',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900" role="img" aria-label="${escapeXml(kit.businessName)} brand backdrop"><defs><linearGradient id="wash" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${accent}" stop-opacity="0.30"/><stop offset="0.55" stop-color="${primary}" stop-opacity="0.12"/><stop offset="1" stop-color="${paper}" stop-opacity="0"/></linearGradient></defs><rect width="1600" height="900" fill="${paper}"/><rect width="1600" height="900" fill="url(#wash)"/><circle cx="${1420 - shift}" cy="120" r="230" fill="${accent}" fill-opacity="0.10"/><circle cx="120" cy="800" r="180" fill="${primary}" fill-opacity="0.08"/></svg>`,
  };
}
