import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_PROGRAMS } from '@/lib/programs/static-registry';
import { getProgramCardImage } from '@/lib/images/programImages';

describe('program-specific catalog photography', () => {
  it('assigns distinct existing photograph assets to every catalog program', () => {
    const photos = ALL_PROGRAMS.map((program) => getProgramCardImage(program.slug));
    expect(photos).not.toContain('/images/pages/comp-home-hero.webp');
    expect(new Set(photos).size).toBe(ALL_PROGRAMS.length);
    const hashes = photos.map((photo) => createHash('sha256').update(readFileSync(`public${photo}`)).digest('hex'));
    expect(new Set(hashes).size).toBe(ALL_PROGRAMS.length);
  });
});
