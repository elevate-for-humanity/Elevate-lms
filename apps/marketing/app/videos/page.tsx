import { Metadata } from 'next';
import Link from 'next/link';
import { Clock, Play, Video } from 'lucide-react';
import { getPublishedVideos } from '@/lib/marketing/public-content';

export const metadata: Metadata = {
  title: 'Video Library',
  description: 'Watch video tutorials, student testimonials, and career insights from Elevate for Humanity.',
};

export const dynamic = 'force-dynamic';

// Shell audit M3 (2026-12-12): invented videos with fake view counts and
// dead play buttons replaced with published public.videos rows linking to
// the real video. No counts are shown.
export default async function VideosPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string }>;
}) {
  const params = await searchParams;
  const videos = await getPublishedVideos();
  const categories = [...new Set(videos.map((v) => v.category).filter(Boolean))] as string[];
  const active = params.category && categories.includes(params.category) ? params.category : 'all';
  const filtered = active === 'all' ? videos : videos.filter((v) => v.category === active);
  return (
    <div className="min-h-screen bg-white">
      <div className="bg-brand-blue-700 text-white py-14">
        <div className="max-w-6xl mx-auto px-4 text-center">
          <Video className="w-12 h-12 mx-auto mb-4 opacity-80" />
          <h1 className="text-4xl font-bold mb-3">Video Library</h1>
          <p className="text-lg text-white">Tutorials, student stories, and career insights.</p>
        </div>
      </div>
      <div className="max-w-6xl mx-auto px-4 py-12">
        {videos.length === 0 ? (
          <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50 p-10 text-center">
            <h2 className="text-xl font-bold text-slate-900 mb-2">Videos are being published</h2>
            <p className="text-slate-600 mb-6">Our video library is being prepared. Explore our programs in the meantime.</p>
            <Link href="/programs" className="inline-flex rounded-lg bg-brand-blue-600 px-6 py-3 font-semibold text-white hover:bg-brand-blue-700">
              Explore programs
            </Link>
          </div>
        ) : (
          <>
            {categories.length > 1 && (
              <nav aria-label="Video categories" className="mb-8 flex flex-wrap gap-2">
                {['all', ...categories].map((category) => (
                  <Link
                    key={category}
                    href={category === 'all' ? '/videos' : `/videos?category=${encodeURIComponent(category)}`}
                    className={`rounded-full px-4 py-2 text-sm font-semibold ${
                      active === category ? 'bg-brand-blue-600 text-white' : 'border border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {category === 'all' ? 'All videos' : category}
                  </Link>
                ))}
              </nav>
            )}
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {filtered.map((video) => (
                <article key={video.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  {video.thumbnail_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={video.thumbnail_url} alt={video.title ? `${video.title} thumbnail` : 'Video thumbnail'} className="h-44 w-full object-cover" />
                  )}
                  <div className="p-5">
                    {video.category && (
                      <p className="text-xs font-semibold uppercase tracking-wide text-brand-blue-600">{video.category}</p>
                    )}
                    <h2 className="mt-1 font-bold text-slate-900">{video.title || 'Untitled video'}</h2>
                    {video.description && <p className="mt-2 text-sm text-slate-600">{video.description}</p>}
                    {video.duration_seconds ? (
                      <p className="mt-2 flex items-center gap-2 text-sm text-slate-500">
                        <Clock className="h-4 w-4" />
                        {Math.floor(video.duration_seconds / 60)}:{String(video.duration_seconds % 60).padStart(2, '0')}
                      </p>
                    ) : null}
                    <a href={(video.video_url || video.url) as string} target="_blank" rel="noreferrer"
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-brand-blue-700">
                      <Play className="h-4 w-4" /> Watch
                    </a>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
