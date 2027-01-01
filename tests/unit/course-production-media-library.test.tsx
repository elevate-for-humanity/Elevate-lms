import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LicensedMediaLibrary from '@/components/admin/course-builder/LicensedMediaLibrary';

vi.mock('@/apps/admin/app/videos/upload/VideoUploadClient', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('browses a saved generated film through the same authenticated version-bound preview without queueing a render', async () => {
  // Stock status and course media load independently, so match requests by URL.
  const responses = new Map<string, unknown>([
    ['/api/admin/integrations/envato?action=status', { connectionStatus: 'no_session' }],
    ['/api/admin/course-builder?action=media-library&courseId=course', { videos: [] }],
    ['/api/admin/ultimate-course-builder?courseId=course', { builds: [{ id: 'saved-build' }] }],
    [
      '/api/admin/ultimate-course-builder?view=checkpoints&buildId=saved-build',
      {
        build: {
          profile: { competencies: [{ id: 'c', title: 'Saved lesson' }] },
          ultimate_lesson_builds: [
            {
              id: 'lesson',
              competency_id: 'c',
              status: 'built',
              preview: {
                videoUrl: '/api/admin/ultimate-course-builder/preview?artifactVersionId=exact',
                review: { version: 4 },
              },
            },
          ],
        },
      },
    ],
  ]);
  const fetcher = vi.fn(async (url: string, _options?: RequestInit) => {
    if (!responses.has(url)) throw new Error(`Unexpected media request: ${url}`);
    return { ok: true, json: async () => responses.get(url) };
  });
  vi.stubGlobal('fetch', fetcher);
  const { container } = render(<LicensedMediaLibrary courseId="course" />);

  expect(await screen.findByText('Saved lesson')).toBeInTheDocument();
  expect(container.querySelector('video')?.getAttribute('src')).toContain('artifactVersionId=exact');
  expect(fetcher.mock.calls.map(([url]) => url).sort()).toEqual([...responses.keys()].sort());
  expect(fetcher.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
});
