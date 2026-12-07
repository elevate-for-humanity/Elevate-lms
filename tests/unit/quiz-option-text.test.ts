import { describe, expect, it } from 'vitest';
import { stripStoredOptionPrefix, stripStoredOptionPrefixes } from '@/lib/lms/quiz-option-text';

describe('stored option prefix stripping (T5)', () => {
  it('strips a stored prefix that matches the option position (the "A. A. …" defect)', () => {
    expect(stripStoredOptionPrefixes(['A. Cut hair', 'B. Shave', 'C. Style', 'D. Color'])).toEqual([
      'Cut hair',
      'Shave',
      'Style',
      'Color',
    ]);
  });

  it('leaves options without a stored prefix untouched', () => {
    expect(stripStoredOptionPrefixes(['Cut hair', 'Shave'])).toEqual(['Cut hair', 'Shave']);
  });

  it('does not strip a letter that does not match the position', () => {
    // A stored "B." on the first option is content, not a duplicated marker.
    expect(stripStoredOptionPrefix('B. Only option', 0)).toBe('B. Only option');
  });

  it('handles parenthesis style and extra whitespace', () => {
    expect(stripStoredOptionPrefix('  c) Third ', 2)).toBe('Third ');
  });
});
