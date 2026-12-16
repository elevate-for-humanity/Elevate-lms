'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { createClient } from '@/lib/supabase/client';

interface Assignment {
  id: string;
  assignment_id: string | null;
  peers_to_review: string | null;
  due_date: string | null;
  created_at: string | null;
}
interface Review {
  id: string;
  assignment_id: string | null;
  reviewer_id: string | null;
  reviewee_id: string | null;
  rating: number | null;
  feedback: string | null;
  status: string | null;
  submitted_at: string | null;
  created_at: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function PeerReviewSystem() {
  const [tab, setTab] = useState<'pending' | 'completed' | 'received'>('pending');
  const [assignments, setAssignments] = useState<Assignment[] | null>(null);
  const [given, setGiven] = useState<Review[]>([]);
  const [received, setReceived] = useState<Review[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { rating: number; feedback: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setAssignments([]); return; }
    setUserId(user.id);
    const [a, g, r] = await Promise.all([
      supabase.from('peer_review_assignments').select('id,assignment_id,peers_to_review,due_date,created_at').eq('user_id', user.id).order('due_date', { ascending: true }),
      supabase.from('peer_reviews').select('*').eq('reviewer_id', user.id).order('created_at', { ascending: false }),
      supabase.from('peer_reviews').select('*').eq('reviewee_id', user.id).order('created_at', { ascending: false }),
    ]);
    if (a.error || g.error || r.error) setError('Peer reviews could not be loaded. Please try again.');
    setAssignments((a.data ?? []) as Assignment[]);
    setGiven((g.data ?? []) as Review[]);
    setReceived((r.data ?? []) as Review[]);
  }, []);

  useEffect(() => { load(); }, [load]);

  const reviewedAssignmentIds = new Set(given.map((review) => review.assignment_id).filter(Boolean));
  const pending = (assignments ?? []).filter((a) => !a.assignment_id || !reviewedAssignmentIds.has(a.assignment_id));

  async function submit(assignment: Assignment) {
    if (!userId) return;
    const draft = drafts[assignment.id] ?? { rating: 0, feedback: '' };
    if (!draft.rating || !draft.feedback.trim()) {
      setError('Choose a rating and write feedback before submitting your review.');
      return;
    }
    setSaving(assignment.id);
    setError(null);
    const supabase = createClient();
    const reviewee = assignment.peers_to_review && UUID.test(assignment.peers_to_review.trim())
      ? assignment.peers_to_review.trim()
      : null;
    const { error: insertError } = await supabase.from('peer_reviews').insert({
      assignment_id: assignment.assignment_id,
      reviewer_id: userId,
      reviewee_id: reviewee,
      rating: draft.rating,
      feedback: draft.feedback.trim(),
      status: 'submitted',
      submitted_at: new Date().toISOString(),
    });
    setSaving(null);
    if (insertError) {
      setError('Your review could not be saved. Please try again.');
      return;
    }
    await load();
    setTab('completed');
  }

  if (assignments === null) return <Card className="p-6"><p className="text-sm text-slate-700">Loading peer reviews…</p></Card>;

  const tabs = [
    { id: 'pending' as const, label: `To Review (${pending.length})` },
    { id: 'completed' as const, label: `Completed (${given.length})` },
    { id: 'received' as const, label: `Received (${received.length})` },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4 border-b border-slate-200">
        {tabs.map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id)}
            className={`px-4 py-2 font-medium transition-colors ${tab === item.id ? 'border-b-2 border-brand-blue-600 text-brand-blue-600' : 'text-slate-700 hover:text-slate-900'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {tab === 'pending' && (
        <div className="space-y-4">
          {pending.length === 0 && (
            <div className="py-12 text-center">
              <p className="text-slate-700">No peer reviews are assigned to you right now. When your instructor assigns one, it will appear here.</p>
            </div>
          )}
          {pending.map((assignment) => {
            const draft = drafts[assignment.id] ?? { rating: 0, feedback: '' };
            return (
              <Card key={assignment.id} className="p-6">
                <div className="mb-3 flex items-center gap-3">
                  <h3 className="text-lg font-semibold text-slate-900">Peer review assignment</h3>
                  <Badge variant="warning">Pending</Badge>
                </div>
                <p className="text-sm text-slate-700">
                  {assignment.due_date
                    ? `Review due: ${new Date(assignment.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
                    : 'No due date set by your instructor.'}
                </p>
                <fieldset className="mt-4">
                  <legend className="mb-2 text-sm font-semibold text-slate-900">Rating</legend>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        aria-label={`${star} star${star > 1 ? 's' : ''}`}
                        onClick={() => setDrafts((d) => ({ ...d, [assignment.id]: { ...draft, rating: star } }))}
                        className={`rounded-lg border px-3 py-2 text-sm font-bold ${draft.rating >= star ? 'border-brand-blue-600 bg-brand-blue-50 text-brand-blue-700' : 'border-slate-300 text-slate-700'}`}
                      >
                        {star}★
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className="mt-4 block text-sm font-semibold text-slate-900">
                  Feedback
                  <textarea
                    value={draft.feedback}
                    onChange={(e) => setDrafts((d) => ({ ...d, [assignment.id]: { ...draft, feedback: e.target.value } }))}
                    rows={4}
                    placeholder="Be specific, constructive, and respectful…"
                    className="mt-2 w-full rounded-lg border border-slate-300 px-4 py-3 font-normal"
                  />
                </label>
                <button
                  onClick={() => submit(assignment)}
                  disabled={saving === assignment.id}
                  className="mt-4 rounded-lg bg-brand-blue-600 px-4 py-2 font-medium text-white hover:bg-brand-blue-700 disabled:opacity-60"
                >
                  {saving === assignment.id ? 'Submitting…' : 'Submit Review'}
                </button>
              </Card>
            );
          })}
        </div>
      )}

      {tab !== 'pending' && (
        <div className="space-y-4">
          {(tab === 'completed' ? given : received).length === 0 && (
            <div className="py-12 text-center">
              <p className="text-slate-700">{tab === 'completed' ? 'No completed reviews yet' : 'No feedback received yet'}</p>
            </div>
          )}
          {(tab === 'completed' ? given : received).map((review) => (
            <Card key={review.id} className="p-6">
              <div className="mb-2 flex items-center gap-3">
                <h3 className="text-lg font-semibold text-slate-900">
                  {review.rating ? `${review.rating} / 5` : 'Peer feedback'}
                </h3>
                <Badge variant="success">{review.status || 'submitted'}</Badge>
              </div>
              <p className="text-sm text-slate-700">{review.feedback || 'No written feedback.'}</p>
              {(review.submitted_at || review.created_at) && (
                <p className="mt-2 text-sm text-slate-500">
                  {new Date(review.submitted_at || review.created_at!).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                </p>
              )}
            </Card>
          ))}
        </div>
      )}

      <Card className="border-brand-blue-200 bg-brand-blue-50 p-6">
        <h4 className="mb-2 font-semibold text-slate-900">Peer Review Guidelines</h4>
        <ul className="space-y-1 text-sm text-slate-700">
          <li>• Provide constructive and respectful feedback</li>
          <li>• Focus on specific strengths and areas for improvement</li>
          <li>• Use the rubric provided for each assignment</li>
          <li>• Complete reviews by the due date</li>
        </ul>
      </Card>
    </div>
  );
}
