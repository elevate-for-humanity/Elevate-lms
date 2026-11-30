'use client';
import { useEffect, useState } from 'react';

type Course = { id: string; title: string; description: string; version: number; status: string; review_status: string };
type Module = { id: string; title: string; order_index: number };
type Lesson = { id: string; module_id: string; title: string; order_index: number; content: { text?: string }; learning_objectives: string[]; duration_minutes: number };
type Detail = { course: Course; modules: Module[]; lessons: Lesson[] };
type Draft = { kind: 'course' | 'module' | 'lesson'; id: string; title: string; description: string; text: string; objectives: string; moduleId: string; duration: number; order: number };
const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white p-3 text-slate-950';
const button = 'rounded-lg border border-slate-300 px-4 py-2 font-semibold disabled:opacity-40';
function empty(kind: Draft['kind'], moduleId = ''): Draft {
  return { kind, id: crypto.randomUUID(), title: '', description: '', text: '', objectives: '', moduleId, duration: 10, order: 0 };
}
async function request(url: string, body?: unknown) {
  const response = await fetch(url, { cache: 'no-store', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Course Builder could not complete the request.');
  return result;
}
export default function CustomerCourseEditor() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(false);
  const editable = !detail || (detail.course.status === 'draft' && ['draft', 'rejected'].includes(detail.course.review_status));
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function select(data: Detail, kind: Draft['kind'], id?: string) {
    setDetail(data); setDirty(false); setPreview(false);
    if (kind === 'course') setDraft({ ...empty('course'), id: data.course.id, title: data.course.title, description: data.course.description || '' });
    if (kind === 'module') {
      const row = data.modules.find(item => item.id === id);
      setDraft(row ? { ...empty('module'), id: row.id, title: row.title, order: row.order_index } : empty('module'));
    }
    if (kind === 'lesson') {
      const row = data.lessons.find(item => item.id === id);
      setDraft(row ? { ...empty('lesson'), id: row.id, title: row.title, moduleId: row.module_id, text: row.content?.text || '', objectives: (row.learning_objectives || []).join('\n'), duration: row.duration_minutes || 10, order: row.order_index } : empty('lesson', data.modules[0]?.id));
    }
  }
  async function load(courseId?: string) {
    setBusy(true); setError('');
    try {
      const list = await request('/api/apps/course-builder'); setCourses(list.courses);
      if (courseId) {
        const data = await request(`/api/apps/course-builder?courseId=${encodeURIComponent(courseId)}`);
        select(data, 'course');
        window.history.replaceState({}, '', `?courseId=${encodeURIComponent(courseId)}`);
      }
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not load your courses.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(new URLSearchParams(window.location.search).get('courseId') || undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function change(values: Partial<Draft>) { setDraft(current => current ? { ...current, ...values } : current); setDirty(true); setMessage(''); }
  async function save() {
    if (!draft) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const base = { courseId: detail?.course.id, version: detail?.course.version };
      const command = draft.kind === 'course'
        ? detail ? { action: 'save-course', ...base, title: draft.title, description: draft.description } : { action: 'create-course', id: draft.id, title: draft.title, description: draft.description }
        : draft.kind === 'module' ? { action: 'save-module', ...base, id: draft.id, title: draft.title, orderIndex: draft.order }
          : { action: 'save-lesson', ...base, id: draft.id, moduleId: draft.moduleId, title: draft.title, text: draft.text, objectives: draft.objectives.split('\n').map(value => value.trim()).filter(Boolean), durationMinutes: draft.duration, orderIndex: draft.order };
      const saved = await request('/api/apps/course-builder', command);
      const data = await request(`/api/apps/course-builder?courseId=${encodeURIComponent(saved.courseId)}`);
      select(data, draft.kind, saved.itemId);
      setCourses((await request('/api/apps/course-builder')).courses);
      window.history.replaceState({}, '', `?courseId=${encodeURIComponent(saved.courseId)}`);
      setMessage('Saved. Your course is available when you return.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your changes could not be saved.'); }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!detail) return;
    setBusy(true); setError('');
    try {
      await request('/api/apps/course-builder', { action: 'submit-review', courseId: detail.course.id, version: detail.course.version });
      await load(detail.course.id); setMessage('Submitted for review. Your course has not been published.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Review submission failed.'); }
    finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-7xl px-4 py-8 text-slate-950">
    <header className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-3xl font-black">Your Course Builder</h1><p className="mt-2 text-slate-600">Create your curriculum, save lessons, preview teaching content, and submit your course for review.</p></div><button className={button} disabled={busy || dirty} onClick={() => { setDetail(null); setDraft(empty('course')); setMessage(''); }}>New course</button></header>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4">{error}</p>}
    {message && <p role="status" className="mb-4 rounded-lg border border-green-300 bg-green-50 p-4">{message}</p>}
    <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
      <aside className="rounded-xl border border-slate-200 bg-slate-50 p-4"><label className="font-bold" htmlFor="customer-course">Your courses</label><select id="customer-course" className={field} value={detail?.course.id || ''} disabled={busy || dirty} onChange={event => void load(event.target.value)}><option value="">Choose a saved course</option>{courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}</select>
        {detail && <><p className="my-4 text-sm">Review status: {detail.course.review_status}</p><button className={button + ' w-full'} disabled={busy || dirty} onClick={() => select(detail, 'course')}>Course details</button><h2 className="mt-5 font-bold">Modules and lessons</h2>{detail.modules.map(module => <section key={module.id} className="mt-4"><button className="text-left font-semibold text-blue-800 disabled:opacity-40" disabled={busy || dirty} onClick={() => select(detail, 'module', module.id)}>{module.title}</button><ul className="mt-2 space-y-2 pl-3">{detail.lessons.filter(lesson => lesson.module_id === module.id).map(lesson => <li key={lesson.id}><button className="text-left text-sm underline disabled:opacity-40" disabled={busy || dirty} onClick={() => select(detail, 'lesson', lesson.id)}>{lesson.title}</button></li>)}</ul></section>)}<div className="mt-6 flex flex-wrap gap-2"><button className={button} disabled={busy || dirty || !editable} onClick={() => { setDraft({ ...empty('module'), order: detail.modules.length }); }}>Add module</button><button className={button} disabled={busy || dirty || !editable || !detail.modules.length} onClick={() => setDraft({ ...empty('lesson', detail.modules[0]?.id), order: detail.lessons.length })}>Add lesson</button></div></>}
      </aside>
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 sm:p-8">
        {!draft ? <p>Choose New course to start, or open a saved course.</p> : <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">{preview ? 'Lesson preview' : draft.kind === 'course' ? 'Course details' : draft.kind === 'module' ? 'Module details' : 'Lesson editor'}</h2>{draft.kind === 'lesson' && <button className={button} onClick={() => setPreview(!preview)}>{preview ? 'Back to editing' : 'Preview lesson'}</button>}</div>
          {preview ? <article><h3 className="text-2xl font-bold">{draft.title}</h3><h4 className="mt-5 font-bold">Learning objectives</h4><ul className="list-disc pl-6">{draft.objectives.split('\n').filter(Boolean).map((objective, i) => <li key={i}>{objective}</li>)}</ul><p className="mt-6 whitespace-pre-wrap leading-8">{draft.text}</p></article> : <form onSubmit={event => { event.preventDefault(); void save(); }} className="space-y-5"><fieldset disabled={busy || !editable} className="space-y-5"><label className="block font-semibold">Title<input className={field} required maxLength={160} value={draft.title} onChange={event => change({ title: event.target.value })} /></label>
            {draft.kind === 'course' && <label className="block font-semibold">Course description<textarea className={field} rows={5} maxLength={10000} value={draft.description} onChange={event => change({ description: event.target.value })} /></label>}
            {draft.kind !== 'course' && <label className="block font-semibold">Position<input className={field} type="number" min={0} max={draft.kind === 'module' ? 200 : 500} value={draft.order} onChange={event => change({ order: Number(event.target.value) })} /></label>}
            {draft.kind === 'lesson' && <><label className="block font-semibold">Module<select className={field} value={draft.moduleId} required onChange={event => change({ moduleId: event.target.value })}>{detail?.modules.map(module => <option key={module.id} value={module.id}>{module.title}</option>)}</select></label><label className="block font-semibold">Learning objectives — one per line<textarea className={field} rows={4} value={draft.objectives} onChange={event => change({ objectives: event.target.value })} /></label><label className="block font-semibold">Teaching content<textarea className={field} rows={16} maxLength={100000} value={draft.text} onChange={event => change({ text: event.target.value })} /></label><label className="block font-semibold">Estimated minutes<input className={field} type="number" min={1} max={1440} value={draft.duration} onChange={event => change({ duration: Number(event.target.value) })} /></label></>}
            <button className="rounded-lg bg-blue-700 px-5 py-3 font-bold text-white disabled:opacity-40" type="submit">{busy ? 'Saving…' : 'Save draft'}</button></fieldset></form>}
          {dirty && <p className="mt-4 text-sm text-amber-900">Unsaved changes. Save before switching courses or lessons.</p>}
          {detail && <div className="mt-8 border-t border-slate-200 pt-5"><p className="mb-3 text-sm text-slate-600">Review checks your finished curriculum before publishing. Editing locks while review is in progress.</p><button className={button} disabled={busy || dirty || !editable || !detail.lessons.length} onClick={() => void submit()}>Submit course for review</button></div>}
        </>}
      </section>
    </div>
  </main>;
}
