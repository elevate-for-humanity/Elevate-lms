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
it('does not narrate script or style contents', () => {
  expect(completeTeachingSlides('Lesson', '<script>private()</script><style>.x{}</style><p>Learn &amp; practice.</p>')).toEqual([{title:'Lesson',narration:'Learn & practice.'}]);
});
