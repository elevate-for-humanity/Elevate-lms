import { narrationChunks } from '@/lib/lms/workbook-slides';

function plainText(value: string) {
  return value.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\s+/g, ' ').trim();
}

/** Preserve every teaching word while keeping each narrated request within its limit. */
export function completeTeachingSlides(title: string, html: string) {
  const parts = html.split(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi);
  const slides: Array<{ title: string; narration: string }> = [];
  const add = (heading: string, body: string) => {
    const text = plainText(body);
    for (const chunk of narrationChunks(text, 1700)) slides.push({ title: heading, narration: chunk });
  };
  add(title, parts[0] || '');
  for (let index = 1; index < parts.length; index += 2) {
    add(plainText(parts[index]) || title, parts[index + 1] || '');
  }
  return slides.length ? slides : [{ title, narration: title }];
}
