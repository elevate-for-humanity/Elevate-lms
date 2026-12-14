'use client';

import { useEffect, useState } from 'react';
import type { loadSceneReview } from '@/lib/ultimate-course-builder/worker/scene-media-review';

type Review = Awaited<ReturnType<typeof loadSceneReview>>;

export function SceneReview({ runId }: { runId: string }) {
  const endpoint = '/api/admin/ultimate-course-builder/scene-review?runId=' + encodeURIComponent(runId);
  const [review, setReview] = useState<Review>();
  const [sceneKey, setSceneKey] = useState('');
  const [assetId, setAssetId] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setReview(undefined);
    setAssetId('');
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Unable to verify media.');
        if (!controller.signal.aborted) setReview(result);
      })
      .catch(error => {
        if (!controller.signal.aborted) setMessage(error.message);
      });
    return () => controller.abort();
  }, [endpoint, revision]);

  const scene = review?.scenes.find(item => item.key === sceneKey) ?? review?.scenes[0];
  const selected = review?.candidates.find(item => item.assetId === assetId);
  const saved = review?.reviews.find(item => item.sceneId === scene?.sceneId);
  const used = new Set(review?.reviews.map(item => item.assetId));
  async function submit(form: React.FormEvent<HTMLFormElement>) {
    form.preventDefault();
    if (!review || !scene || !selected || saving || saved) return;
    const fields = new FormData(form.currentTarget);
    setSaving(true);
    setMessage('');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buildId: review.buildId, key: scene.key, visualRequirement: scene.visualRequirement,
          assetId: selected.assetId, contentSha256: selected.contentSha256,
          relevanceReason: fields.get('reason'), confirmed: fields.get('confirmed') === 'on',
        }),
      });
      const result = await response.json();
      if (!response.ok || !result.saved) throw new Error(result.error || 'Review was not confirmed.');
      setMessage('Review saved for ' + scene.label + '.');
      setRevision(previous => previous + 1);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Reload the review to check the result.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Course footage review" className="my-3 space-y-3">
      <button type="button" disabled={saving} className="font-medium underline" onClick={() => {
        setMessage('');
        setRevision(previous => previous + 1);
      }}>Refresh eligible footage</button>
      <p role="status">{message || (!review ? 'Checking course rights and footage…' : '')}</p>
      {review && scene && (
        <fieldset disabled={saving} className="space-y-3">
          <label className="block">Scene
            <select className="ml-2 max-w-full rounded border p-2" value={scene.key} onChange={event => {
              setSceneKey(event.target.value);
              setAssetId('');
              setMessage('');
            }}>
              {review.scenes.map(item => <option key={item.key} value={item.key}>{item.label}
                {review.reviews.some(row => row.sceneId === item.sceneId) ? ' (reviewed)' : ''}
              </option>)}
            </select>
          </label>
          <p>{scene.visualRequirement}</p>
          {saved ? <p>Reviewed · {saved.relevanceReason}</p> : (
            <>
              {review.candidates.some(item => !used.has(item.assetId)) ? (
                <label className="block">Licensed footage
                  <select className="ml-2 max-w-full rounded border p-2" value={assetId} onChange={event => setAssetId(event.target.value)}>
                    <option value="">Choose a clip to inspect</option>
                    {review.candidates.filter(item => !used.has(item.assetId)).map(item =>
                      <option key={item.assetId} value={item.assetId}>{item.title} · {item.providerItemId}</option>)}
                  </select>
                </label>
              ) : <p>This scene still needs a distinct, inspected clip licensed for this course.</p>}
              {selected && (
                <form key={scene.key + selected.assetId} onSubmit={submit} className="space-y-3">
                  <video controls playsInline preload="metadata" className="max-h-72 w-full bg-black"
                    aria-label={selected.title} src={selected.previewUrl} />
                  <label className="block">Where does the clip show the required action?
                    <textarea className="block w-full rounded border p-2" name="reason" required minLength={12} maxLength={1000} />
                  </label>
                  <label className="block"><input name="confirmed" type="checkbox" required /> I watched the clip and verified the full action for this scene.</label>
                  <button className="rounded bg-blue-800 px-4 py-2 text-white" type="submit">Save scene review</button>
                </form>
              )}
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
