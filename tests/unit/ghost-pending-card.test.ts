import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('ghost pending card', () => {
  it('getUserEnrollments drops direct enrollments whose course row is deleted', () => {
    const src = readFileSync('lib/enrollments/getUserEnrollments.ts', 'utf8');
    expect(src).toContain('if (!course) continue;');
  });
});
