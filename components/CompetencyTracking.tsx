'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { createClient } from '@/lib/supabase/client';

type Competency = { name: string | null; minimum_touchpoints: number | null; domain_key: string | null };
interface Row {
  id: string;
  touchpoints: number | null;
  is_mastered: boolean | null;
  mastered_at: string | null;
  updated_at: string | null;
  competencies: Competency | Competency[] | null;
}

export default function CompetencyTracking() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { if (!cancelled) setRows([]); return; }
      const { data, error: queryError } = await supabase
        .from('student_competency_progress')
        .select('id,touchpoints,is_mastered,mastered_at,updated_at,competencies(name,minimum_touchpoints,domain_key)')
        .eq('user_id', user.id)
        .order('updated_at', { ascending: false });
      if (cancelled) return;
      if (queryError) {
        setError('Your competency progress could not be loaded. Please try again.');
        setRows([]);
        return;
      }
      setRows((data ?? []) as Row[]);
    })();
    return () => { cancelled = true; };
  }, []);

  if (rows === null) return <Card className="p-6"><p className="text-sm text-slate-700">Loading your competency progress…</p></Card>;

  const items = rows.map((row) => {
    const c = Array.isArray(row.competencies) ? row.competencies[0] : row.competencies;
    const required = Math.max(1, c?.minimum_touchpoints ?? 1);
    const touchpoints = row.touchpoints ?? 0;
    return {
      id: row.id,
      name: c?.name || 'Competency',
      domain: c?.domain_key?.replace(/_/g, ' ') || null,
      touchpoints,
      required,
      progress: row.is_mastered ? 100 : Math.min(99, Math.round((touchpoints / required) * 100)),
      mastered: Boolean(row.is_mastered),
      updatedAt: row.mastered_at || row.updated_at,
    };
  });
  const mastered = items.filter((i) => i.mastered).length;
  const average = items.length ? Math.round(items.reduce((s, i) => s + i.progress, 0) / items.length) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Competency Tracking</h2>
        <p className="text-slate-700">Progress recorded from your completed lessons and verified practical work.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {items.length === 0 ? (
        <Card className="p-8 text-center">
          <h3 className="font-semibold text-slate-900">No competencies recorded yet</h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-700">
            Competencies appear here as you complete lessons and practical work in your program.
          </p>
          <Link href="/lms/courses" className="mt-4 inline-block rounded-lg bg-brand-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-blue-700">
            Go to My Programs
          </Link>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
            <Card className="p-6"><h3 className="mb-2 text-sm text-slate-700">Total Competencies</h3><p className="text-3xl font-bold text-brand-orange-600">{items.length}</p></Card>
            <Card className="p-6"><h3 className="mb-2 text-sm text-slate-700">Mastered</h3><p className="text-3xl font-bold text-brand-green-600">{mastered}</p></Card>
            <Card className="p-6"><h3 className="mb-2 text-sm text-slate-700">In Progress</h3><p className="text-3xl font-bold text-yellow-600">{items.length - mastered}</p></Card>
            <Card className="p-6"><h3 className="mb-2 text-sm text-slate-700">Avg Progress</h3><p className="text-3xl font-bold text-brand-orange-600">{average}%</p></Card>
          </div>
          <div className="space-y-4">
            {items.map((item) => (
              <Card key={item.id} className="p-6">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-xl font-bold text-slate-900">{item.name}</h3>
                    {item.domain && <p className="text-sm capitalize text-slate-700">{item.domain}</p>}
                    <p className="text-sm text-slate-700">
                      {item.touchpoints} of {item.required} required touchpoints
                      {item.updatedAt ? ` · Updated ${new Date(item.updatedAt).toLocaleDateString('en-US')}` : ''}
                    </p>
                    <span className={`mt-2 inline-block rounded px-3 py-1 text-xs font-medium ${item.mastered ? 'bg-brand-green-100 text-brand-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                      {item.mastered ? 'Mastered' : 'In progress'}
                    </span>
                  </div>
                  <div className="text-right">
                    <div className="text-3xl font-bold text-brand-orange-600">{item.progress}%</div>
                    <p className="text-sm text-slate-700">Progress</p>
                  </div>
                </div>
                <div className="h-3 w-full rounded-full bg-slate-200">
                  <div className="h-3 rounded-full bg-brand-orange-500 transition-all" style={{ width: `${item.progress}%` }} />
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
