'use client';

import { useEffect, useRef, useState } from 'react';

export type HvacClassroomLesson = { id: string; title: string; hasVideo: boolean; hasCaptions: boolean };

export default function HvacClassroomPlayer({ lessons, mediaPath }: { lessons: HvacClassroomLesson[]; mediaPath: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const playNext = useRef(false);
  const [index, setIndex] = useState(0);
  const [reload, setReload] = useState(0);
  const [playNotice, setPlayNotice] = useState('');
  const [mediaError, setMediaError] = useState(false);
  const lesson = lessons[index];
  const source = lesson ? `${mediaPath}/${encodeURIComponent(lesson.id)}` : '';

  useEffect(() => {
    if (!playNext.current || !video.current) return;
    playNext.current = false;
    let active = true;
    video.current.play().catch(() => {
      if (active) setPlayNotice('Select Play to continue. Your browser paused automatic playback.');
    });
    return () => { active = false; };
  }, [index, reload]);

  function openLesson(nextIndex: number, autoPlay = false) {
    if (nextIndex < 0 || nextIndex >= lessons.length) return;
    setPlayNotice('');
    setMediaError(false);
    playNext.current = autoPlay && lessons[nextIndex].hasVideo;
    if (index === nextIndex) setReload(n => n + 1);
    else setIndex(nextIndex);
  }

  function playFromFirstLesson() {
    if (index !== 0 || mediaError) {
      openLesson(0, true);
      return;
    }
    if (!video.current) return;
    video.current.currentTime = 0;
    setPlayNotice('');
    video.current.play().catch(() => setPlayNotice('Select Play on the video to start.'));
  }

  if (!lesson) return <p role="status">No published instructional lessons are available for presentation.</p>;

  return (
    <section aria-labelledby="hvac-classroom-lesson" className="space-y-4">
      <button type="button" onClick={playFromFirstLesson} className="min-h-11 rounded-lg bg-blue-800 px-4 py-2 font-bold text-white">
        Play from Lesson 1
      </button>
      <div aria-live="polite">
        <p className="text-sm font-semibold text-slate-700">Lesson {index + 1} of {lessons.length}</p>
        <h2 id="hvac-classroom-lesson" className="mt-1 text-2xl font-bold">{lesson.title}</h2>
      </div>
      {lesson.hasVideo ? (
        <video ref={video} key={`${lesson.id}:${reload}`} src={source} controls playsInline preload="metadata"
          aria-label={`Lesson ${index + 1}: ${lesson.title}`}
          className="aspect-video w-full rounded-xl bg-black object-contain"
          onError={() => setMediaError(true)}
          onEnded={() => {
            if (index + 1 < lessons.length) openLesson(index + 1, true);
            else setPlayNotice('End of presentation.');
          }}
        >
          {lesson.hasCaptions && <track kind="captions" src={source + '?asset=captions'} srcLang="en" label="English" />}
        </video>
      ) : (
        <p role="status" className="rounded-lg bg-amber-50 p-4 text-amber-950">
          No published video is available for this lesson. You can move to the next lesson manually.
        </p>
      )}
      {mediaError && <div role="alert" className="rounded-lg bg-amber-50 p-4 text-amber-950">
        This video could not load. Retrying won’t change course progress.
        <button type="button" onClick={() => openLesson(index, true)} className="ml-2 min-h-11 font-bold underline">Retry video</button>
      </div>}
      {playNotice && <p role="status" className="text-sm text-slate-700">{playNotice}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="min-h-11 rounded-lg border px-4 py-2 font-semibold disabled:opacity-50"
          disabled={index === 0} onClick={() => openLesson(index - 1)}>Previous lesson</button>
        <button type="button" className="min-h-11 rounded-lg border px-4 py-2 font-semibold disabled:opacity-50"
          disabled={index === lessons.length - 1} onClick={() => openLesson(index + 1, true)}>Play next lesson</button>
      </div>
      <details className="rounded-xl border p-4">
        <summary className="min-h-11 cursor-pointer font-semibold">Choose a lesson</summary>
        <ol className="list-decimal space-y-1 pl-6">
          {lessons.map((entry, i) => (
            <li key={entry.id}>
              <button type="button" aria-current={i === index ? 'step' : undefined}
                onClick={() => openLesson(i, true)} className="min-h-11 text-left text-blue-900 underline">
                {entry.title}
              </button>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
