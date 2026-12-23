export const dynamic = 'force-dynamic';

import { Metadata } from 'next';
import Link from 'next/link';
import { createPublicClient } from '@/lib/supabase/server';

export const metadata: Metadata = {
  title: 'Support Videos',
  description: 'Watch support and tutorial videos.',
};

interface TutorialRow {
  slug: string | null;
  title: string | null;
  content: string | null;
  order_index: number | null;
}

export default async function SupportVideosPage() {
  let tutorials: TutorialRow[] = [];
  let unavailable = false;

  try {
    const supabase = createPublicClient();
    const { data, error } = await supabase
      .from('tutorials')
      .select('slug, title, content, order_index')
      .eq('is_published', true)
      .order('order_index', { ascending: true });

    if (error) {
      unavailable = true;
    } else {
      tutorials = (data ?? []) as TutorialRow[];
    }
  } catch {
    unavailable = true;
  }

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold text-slate-900 mb-4">Support Videos</h1>
      {unavailable ? (
        <p className="text-slate-600">
          Support videos are temporarily unavailable. Please try again shortly.
        </p>
      ) : tutorials.length === 0 ? (
        <p className="text-slate-600">No support videos are published yet.</p>
      ) : (
        <ul className="space-y-3">
          {tutorials.map((tutorial) => (
            <li key={tutorial.slug ?? tutorial.title ?? 'tutorial'}>
              <Link
                href="/help/tutorials"
                className="font-semibold text-brand-blue-700 hover:underline"
              >
                {tutorial.title ?? 'Untitled tutorial'}
              </Link>
              {tutorial.content ? (
                <p className="text-sm text-slate-600">{tutorial.content}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
