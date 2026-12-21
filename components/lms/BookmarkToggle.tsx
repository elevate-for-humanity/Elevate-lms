'use client';

import React, { useState } from 'react';
import { Bookmark } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export function BookmarkToggle({ resourceId, initialBookmarked }: { resourceId: string; initialBookmarked: boolean }) {
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function toggle() {
    setBusy(true);
    setError(false);
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setBusy(false); setError(true); return; }
    const result = bookmarked
      ? await supabase.from('resource_bookmarks').delete().eq('user_id', user.id).eq('resource_id', resourceId)
      : await supabase.from('resource_bookmarks').insert({ user_id: user.id, resource_id: resourceId });
    setBusy(false);
    if (result.error) { setError(true); return; }
    setBookmarked((v) => !v);
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      aria-pressed={bookmarked}
      aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark this resource'}
      title={error ? 'Bookmark could not be saved — try again' : bookmarked ? 'Remove bookmark' : 'Bookmark'}
      className={`p-2 transition disabled:opacity-60 ${error ? 'text-red-500' : 'text-slate-400 hover:text-yellow-500'}`}
    >
      <Bookmark className={`h-5 w-5 ${bookmarked ? 'fill-yellow-500 text-yellow-500' : ''}`} />
    </button>
  );
}
