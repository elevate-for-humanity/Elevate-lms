import { narrationChunks } from '@/lib/lms/workbook-slides';

function plainText(value: string) {
  return value.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\s+/g, ' ').trim();
}

const MAX_SLIDES = 12;
const MAX_SLIDE_NARRATION = 1700;

/**
 * Preserve every teaching word while keeping the deck to at most twelve
 * slides (parity with the authored-experience deck). Chunks are packed into
 * slides of at most 1700 narration characters; only when a lesson is so long
 * that even packed slides exceed the cap are consecutive chunks merged past
 * the per-slide limit — the teaching player re-chunks oversized narration at
 * speak time, so no word is ever dropped.
 */
export function completeTeachingSlides(title: string, html: string) {
  const parts = html.split(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi);
  const chunks: Array<{ title: string; narration: string }> = [];
  const add = (heading: string, body: string) => {
    const text = plainText(body);
    for (const chunk of narrationChunks(text, MAX_SLIDE_NARRATION)) {
      chunks.push({ title: heading, narration: chunk });
    }
  };
  add(title, parts[0] || '');
  for (let index = 1; index < parts.length; index += 2) {
    add(plainText(parts[index]) || title, parts[index + 1] || '');
  }
  if (!chunks.length) return [{ title, narration: title }];

  const packed: Array<{ title: string; narration: string }> = [];
  for (const chunk of chunks) {
    const last = packed[packed.length - 1];
    if (last && last.narration.length + 1 + chunk.narration.length <= MAX_SLIDE_NARRATION) {
      last.narration = `${last.narration} ${chunk.narration}`;
    } else {
      packed.push({ ...chunk });
    }
  }
  if (packed.length <= MAX_SLIDES) return packed;

  const slides: Array<{ title: string; narration: string }> = [];
  for (let slideIndex = 0; slideIndex < MAX_SLIDES; slideIndex += 1) {
    const start = Math.floor((slideIndex * chunks.length) / MAX_SLIDES);
    const end = Math.floor(((slideIndex + 1) * chunks.length) / MAX_SLIDES);
    const group = chunks.slice(start, end);
    if (!group.length) continue;
    slides.push({
      title: group[0]!.title,
      narration: group.map((chunk) => chunk.narration).join(' '),
    });
  }
  return slides;
}
