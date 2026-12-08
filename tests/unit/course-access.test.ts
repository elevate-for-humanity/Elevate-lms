import { describe, expect, it } from 'vitest';
import { courseResolvesFor } from '@/lib/lms/course-access';

describe('direct-URL course resolution (X1)', () => {
  it('a published course resolves for any signed-in user', () => {
    expect(courseResolvesFor({ status: 'published' }, false)).toBe(true);
  });

  it('an unpublished/archived course resolves only for an enrolled user', () => {
    expect(courseResolvesFor({ status: 'archived' }, true)).toBe(true);
    expect(courseResolvesFor({ status: 'draft' }, true)).toBe(true);
    expect(courseResolvesFor({ status: 'archived' }, false)).toBe(false);
    expect(courseResolvesFor({ status: null }, false)).toBe(false);
  });
});
