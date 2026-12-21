'use client';

import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './LearningWorkspace.module.css';
import { LESSON_SCENE_EVENT, lessonVideoTargetId } from '@/lib/lms/lesson-video-navigation';

const PreviewTarget = createContext<HTMLElement | null | undefined>(undefined);

/** A practice's controls stay on the left while their live illustration renders on the right. */
export function LearningPreview({ children }: { children: ReactNode }) {
  const target = useContext(PreviewTarget);
  if (target === undefined) return <>{children}</>;
  return target ? createPortal(children, target) : null;
}

/** Keep both panels mounted so switching views never loses answers or playback state. */
export default function LearningWorkspace({
  instructions,
  preview,
  instructionLabel = 'Instructions & activities',
  previewLabel = 'Lesson preview',
  initialView = 'split',
  activityFragment,
  completionFragment,
  workbookFragment,
  videoFirst = false,
}: {
  instructions: ReactNode;
  preview: ReactNode;
  instructionLabel?: string;
  previewLabel?: string;
  initialView?: 'split' | 'instructions' | 'preview';
  activityFragment?: string;
  completionFragment?: string;
  workbookFragment?: string;
  videoFirst?: boolean;
}) {
  const id = useId();
  const [view, setView] = useState(initialView);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const reveal = () => {
      const fragment = window.location.hash.slice(1);
      if (fragment && (fragment === activityFragment || fragment === completionFragment || fragment === workbookFragment)) {
        setView('instructions');
        if (fragment === completionFragment) setExpanded(false);
      }
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => window.removeEventListener('hashchange', reveal);
  }, [activityFragment, completionFragment, workbookFragment]);
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (view === 'instructions' && fragment && (fragment === activityFragment || fragment === completionFragment || fragment === workbookFragment)) {
      document.getElementById(fragment)?.scrollIntoView?.({ block: 'start' });
    }
  }, [activityFragment, completionFragment, view, workbookFragment]);
  useEffect(() => {
    const openScene = (event: Event) => {
      const lessonId = (event as CustomEvent).detail?.lessonId;
      if (typeof lessonId !== 'string') return;
      const target = document.getElementById(lessonVideoTargetId(lessonId));
      // Reveal only this workspace's player, including repeated clicks on
      // the same fragment after returning to the workbook panel.
      if (target && document.getElementById(`${id}-preview`)?.contains(target)) {
        setView('preview');
      }
    };
    window.addEventListener(LESSON_SCENE_EVENT, openScene);
    return () => window.removeEventListener(LESSON_SCENE_EVENT, openScene);
  }, [id]);
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    const target = fragment.startsWith('lesson-video-') ? document.getElementById(fragment) : null;
    if (view === 'preview' && target && document.getElementById(`${id}-preview`)?.contains(target)) {
      target.scrollIntoView?.({ block: 'start' });
      target.focus();
    }
  }, [id, view]);
  useEffect(() => {
    if (!expanded) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('keydown', close);
    };
  }, [expanded]);
  const [previewTarget, setPreviewTarget] = useState<HTMLDivElement | null>(null);

  return (
    <PreviewTarget.Provider value={previewTarget}>
      <div
        className={`${styles.workspace} min-w-0`}
        data-learning-workspace
        data-view={view}
        data-video-first={videoFirst || undefined}
        data-expanded={expanded ? 'true' : 'false'}
        onClickCapture={(event) => {
          if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          const anchor = (event.target as Element).closest?.('a');
          const href = anchor?.getAttribute('href');
          if (!href?.startsWith('#') || href.length < 2) return;
          let target: HTMLElement | null;
          try { target = document.getElementById(decodeURIComponent(href.slice(1))); } catch { return; }
          if (!target || !event.currentTarget.contains(target)) return;
          const instructionsPanel = document.getElementById(`${id}-instructions`);
          const previewPanel = document.getElementById(`${id}-preview`);
          if (instructionsPanel?.contains(target)) { setView('instructions'); setExpanded(false); }
          else if (previewPanel?.contains(target)) setView('preview');
          // A repeat click on the same hash does not emit hashchange. Wait for
          // the panel to be visible, then move to the real target without
          // unmounting workbook drafts or the video.
          requestAnimationFrame(() => target?.scrollIntoView?.({ block: 'start' }));
        }}
      >
        <div
          className={`${styles.views} mb-4 gap-2`}
          role="group"
          aria-label="Learning workspace view"
        >
          {(['split', 'instructions', 'preview'] as const).filter(panel => !videoFirst || panel !== 'split').map((panel) => (
            <button
              key={panel}
              type="button"
              aria-pressed={view === panel}
              aria-controls={
                panel === 'split' ? `${id}-instructions ${id}-preview` : `${id}-${panel}`
              }
              onClick={() => setView(panel)}
              className={`min-h-12 flex-1 rounded-xl border px-3 py-3 text-sm font-bold ${view === panel ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-300 bg-white text-slate-900'}`}
            >
              {panel === 'split'
                ? 'Split view'
                : panel === 'instructions'
                  ? instructionLabel
                  : previewLabel}
            </button>
          ))}
          {videoFirst && (
            <details className="min-w-0 self-center">
              <summary className="min-h-11 cursor-pointer rounded-lg px-3 py-3 text-sm font-semibold">More views</summary>
              <button type="button" aria-pressed={view === 'split'} aria-controls={`${id}-instructions ${id}-preview`}
                onClick={() => setView('split')} className="min-h-11 rounded-lg border px-3 py-2 text-sm font-semibold">Split view</button>
            </details>
          )}
          {!videoFirst && <button
            type="button"
            aria-pressed={expanded}
            onClick={() => {
              setExpanded((previous) => !previous);
              // Give the lesson video/illustration the full available canvas;
              // keep the instruction editor mounted for lossless restoration.
              if (!expanded) setView('preview');
            }}
            className="min-h-12 rounded-xl border border-teal-700 bg-white px-4 py-3 text-sm font-bold text-teal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-800"
          >
            {expanded ? 'Exit full screen' : 'Full screen lesson'}
          </button>}
        </div>
        <div className={`${styles.panels} grid min-w-0 items-start gap-6`}>
          <section
            id={`${id}-instructions`}
            aria-label={instructionLabel}
            data-active={view !== 'preview'}
            tabIndex={0}
            className={`${styles.panel} min-w-0 space-y-5 rounded-2xl border border-slate-200 bg-white p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700 sm:p-6`}
          >
            <h2 className="text-lg font-bold text-slate-950">{instructionLabel}</h2>
            {instructions}
          </section>
          <section
            id={`${id}-preview`}
            aria-label={previewLabel}
            data-active={view === 'preview'}
            tabIndex={0}
            className={`${styles.panel} ${styles.preview} min-w-0 space-y-5 rounded-2xl border border-slate-200 bg-slate-50 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700 sm:p-6`}
          >
            <h2 className="text-lg font-bold text-slate-950">{previewLabel}</h2>
            <div ref={setPreviewTarget} className="space-y-5" />
            {preview}
          </section>
        </div>
      </div>
    </PreviewTarget.Provider>
  );
}
