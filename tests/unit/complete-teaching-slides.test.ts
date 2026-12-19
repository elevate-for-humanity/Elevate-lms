import { expect, it } from 'vitest';
import { completeTeachingSlides } from '@/lib/lms/complete-teaching-slides';
it('preserves the end of long teaching sections and every section beyond twelve', () => {
  const paragraph = Array.from({length: 700}, (_, i) => `word${i}`).join(' ');
  const html = `<p>Opening teaching.</p><h2>Long explanation</h2><p>${paragraph}</p>` + Array.from({length: 15}, (_, i) => `<h2>Topic ${i}</h2><p>Evidence for topic ${i}.</p>`).join('');
  const slides = completeTeachingSlides('Lesson', html);
  const spoken = slides.map(slide => slide.narration).join(' ');
  expect(spoken).toContain(paragraph);
  expect(spoken).toContain('Evidence for topic 14.');
  expect(slides.every(slide => slide.narration.length <= 1700)).toBe(true);
  expect(spoken).toContain('Opening teaching.');
});
it('caps the deck at twelve slides while preserving every word of a very long lesson', () => {
  const section = (index: number) =>
    `<h2>Topic ${index}</h2><p>${Array.from({ length: 300 }, (_, i) => `topic${index}word${i}`).join(' ')}</p>`;
  const html = Array.from({ length: 20 }, (_, i) => section(i)).join('');
  const slides = completeTeachingSlides('Lesson', html);
  expect(slides.length).toBeLessThanOrEqual(12);
  const spoken = slides.map((slide) => slide.narration).join(' ');
  expect(spoken).toContain('topic0word0');
  expect(spoken).toContain('topic10word150');
  expect(spoken).toContain('topic19word299');
});
it('does not narrate script or style contents', () => {
  expect(completeTeachingSlides('Lesson', '<script>private()</script><style>.x{}</style><p>Learn &amp; practice.</p>')).toEqual([{title:'Lesson',narration:'Learn & practice.'}]);
});
