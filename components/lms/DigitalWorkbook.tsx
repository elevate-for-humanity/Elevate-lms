'use client';
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { BARBER_WORKBOOK_SLUG, workbookLessonHref } from '@/lib/lms/workbook-lesson-links';
import WorkbookNarration from './WorkbookNarration';
import WorkbookLessonSimulation from './WorkbookLessonSimulation';
import { BOOKKEEPING_INSTRUCTOR, BOOKKEEPING_WORKBOOK_SLUG, isBookkeepingLabSection, isBookkeepingPayrollSection } from '@/lib/lms/bookkeeping-workbook-contract';
import LearningWorkspace from './LearningWorkspace';
import LinkedLearningText from './LinkedLearningText';
import WorkbookLessonPicture from './WorkbookLessonPicture';
import WorkbookPdfPage from './WorkbookPdfPage';
import { workbookVisualAssignments, type WorkbookVisual } from '@/lib/lms/workbook-visuals';
import { getWorkbookTeachingChapter } from '@/lib/lms/workbook-teaching';
import { requestedWorkbookAnswer, workbookAnswerHref, workbookAnswerTargets, type AnswerTarget } from '@/lib/lms/workbook-answer-links';
import { workbookSlides } from '@/lib/lms/workbook-slides';
import { joinWorkSteps, splitWorkSteps, WORK_STEP_HEADER } from '@/lib/lms/workbook-workspace';
import { workbookCover } from '@/lib/store/workbook-products';
import TheoryTimeclock from './TheoryTimeclock';
import HvacSystemLab from './HvacSystemLab';
import HvacWorkbookTeaching from './HvacWorkbookTeaching';
import WorkbookTeaching from './WorkbookTeaching';
import BarberWorkbookSimulator from './BarberWorkbookSimulator';
import BeautyWorkbookSimulator from './BeautyWorkbookSimulator';
import BusinessWorkbookSimulator from './BusinessWorkbookSimulator';
import BusinessRetailWorkbookLab from './BusinessRetailWorkbookLab';
import BookkeepingPayrollWorkbookLab from './BookkeepingPayrollWorkbookLab';
import { appendBusinessRetailAttempt, BUSINESS_RETAIL_WORKBOOK_SLUG } from '@/lib/lms/business-retail-workbook.mjs';
import HvacCompletionReview from './HvacCompletionReview';
import {
  HVAC_COURSE_ID,
  HVAC_WORKBOOK_SLUG,
  HVAC_PRACTICE_LESSONS,
} from '@/lib/lms/hvac-workbook-contract';
import type { Workbook, WorkbookSection, WorkbookResponse } from '@/lib/lms/digital-workbooks';
import { useWorkbookSave } from './useWorkbookSave';
import { readWorkbookSelfCheckRecovery, recoverWorkbookSelfCheck, WORKBOOK_SELF_CHECK_LIMIT, type WorkbookAnswers } from '@/lib/lms/workbook-validation';
import { workbookWritingComplete } from '@/lib/lms/workbook-progression';
import { bookkeepingWorkedExample } from '@/lib/lms/bookkeeping-workbook-guidance';

const HvacPracticalWork = lazy(() => import('./HvacPracticalWork'));
const HvacRecoveryCase = lazy(() => import('./HvacRecoveryCase'));
const HvacServiceCalls = lazy(() => import('./HvacServiceCalls'));
const HvacTroubleshootingLab = lazy(() => import('./HvacTroubleshootingLab'));

function PromptText({ text, id }: { text: string; id?: string }) {
  const parts = text.split(/\s+(?=Guided:|Independent:|Expected |Reviewer rubric:)/);
  return <div id={id} className="mt-4 max-w-prose space-y-3 text-base leading-relaxed sm:text-lg">
    {parts.map((part, index) => <p key={index}><LinkedLearningText text={part} /></p>)}
  </div>;
}

export function SectionEditor({
  section,
  initial,
  hidden,
  readOnly,
  accountId,
  visual,
  workbookSlug,
  pdfUrl,
  onReviewSaved,
  sectionPicker,
  embedded = false,
  sharedLesson = false,
  showTimeclock = true,
}: {
  section: WorkbookSection;
  initial?: WorkbookResponse;
  hidden: boolean;
  readOnly: boolean;
  accountId: string;
  visual?: WorkbookVisual;
  workbookSlug: string;
  pdfUrl?: string | null;
  onReviewSaved?: (sectionId: string, reviewed: boolean) => void;
  sectionPicker: ReactNode;
  embedded?: boolean;
  sharedLesson?: boolean;
  showTimeclock?: boolean;
}) {
  const { draft, edit, save, submitSelfCheck, status, error, recoveryText } = useWorkbookSave(
    section.id,
    initial,
    readOnly,
    accountId,
  );
  const guideName = workbookSlug === BOOKKEEPING_WORKBOOK_SLUG ? BOOKKEEPING_INSTRUCTOR.name : 'PARIS';
  const teachingChapter = getWorkbookTeachingChapter(workbookSlug, section.section_number);
  const slides = workbookSlides(section, visual?.caption, guideName, teachingChapter);
  // With a worked-example slide in the deck, Practice 1 is not always at
  // index 1 — always locate it by its (frozen) answer field.
  const practice1Step = slides.findIndex((item) => item.field === 'practice1');
  const hasPractice1 = practice1Step !== -1;
  const hasMissingWriting = !workbookWritingComplete(
    draft.answers,
    Math.min(3, section.prompts.length),
  );
  const [step, setStep] = useState(0);
  const [moving, setMoving] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  // Formative simulations use the same versioned, authenticated workbook
  // writer as typed answers. Never replace a student's existing work or
  // mark a chapter reviewed just because a virtual exercise was attempted.
  async function recordPracticeAttempt(record: string): Promise<boolean> {
    if (!editorReady || readOnly || moving) return false;
    setLinkMessage('');
    const previous = draft.answers.practice3;
    const next = appendBusinessRetailAttempt(previous, record);
    if (next === null) {
      setLinkMessage('The practice summary could not be added. Practice 3 has a 6,000-character limit. Keep your work and shorten the existing response or summary before retrying.');
      return false;
    }
    if (next !== previous) {
      edit({ answers: { ...draft.answers, practice3: next }, reviewed: false });
      onReviewSaved?.(section.id, false);
    }
    return save();
  }
  const [selfCheckInput, setSelfCheckInput] = useState<string>();
  const initialSelfCheck = initial?.answers.selfCheck ?? '';
  const [savedSelfCheck, setSavedSelfCheck] = useState(initialSelfCheck);
  const [recoveredSelfChecks, setRecoveredSelfChecks] = useState<string[]>([]);
  const [submittingSelfCheck, setSubmittingSelfCheck] = useState(false);
  const [submittedSelfCheck, setSubmittedSelfCheck] = useState(false);
  const selfCheckText = selfCheckInput ?? savedSelfCheck;
  const [linkMessage, setLinkMessage] = useState('');
  // The two Business workbooks share lessons even where each has only one chapter.
  const targetSection = sharedLesson || workbookSlug === BARBER_WORKBOOK_SLUG ||
    workbookSlug === BUSINESS_RETAIL_WORKBOOK_SLUG || workbookSlug === 'business-esb-retail-projects-startup';
  const linkedPage = embedded
    ? `/workbooks/${encodeURIComponent(workbookSlug)}?section=${encodeURIComponent(section.id)}`
    : workbookLessonHref(section, workbookSlug, targetSection);
  const screenHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterMove = useRef(false);
  const slide = slides[step];
  const hvac = workbookSlug === HVAC_WORKBOOK_SLUG;
  const bookkeeping = workbookSlug === BOOKKEEPING_WORKBOOK_SLUG;
  const showNotesGuidance = bookkeeping && slide.field === 'notes' && hasPractice1;
  const answerTargets = workbookAnswerTargets(slides, bookkeeping && hasPractice1 &&
    Boolean(teachingChapter));
  const [answerFocus, setAnswerFocus] = useState<AnswerTarget | null>(null);
  const pendingCheck = bookkeeping && !readOnly && Boolean(selfCheckInput?.trim()) &&
    selfCheckText.trim() !== savedSelfCheck.trim();
  // Only a visible answer and an explicit action can submit a self-check.
  // Autosave, navigation and practice saves must leave other drafts alone.
  const saveStatus = pendingCheck && !error && !submittingSelfCheck
    ? status === 'Saved to your account' && !showNotesGuidance
      ? 'Practice work saved. Your self-check is still a draft.'
      : status === 'Ready to write' || status === 'Saved to your account'
        ? 'Your self-check is still a draft.'
        : status
    : status;
  useEffect(() => {
    if (!pendingCheck) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pendingCheck]);
  // The teaching chapter's worked example shows on practice screens for
  // every workbook that has teaching content; the bookkeeping prompt-parse
  // remains as the fallback when no teaching chapter example exists.
  const parsedWorkedExample = bookkeeping ? bookkeepingWorkedExample(section.prompts[1] || '') : null;
  const teachingExample = teachingChapter?.example?.trim() ? teachingChapter.example : null;
  const workedExample = teachingExample
    ? { example: teachingExample, activity: parsedWorkedExample?.activity }
    : parsedWorkedExample;
  const activityText = slide.field === 'practice2' && workedExample?.activity ? workedExample.activity : slide.text;
  // Step workspace: only for practice fields whose slide carries step
  // labels, and only when the saved answer is empty or already serialized
  // as step blocks. Legacy saved text keeps the single textarea exactly as
  // before and is never rewritten unless the student edits it.
  const practiceField = slide.field && /^practice[123]$/.test(slide.field) ? slide.field : null;
  const stepLabels = practiceField && slide.steps?.length ? slide.steps : null;
  const savedPractice = practiceField ? draft.answers[practiceField] : '';
  // The workspace mode is latched for the whole editing session from the
  // answer as it was LOADED (the `initial` prop never changes for a mounted
  // editor) — never re-derived from the live draft. Re-deriving it per
  // render let the field flip between the step workspace and the single
  // textarea mid-edit whenever the in-progress serialization momentarily
  // stopped parsing as steps, remounting the textareas under the learner.
  const loadedPractice = practiceField ? initial?.answers[practiceField] ?? '' : '';
  const latchedStepsMode = stepLabels
    ? loadedPractice === '' || splitWorkSteps(loadedPractice, stepLabels).mode === 'steps'
    : false;
  const splitPractice = stepLabels
    ? savedPractice === ''
      ? { mode: 'steps' as const, entries: ['', ...stepLabels.map(() => '')] }
      : latchedStepsMode
        ? (() => {
            const parsed = splitWorkSteps(savedPractice, stepLabels);
            // Stay in the workspace even if the live text momentarily does
            // not parse as steps: the full text rides in the leading entry,
            // so nothing the learner typed is hidden or lost.
            return parsed.mode === 'steps'
              ? parsed
              : { mode: 'steps' as const, entries: [savedPractice, ...stepLabels.map(() => '')] };
          })()
        : splitWorkSteps(savedPractice, stepLabels)
    : null;
  const useStepWorkspace = Boolean(stepLabels && splitPractice?.mode === 'steps');
  const stepEntries = splitPractice?.mode === 'steps' ? splitPractice.entries : null;
  function editSteps(nextEntries: string[]) {
    if (!practiceField || !stepLabels) return;
    setLinkMessage('');
    edit({
      ...draft,
      answers: { ...draft.answers, [practiceField]: joinWorkSteps(nextEntries, stepLabels) },
      reviewed: false,
    });
    onReviewSaved?.(section.id, false);
  }
  const positionKey = `workbook-screen:${accountId}:${section.id}`;
  const selfCheckKey = `workbook-self-check-draft:${accountId}:${section.id}`;
  const selfCheckRecoveryKey = `${selfCheckKey}:recovery`;
  useEffect(() => {
    if (!bookkeeping || readOnly || !accountId) return;
    try {
      const copies = readWorkbookSelfCheckRecovery(sessionStorage.getItem(selfCheckRecoveryKey));
      const stored = sessionStorage.getItem(selfCheckKey);
      const draft = stored === null ? null : recoverWorkbookSelfCheck(stored, initialSelfCheck);
      if (draft?.isCurrent) setSelfCheckInput(draft.text);
      if (draft && !draft.isCurrent && draft.text.trim() && !copies.includes(draft.text)) copies.push(draft.text);
      setRecoveredSelfChecks(copies);
      if (draft && !draft.isCurrent) {
        // Move the stale draft only after its separate recovery copy is durable.
        sessionStorage.setItem(selfCheckRecoveryKey, JSON.stringify(copies));
        sessionStorage.removeItem(selfCheckKey);
      }
    } catch {
      /* The editor still works when browser storage is unavailable. */
    }
  }, [bookkeeping, readOnly, accountId, selfCheckKey, selfCheckRecoveryKey, initialSelfCheck]);
  useEffect(() => {
    try {
      // Resolve explicit links before restoring an older browser position.
      // Keep embedded lessons on their own route and ignore unrelated hashes.
      if (!embedded && !window.location.hash.startsWith('#section-')) {
        const link = requestedWorkbookAnswer(new URLSearchParams(window.location.search), section, answerTargets);
        if (link) {
          setStep(link.step);
          setAnswerFocus(link);
          return;
        }
      }
      if (readOnly) return;
      // A different section is a different lesson. Never infer its completion
      // from training hours or from a previous browser session.
      const stored = sessionStorage.getItem(positionKey);
      if (stored !== null) {
        const value = Number(stored);
        if (Number.isInteger(value) && value >= 0 && value < slides.length) setStep(value);
      }
    } catch {
      /* Navigation still works when browser storage is disabled. */
    } finally {
      // Enable the server-rendered controls only after the answer, self-check
      // and screen recovery effects have run. Pre-hydration edits are lost.
      setEditorReady(true);
    }
    // The editor is keyed by account and section. Replaying this effect on
    // every edit would reset the active screen and steal keyboard focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionKey, readOnly, slides.length, embedded]);
  useEffect(() => {
    if (!answerFocus || hidden || !editorReady || answerFocus.step !== step) return;
    // Wait for the chapter picker and the correct answer screen to mount.
    const frame = requestAnimationFrame(() => {
      const suffix = answerFocus.field === 'selfCheck' ? 'self-check' : answerFocus.field;
      const field = document.getElementById(section.id + '-' + suffix);
      if (field instanceof HTMLTextAreaElement) {
        field.scrollIntoView?.({ block: 'center' });
        if (field.disabled) screenHeading.current?.focus({ preventScroll: true });
        else field.focus({ preventScroll: true });
      }
      // A newer link can be selected before this frame finishes, even on the same slide.
      setAnswerFocus(current => current === answerFocus ? null : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [answerFocus, hidden, editorReady, section.id, step]);
  useEffect(() => {
    if (!focusAfterMove.current) return;
    focusAfterMove.current = false;
    screenHeading.current?.focus();
  }, [step]);
  function changeSelfCheck(value: string | undefined) {
    setSelfCheckInput(value);
    setLinkMessage('');
    if (!accountId) return false;
    try {
      if (value === undefined || value === '') sessionStorage.removeItem(selfCheckKey);
      else sessionStorage.setItem(selfCheckKey, JSON.stringify({ text: value, basedOn: savedSelfCheck }));
      return true;
    } catch {
      /* The answer remains editable in this tab. */
      return false;
    }
  }
  function restoreOlderSelfCheck(text: string) {
    // Retain the recovery copy if we cannot persist its replacement draft.
    if (!changeSelfCheck(text)) return;
    const remaining = recoveredSelfChecks.filter(copy => copy !== text);
    try {
      sessionStorage.setItem(selfCheckRecoveryKey, JSON.stringify(remaining));
      setRecoveredSelfChecks(remaining);
    } catch {
      /* Keep the older copy if storage cannot be updated. */
    }
    setSubmittedSelfCheck(false);
  }
  async function submitCheckAnswer() {
    const answer = selfCheckText.trim();
    if (readOnly || submittingSelfCheck || !answer) return;
    setSubmittingSelfCheck(true);
    setSubmittedSelfCheck(false);
    try {
      if (await submitSelfCheck(answer)) {
        setLinkMessage('');
        setSavedSelfCheck(answer);
        changeSelfCheck(undefined);
        setSubmittedSelfCheck(true);
      }
    } finally {
      setSubmittingSelfCheck(false);
    }
  }
  async function move(next: number, focusHeading = false, target?: AnswerTarget) {
    if (moving || submittingSelfCheck) return;
    setMoving(true);
    try {
      if (!(await save())) return;
      focusAfterMove.current = focusHeading;
      setStep(next);
      setAnswerFocus(target ?? null);
      if (!embedded) {
        const url = new URL(window.location.href);
        if (target) {
          url.hash = '';
          url.searchParams.set('section', section.id);
          url.searchParams.set('answer', target.field);
        } else if (url.searchParams.has('answer')) {
          url.searchParams.delete('answer');
        }
        if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
      }
      if (!readOnly) {
        try {
          sessionStorage.setItem(positionKey, String(next));
        } catch {
          /* Optional position only. */
        }
      }
    } finally {
      setMoving(false);
    }
  }
  return (
    <section hidden={hidden} aria-labelledby={`section-${section.id}`}>
      <LearningWorkspace
        instructionLabel="Workbook instructions & answers"
        previewLabel="Practice preview"
        instructions={
          <>
            {sectionPicker}
            {!hidden &&
            showTimeclock &&
            !readOnly &&
            section.course_id &&
            section.course_id !== HVAC_COURSE_ID &&
            section.lesson_id ? (
              <TheoryTimeclock courseId={section.course_id} lessonId={section.lesson_id} />
            ) : null}
            {!hidden &&
            showTimeclock &&
            readOnly &&
            section.course_id &&
            section.course_id !== HVAC_COURSE_ID ? (
              <p className="my-4 rounded-xl border border-amber-300 bg-amber-50 p-4 font-bold text-amber-950">
                Theory Timeclock is available for this section in the learner's own account.
                Clocking and saving are disabled in admin preview.
              </p>
            ) : null}
            <p className="text-sm text-slate-600">Guided workbook · {section.unit.split(' — Objectives:')[0]}</p>
            <h2
              id={`section-${section.id}`}
              className="mt-2 break-words text-xl font-bold leading-snug sm:text-2xl"
            >
              {section.section_number}. {section.title}
            </h2>
            {linkedPage && !embedded ? (
              <a className="inline-flex min-h-12 items-center font-bold underline"
                href={linkedPage}
                aria-disabled={!editorReady || moving || submittingSelfCheck}
                onClick={async event => {
                  if (!editorReady || moving || submittingSelfCheck) {
                    event.preventDefault();
                    return;
                  }
                  if (readOnly || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  if (pendingCheck) {
                    setLinkMessage('Use Submit self-check on the first screen to save that draft before leaving.');
                    return;
                  }
                  setLinkMessage('');
                  setMoving(true);
                  try {
                    if (await save()) window.location.assign(linkedPage);
                    else setLinkMessage('Your answers could not be saved. Keep this page open and retry.');
                  } finally {
                    setMoving(false);
                  }
                }}>
                {'Open the matching course lesson'}
              </a>
            ) : null}
            <nav aria-label={`Chapter ${section.section_number} answer boxes`} className="my-4 flex flex-wrap gap-2">
              {answerTargets.map(target => (
                <a key={target.field}
                  href={workbookAnswerHref(workbookSlug, section.id, target.field)}
                  aria-disabled={!editorReady || moving || submittingSelfCheck}
                  className="inline-flex min-h-12 items-center rounded-lg border border-teal-700 bg-white px-3 py-2 font-semibold text-teal-900 underline underline-offset-4"
                  onClick={event => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    if (editorReady) void move(target.step, false, target);
                  }}>
                  {target.label}
                </a>
              ))}
            </nav>
            {linkMessage && <p role="alert" className="mb-3 font-semibold text-red-900">{linkMessage}</p>}
            {!embedded && section.lesson_published === false && (
              <p role="status" className="my-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                The matching course lesson is not available to learners yet. Your workbook remains here.
                {' '}<a href={`/lms/support?topic=lesson-access&section=${encodeURIComponent(section.id)}`}
                  className="inline-flex min-h-12 items-center font-semibold underline">Get help with this lesson</a>
              </p>
            )}
            <div className="my-6 overflow-hidden rounded-2xl border border-stone-300 bg-white shadow-sm">
              <div className="bg-teal-50 p-5 text-slate-950 sm:p-8">
                <p className="text-sm font-semibold text-teal-800">
                  Screen {step + 1} of {slides.length}
                </p>
                <progress
                  aria-label="Section screens"
                  value={step + 1}
                  max={slides.length}
                  className="my-3 h-2 w-full accent-amber-300"
                />
                <h3 ref={screenHeading} tabIndex={-1} className="text-xl font-bold leading-snug sm:text-2xl">{slide.title}</h3>
                <PromptText text={activityText} id={`${section.id}-activity-instructions`} />
                {showNotesGuidance && (
                  <div className="mt-4 space-y-3">
                    <p>The box below is for your study notes. Each practice activity has its own answer box.</p>
                    <button
                      type="button"
                      disabled={!editorReady || moving}
                      onClick={() => { void move(practice1Step, true); }}
                      className="min-h-12 rounded-lg bg-stone-900 px-5 py-3 font-semibold text-white disabled:opacity-40"
                    >
                      {moving ? 'Saving…' : 'Open Practice 1 answer box'}
                    </button>
                  </div>
                )}
                {hvac && (
                  <p className="mt-4 text-base leading-relaxed" id={`${section.id}-next-step`}>
                    <strong>Your next step: </strong>
                    {readOnly
                      ? 'Explore the instructions and practice tools. This is an administrator preview: answers and completion cannot be saved here.'
                      : slide.review
                        ? 'Check every response below, then check the chapter review box. Wait for “Saved to your account,” then return to the course for its assessment and lesson completion.'
                        : slide.field === 'notes'
                          ? 'Read the explanation below and explore any practice tools. Write your notes in the answer box, then choose Next.'
                          : slide.field === 'nextGoal'
                            ? 'Write your next practice goal, then choose Next to review all your chapter answers.'
                            : 'Read this activity, use the practice tools when relevant, and write your explanation in the answer box. Choose Next to save and continue.'}
                  </p>
                )}
              </div>
              {/* Keep embedded lab controls visible but inactive until handlers are ready. */}
              <fieldset disabled={!editorReady} aria-label="Workbook activities" className="m-0 min-w-0 border-0 p-5 sm:p-8">
                {!hidden && !embedded && <WorkbookNarration text={slide.narration} guideName={guideName} />}
                {workedExample && slide.field && slide.field !== 'nextGoal' ? (
                  <aside aria-label="Worked example" className="my-5 rounded-xl border border-slate-300 bg-slate-50 p-4">
                    <h4 className="font-bold">Worked example — read before writing</h4>
                    <PromptText text={workedExample.example} />
                  </aside>
                ) : null}
                {slide.field && useStepWorkspace && stepEntries ? (
                  <div className="my-5">
                    <label
                      htmlFor={`${section.id}-${slide.field}`}
                      className="mb-3 block text-lg font-semibold"
                    >
                      {`My answer for ${slide.title.toLowerCase()}`}
                    </label>
                    {stepEntries[0] ? (
                      <div className="mb-4">
                        <span className="mb-2 block font-semibold">Earlier writing — kept exactly as saved</span>
                        <textarea
                          id={`${section.id}-${slide.field}-leading`}
                          aria-label="Earlier writing, kept exactly as saved"
                          aria-describedby={`${section.id}-activity-instructions${hvac ? ` ${section.id}-next-step` : ''}`}
                          value={stepEntries[0]}
                          disabled={!editorReady || readOnly}
                          onChange={(event) => {
                            editSteps([event.target.value, ...stepEntries.slice(1)]);
                          }}
                          onBlur={() => {
                            void save();
                          }}
                          maxLength={6000}
                          rows={3}
                          className="w-full rounded-xl border border-stone-400 bg-white p-4 text-lg leading-loose focus:outline-none focus:ring-2 focus:ring-amber-600 disabled:bg-stone-100"
                        />
                      </div>
                    ) : null}
                    {stepLabels!.map((label, index) => (
                      <div key={`${index}-${label}`} className="mb-4">
                        <span className="mb-2 block font-semibold">{WORK_STEP_HEADER(index + 1, label)}</span>
                        <textarea
                          id={index === 0 ? `${section.id}-${slide.field}` : `${section.id}-${slide.field}-step-${index + 1}`}
                          aria-label={index === 0 ? undefined : WORK_STEP_HEADER(index + 1, label)}
                          aria-describedby={`${section.id}-activity-instructions${hvac ? ` ${section.id}-next-step` : ''}`}
                          value={stepEntries[index + 1] ?? ''}
                          disabled={!editorReady || readOnly}
                          onChange={(event) => {
                            const nextEntries = [...stepEntries];
                            nextEntries[index + 1] = event.target.value;
                            editSteps(nextEntries);
                          }}
                          onBlur={() => {
                            void save();
                          }}
                          maxLength={6000}
                          rows={4}
                          className="w-full rounded-xl border border-stone-400 bg-white p-4 text-lg leading-loose focus:outline-none focus:ring-2 focus:ring-amber-600 disabled:bg-stone-100"
                        />
                      </div>
                    ))}
                  </div>
                ) : slide.field && (
                  <div className="my-5">
                    <label
                      htmlFor={`${section.id}-${slide.field}`}
                      className="mb-3 block text-lg font-semibold"
                    >
                      {slide.field === 'notes'
                        ? 'My key ideas, words to define, and questions for my instructor'
                        : slide.field === 'nextGoal'
                          ? 'My next practice goal and any instructor feedback'
                          : `My answer for ${slide.title.toLowerCase()}`}
                    </label>
                    <textarea
                      id={`${section.id}-${slide.field}`}
                      aria-describedby={`${section.id}-activity-instructions${hvac ? ` ${section.id}-next-step` : ''}`}
                      value={draft.answers[slide.field]}
                      disabled={!editorReady || readOnly}
                      onChange={(event) => {
                        setLinkMessage('');
                        edit({
                          ...draft,
                          answers: { ...draft.answers, [slide.field!]: event.target.value },
                          reviewed: false,
                        });
                        onReviewSaved?.(section.id, false);
                      }}
                      onBlur={() => {
                        void save();
                      }}
                      maxLength={6000}
                      rows={6}
                      className="w-full rounded-xl border border-stone-400 bg-white p-4 text-lg leading-loose focus:outline-none focus:ring-2 focus:ring-amber-600 disabled:bg-stone-100"
                    />
                  </div>
                )}
                {!hidden &&
                workbookSlug === 'prestige-elevation-barbering' ? (
                  <BarberWorkbookSimulator key={section.id} sectionNumber={section.section_number} visible={slide.field === 'practice1'} readOnly={readOnly} onRecord={recordPracticeAttempt} />
                ) : null}
                {!hidden &&
                [
                  'prestige-elevation-cosmetology',
                  'prestige-elevation-esthetics',
                  'prestige-elevation-nail-technology',
                ].includes(workbookSlug) ? (
                  <BeautyWorkbookSimulator key={section.id} slug={workbookSlug} sectionNumber={section.section_number} visible={slide.field === 'practice1'} readOnly={readOnly} onRecord={recordPracticeAttempt} />
                ) : null}

                {!hidden && bookkeeping ? (
                  <BusinessWorkbookSimulator key={section.id} workbookSlug={workbookSlug} sectionNumber={section.section_number} sectionTitle={section.title} visible={slide.field === 'practice1'} readOnly={readOnly} onRecord={recordPracticeAttempt} />
                ) : null}

                {!hidden && workbookSlug === BOOKKEEPING_WORKBOOK_SLUG && isBookkeepingLabSection(section.section_number) && section.course_id && section.lesson_id ? (
                  <WorkbookLessonSimulation courseId={section.course_id} lessonId={section.lesson_id} readOnly={readOnly} />
                ) : null}
                {!hidden && bookkeeping && isBookkeepingPayrollSection(section.section_number) ? (
                  <BookkeepingPayrollWorkbookLab key={section.id} visible={slide.field === 'practice1'} readOnly={readOnly} onRecord={async (record) => {
                    if (readOnly || moving) return false;
                    const previous = draft.answers.practice1;
                    if (previous.split('\n\n').includes(record)) return save();
                    const next = [previous, record].filter(Boolean).join('\n\n');
                    if (next.length > 6000) return false;
                    edit({ answers: { ...draft.answers, practice1: next }, reviewed: false });
                    onReviewSaved?.(section.id, false);
                    return save();
                  }}/>
                ) : null}
                {!hidden && workbookSlug === HVAC_WORKBOOK_SLUG ? (
                  <HvacWorkbookTeaching number={section.section_number} hideNarration={embedded} />
                ) : null}
                {!hidden && workbookSlug !== HVAC_WORKBOOK_SLUG ? (
                  <WorkbookTeaching
                    slug={workbookSlug}
                    number={section.section_number}
                    hideNarration={embedded}
                    selfCheck={showNotesGuidance ? (
                      <div className="mt-3 space-y-3">
                        <label htmlFor={`${section.id}-self-check`} className="block font-semibold">
                          Your self-check answer
                        </label>
                        <textarea
                          id={`${section.id}-self-check`}
                          value={selfCheckText}
                          onChange={({ target }) => {
                            changeSelfCheck(target.value);
                            setSubmittedSelfCheck(false);
                          }}
                          readOnly={readOnly}
                          disabled={submittingSelfCheck || (!readOnly && !editorReady)}
                          maxLength={WORKBOOK_SELF_CHECK_LIMIT}
                          rows={3}
                          className="block w-full rounded-lg border border-stone-400 p-3"
                        />
                        {!readOnly && recoveredSelfChecks.map((copy, index) => (
                          <div key={copy} className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                            <p>This draft could not be matched to your saved answer. It has not replaced it.</p>
                            <label htmlFor={`${section.id}-older-self-check-${index}`}>Older self-check draft (not submitted)</label>
                            <textarea id={`${section.id}-older-self-check-${index}`} readOnly value={copy}
                              rows={3} className="block w-full rounded-lg border border-stone-400 p-3" />
                            <button type="button"
                              disabled={submittingSelfCheck || Boolean(selfCheckInput?.trim() && selfCheckInput !== savedSelfCheck)}
                              onClick={() => restoreOlderSelfCheck(copy)}
                              className="min-h-12 rounded-lg border border-stone-400 px-4 py-2">
                              Use older draft for editing
                            </button>
                          </div>
                        ))}
{!readOnly && (
                          <button type="button"
                            disabled={!editorReady || moving || submittingSelfCheck || !pendingCheck}
                            onClick={() => { void submitCheckAnswer(); }}
                            className="min-h-12 rounded-lg bg-slate-900 px-5 py-3 font-semibold text-white disabled:opacity-50">
                            Submit self-check
                          </button>
                        )}
                        {submittedSelfCheck && <p role="status">Self-check submitted and saved to your account.</p>}
                        {pendingCheck &&
                          <p className="text-sm">Submit this draft to save it to your account.</p>}
                        <p className="text-sm">Practice 1 has a separate answer box. Choose Next beside
                          { ` ${step + 1} / ${slides.length}` } or Open Practice 1 answer box.</p>
                      </div>
                    ) : undefined}
                  />
                ) : null}
                {!hidden &&
                section.course_id === HVAC_COURSE_ID &&
                [5, 12].includes(section.section_number) ? (
                  <HvacSystemLab />
                ) : null}
                {!hidden && hvac && section.course_id === HVAC_COURSE_ID && [8,9,10,12].includes(section.section_number) ? (
                  <Suspense fallback={<p>Loading the chapter practical…</p>}>
                    {section.section_number === 9 && <HvacRecoveryCase />}
                    <HvacPracticalWork key={section.id} chapter={section.section_number} readOnly={readOnly} />
                  </Suspense>
                ) : null}
                {!hidden && hvac && section.course_id === HVAC_COURSE_ID && [12,14].includes(section.section_number) ? (
                  <Suspense fallback={<p>Loading the service-call trainer…</p>}>
                    <HvacServiceCalls accountId={accountId} readOnly={readOnly} guidedOnly={section.section_number === 12} />
                  </Suspense>
                ) : null}
                {!hidden && hvac && section.course_id === HVAC_COURSE_ID && section.section_number === 14 ? (
                  <Suspense fallback={<p>Loading the optional troubleshooting activity…</p>}>
                    <HvacTroubleshootingLab
                      readOnly={readOnly}
                      reviewed={draft.reviewed}
                      notes={draft.answers.notes}
                      onAppend={async (record) => {
                        const notes = draft.answers.notes;
                        if (readOnly || moving || draft.reviewed || notes.trim().length < 10) return false;
                        if (!notes.includes(record)) {
                          const next = notes + '\n\n' + record;
                          if (next.length > 6000) return false;
                          edit({ ...draft, answers: { ...draft.answers, notes: next } });
                        }
                        return save();
                      }}
                    />
                  </Suspense>
                ) : null}
                {!hidden &&
                [
                  BUSINESS_RETAIL_WORKBOOK_SLUG,
                  `${BUSINESS_RETAIL_WORKBOOK_SLUG}-startup`,
                ].includes(workbookSlug) ? (
                  <BusinessRetailWorkbookLab
                    sectionNumber={section.section_number}
                    readOnly={readOnly}
                    onRecord={async (record) => {
                      if (readOnly || moving) return false;
                      const previous = draft.answers.practice3;
                      const next = appendBusinessRetailAttempt(previous, record);
                      if (next === null) return false;
                      // A rejected save preserves the local draft. Retry that
                      // exact record through the same version-checked writer.
                      if (next === previous) return save();
                      edit({ answers: { ...draft.answers, practice3: next }, reviewed: false });
                      onReviewSaved?.(section.id, false);
                      return save();
                    }}
                  />
                ) : null}

                {slide.review && (
                  <dl className="space-y-4">
                    {slides
                      .filter((item) => item.field)
                      .map((item) => (
                        <div key={item.field}>
                          <dt className="font-bold">{item.title}</dt>
                          <dd className="mt-1 whitespace-pre-wrap break-words leading-relaxed">
                            {draft.answers[item.field!] ||
                              'No response yet. Return to this activity to add your answer.'}
                          </dd>
                          {(draft.answers[item.field!] || '').trim().length < 10 ? (
                            <p className="mt-2 text-sm font-semibold text-amber-900">Add a complete response of at least 10 characters before reviewing this chapter.</p>
                          ) : null}
                          <button type="button" disabled={!editorReady || moving} onClick={() => { void move(slides.indexOf(item)); }} className="mt-2 min-h-12 rounded-lg border border-slate-400 px-4 py-3 font-semibold">Edit {item.title.toLowerCase()}</button>
                        </div>
                      ))}
                  </dl>
                )}
                <nav
                  aria-label="Workbook screens"
                  className="mt-6 flex items-center justify-between gap-4"
                >
                  <button
                    type="button"
                    disabled={!editorReady || step === 0 || moving}
                    onClick={() => {
                      void move(step - 1);
                    }}
                    className="min-h-12 rounded-lg border border-stone-400 px-5 py-3 font-semibold disabled:opacity-40"
                  >
                    Back
                  </button>
                  <span className="text-sm">
                    {step + 1} / {slides.length}
                  </span>
                  <button
                    type="button"
                    disabled={!editorReady || step === slides.length - 1 || moving}
                    onClick={() => {
                      void move(step + 1);
                    }}
                    className="min-h-12 rounded-lg bg-stone-900 px-5 py-3 font-semibold text-white disabled:opacity-40"
                  >
                    {moving ? 'Saving…' : slide.review ? 'Review below' : 'Next'}
                  </button>
                </nav>
              </fieldset>
            </div>
            {slide.review && (
              <label className="flex items-start gap-3 py-4 text-base leading-relaxed">
                <input
                  type="checkbox"
                  checked={draft.reviewed}
                  disabled={readOnly || hasMissingWriting}
                  className="mt-1 h-6 w-6 shrink-0"
                  onChange={(event) => {
                    const reviewed = event.target.checked;
                    edit({ ...draft, reviewed });
                    void save().then((saved) => {
                      if (saved) onReviewSaved?.(section.id, reviewed);
                    });
                  }}
                />
                I reviewed this lesson and my practice responses. This is my study checklist, not
                instructor approval.
              </label>
            )}
            {slide.review && hasMissingWriting && (
              <p className="text-sm font-semibold text-amber-900">
                Finish each writing activity with at least 10 characters before checking this
                section as reviewed. Personal reflections are saved without right-or-wrong grades.
              </p>
            )}
            {recoveryText && (
              <details className="my-4 rounded-xl border border-amber-400 bg-amber-50 p-4">
                <summary className="cursor-pointer font-bold">
                  Copy unsaved answers from this browser
                </summary>
                <p className="my-3">
                  Compare this copy with your saved work before editing. It has not replaced your
                  account answers.
                </p>
                <textarea
                  aria-label="Unsaved workbook recovery copy"
                  readOnly
                  value={recoveryText}
                  rows={12}
                  className="w-full rounded-lg border border-slate-400 bg-white p-3"
                />
              </details>
            )}
            <button
              type="button"
              disabled={!editorReady || readOnly || moving || submittingSelfCheck}
              onClick={() => { void save(); }}
              className="min-h-12 rounded-lg bg-slate-900 px-5 py-3 font-semibold text-white disabled:opacity-50"
            >
              Save answers
            </button>
            {pendingCheck && !showNotesGuidance && (
              <button type="button" disabled={!editorReady || moving || submittingSelfCheck}
                onClick={() => { void move(0, true); }}
                className="min-h-12 px-4 py-3 font-semibold underline">
                Review self-check draft
              </button>
            )}
            <p className="mt-3 text-sm leading-relaxed">
              <span
                role="status"
                aria-live="polite"
                className={`mb-2 block font-semibold ${error ? 'text-red-700' : 'text-slate-700'}`}
              >
                {readOnly ? 'Preview · saving is disabled' : saveStatus}
              </span>
              Wait for “Saved to your account” before closing. Saving does not add training hours or
              mark a course lesson complete.
            </p>
          </>
        }
        preview={
          <>
            <p className="text-sm font-semibold text-teal-900">
              {section.section_number}. {section.title} · {slide.title}
            </p>
            {pdfUrl && section.pdf_page > 0 ? (
              <WorkbookPdfPage url={pdfUrl} page={section.pdf_page} title={section.title} />
            ) : pdfUrl ? (
              <p className="my-4 rounded-xl border border-slate-300 bg-white p-5 text-sm leading-relaxed shadow-sm">
                This section does not have a mapped workbook page yet.{' '}
                <a href={pdfUrl} target="_blank" rel="noreferrer" className="font-bold underline">
                  Open the workbook PDF
                </a>{' '}
                to read the whole book.
              </p>
            ) : null}
            {visual ? (
              <WorkbookLessonPicture key={visual.src} visual={visual} />
            ) : (
              <p className="rounded-xl border border-slate-200 bg-white p-5 leading-relaxed">
                {embedded ? 'Your answers save to your account here, inside the lesson.' : section.course_id && section.lesson_id
                  ? 'Use Open the matching course lesson to review the teaching. The activity instructions and answer box are in Workbook instructions & answers.'
                  : 'Follow the activity instructions and write in the answer box. Use Back to check an earlier screen.'}
              </p>
            )}

            <p className="text-sm leading-relaxed text-slate-600">
              Read the activity instructions, write in the answer box, then choose Next.
              On a phone, the practice preview appears below the answer area in Split view.
            </p>
          </>
        }
      />
    </section>
  );
}

export default function DigitalWorkbook({
  workbook,
  sections,
  responses,
  readOnly,
  accountId,
  accountLabel,
  pdfUrl,
  showTimeclock = true,
}: {
  workbook: Workbook;
  sections: WorkbookSection[];
  responses: WorkbookResponse[];
  readOnly: boolean;
  accountId: string;
  accountLabel?: string;
  pdfUrl?: string | null;
  // Server-resolved Theory Timeclock scope for the viewing learner
  // (dashboard scoping fix, 2026-12-02): pages pass false for learners
  // the theory clock does not track, so they are never shown a clock-in
  // inside their workbook.
  showTimeclock?: boolean;
}) {
  // Always start with the first workbook lesson when entering from a dashboard.
  // Existing writing is preserved, but a saved browser slide position must never
  // teleport a learner to Week 7 or conceal earlier sections.
  const [active, setActive] = useState(sections[0]?.id ?? '');
  const [chaptersReady, setChaptersReady] = useState(false);
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(
    () => new Set(responses.filter((row) => row.reviewed).map((row) => row.section_id)),
  );
  const chapterNavigation = useRef<HTMLDivElement>(null);
  const previousChapter = useRef(active);
  useEffect(() => {
    if (previousChapter.current === active) return;
    previousChapter.current = active;
    chapterNavigation.current?.focus();
  }, [active]);
  useEffect(() => {
    function selectLinkedSection() {
      const query = new URLSearchParams(window.location.search);
      const requested = window.location.hash.match(/^#section-([a-z0-9_-]+)$/i)?.[1]
        ?? query.get('section') ?? query.get('chapter');
      if (!requested) return;
      const linked = sections.find((section) => section.id === requested)
        ?? sections.find((section) => String(section.section_number) === requested);
      if (linked) setActive(linked.id);
    }
    selectLinkedSection();
    setChaptersReady(true);
    window.addEventListener('hashchange', selectLinkedSection);
    return () => window.removeEventListener('hashchange', selectLinkedSection);
  }, [sections]);
  function selectChapter(id: string) {
    setActive(id);
    const url = new URL(window.location.href);
    url.searchParams.delete('answer');
    url.hash = 'section-' + id;
    window.history.replaceState(window.history.state, '', url);
  }
  const reviewSaved = (id: string, reviewed: boolean) => {
    setReviewedIds((previous) => {
      const next = new Set(previous);
      if (reviewed) next.add(id);
      else next.delete(id);
      return next;
    });
    // Let the learner decide when to move on after a confirmed saved review.
  };
  const chapterIndex = sections.findIndex((section) => section.id === active);
  const courseId = sections.find((section) => section.course_id)?.course_id;
  const visuals = workbookVisualAssignments(workbook.slug, sections);
  const lessonCounts = new Map<string, number>();
  for (const { lesson_id } of sections) {
    if (lesson_id) lessonCounts.set(lesson_id, (lessonCounts.get(lesson_id) ?? 0) + 1);
  }
  return (
    <div className="min-h-screen bg-stone-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-[1600px]">
        <nav aria-label="Workbook navigation" className="flex flex-wrap gap-5">
          <a href="/workbooks" className="inline-block py-3 underline">All my workbooks</a>
          {courseId ? <a href={`/lms/courses/${courseId}`} className="inline-block py-3 underline">Back to my course</a> : null}
        </nav>
        <p className="mt-3 text-sm font-semibold">ELEVATE FOR HUMANITY · WORKBOOK</p>
        <h1 className="mt-2 text-2xl font-bold leading-snug sm:text-3xl">{workbook.slug === BOOKKEEPING_WORKBOOK_SLUG ? 'Bookkeeping practice workbook' : workbook.title}</h1>
        {workbook.cover_image && (
          <img
            src={workbookCover(workbook.slug, workbook.cover_image)}
            alt={`${workbook.title} cover`}
            className="my-4 h-auto max-h-40 w-full max-w-xs rounded-lg object-contain sm:max-h-56"
          />
        )}
        {workbook.slug === HVAC_WORKBOOK_SLUG && (
          <details className="my-4 rounded-xl border border-slate-300 bg-white p-4">
            <summary className="cursor-pointer font-bold">
              HVAC workbook requirements & practice tests
            </summary>
            {workbook.slug === HVAC_WORKBOOK_SLUG && (
              <img
                src="/images/courses/epa608-workbook-20261102.webp"
                alt="Elevate for Humanity EPA 608 Refrigeration Types I, II and III illustrated practice workbook cover"
                width={1024}
                height={1536}
                className="my-5 h-auto w-32 max-w-full rounded-lg border border-stone-300 shadow-sm sm:w-40"
              />
            )}
            {workbook.slug === HVAC_WORKBOOK_SLUG && (
              <section
                className="my-5 rounded-xl border border-amber-400 bg-amber-50 p-5"
                aria-label="Required HVAC workbook and practice tests"
              >
                <h2 className="text-xl font-bold">Required to finish your HVAC course</h2>
                <p className="mt-3 leading-relaxed">
                  Complete all 17 chapters and 51 activities. Save notes, each practice response,
                  and your next goal with at least 10 meaningful characters in every field, then
                  review and save each chapter checklist. Pass each of the four practice tests at
                  80% or higher. Submit the separate written practicals in Chapters 8, 9, 10 and 12.
                  Reopen each record for instructor comments, corrections and approval.
                  Your existing lesson progress stays saved. Internal practice does
                  not award EPA certification or hands-on hours.
                </p>
                <div className="mt-4 flex flex-wrap gap-3">
                  {HVAC_PRACTICE_LESSONS.map((test) => (
                    <a
                      className="min-h-12 rounded-lg border border-stone-500 bg-white px-4 py-3 font-bold underline"
                      href={`/lms/courses/${HVAC_COURSE_ID}/lessons/${test.id}`}
                      key={test.id}
                    >
                      {test.title} practice test · 25 questions
                    </a>
                  ))}
                </div>
              </section>
            )}
          </details>
        )}
        <section aria-label="How to use this workbook" className="my-4 rounded-xl border border-teal-300 bg-teal-50 p-4">
          <h2 className="text-lg font-bold">What do I do first?</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed">
            <li>Choose a chapter. Read or watch its matching course lesson first.</li>
            <li>Write your notes and answer each practice activity. Next saves your work and opens the next screen.</li>
            <li>Write your next practice goal. On Review your work, check your answers and mark the chapter reviewed.</li>
            <li>Wait for “Saved to your account,” then choose Next chapter. Use Back to my course for lesson assessments.</li>
          </ol>
          <p className="mt-3 text-sm leading-relaxed">Saving writing and reviewing a chapter do not by themselves complete the course or award training hours.</p>
        </section>
        <details className="my-4 rounded-xl border border-stone-300 bg-white p-4">
          <summary className="cursor-pointer font-semibold">
            Workbook license and access
          </summary>
          <p className="text-sm leading-relaxed">
            © 2026 Elevate for Humanity. All rights reserved. This workbook is licensed only to the
            authorized learner. Unauthorized copying, recording, resale, scraping, and
            redistribution are prohibited.
          </p>
          <p className="mt-2 break-all text-xs">Licensed account: {accountLabel || accountId}</p>
        </details>
        {readOnly && (
          <p role="status" className="my-4 rounded-lg border border-amber-400 p-4">
            Read-only preview. Learners with an active enrollment or verified workbook purchase can
            save answers in their own accounts.
          </p>
        )}
        {workbook.slug === HVAC_WORKBOOK_SLUG && (
          <details className="mb-5 rounded-xl border border-slate-300 bg-white p-4">
            <summary className="cursor-pointer font-bold">My HVAC completion checklist</summary>
            <HvacCompletionReview key={accountId} accountId={accountId} readOnly={readOnly} />
          </details>
        )}
        {sections.length ? (
          <>
            <div ref={chapterNavigation} tabIndex={-1} className="my-5 scroll-mt-4 rounded-xl border border-slate-300 bg-white p-4 focus:outline focus:outline-2 focus:outline-teal-700">
              <label htmlFor="workbook-section" className="mb-2 block text-lg font-bold">Choose a workbook section</label>
              <select id="workbook-section" disabled={!chaptersReady} value={active} onChange={(event) => selectChapter(event.target.value)} className="min-h-12 w-full min-w-0 rounded-lg border border-slate-400 bg-white p-3 text-base">
                {sections.map((section) => <option key={section.id} value={section.id}>{section.section_number}. {section.title}</option>)}
              </select>
              <p className="mt-3 text-sm leading-relaxed" aria-live="polite">Available chapter {chapterIndex + 1} of {sections.length} · {sections.filter((section) => reviewedIds.has(section.id)).length} reviewed</p>
              <p className="mt-2 text-sm leading-relaxed">You may return to any available chapter. Chapters still being prepared are not shown here.</p>
            </div>
            {sections.map((section) => (
              <SectionEditor
                key={accountId + ":" + section.id}
                section={section}
                sharedLesson={(lessonCounts.get(section.lesson_id ?? '') ?? 0) > 1}
                workbookSlug={workbook.slug}
                pdfUrl={pdfUrl}
                visual={visuals[section.id]}
                initial={responses.find((row) => row.section_id === section.id)}
                hidden={section.id !== active}
                readOnly={readOnly}
                accountId={accountId}
                showTimeclock={showTimeclock}
                onReviewSaved={reviewSaved}
                sectionPicker={null}
              />
            ))}
            <nav aria-label="Workbook chapters" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white p-4">
              <button type="button" disabled={!chaptersReady || chapterIndex <= 0} onClick={() => selectChapter(sections[chapterIndex - 1].id)} className="min-h-12 rounded-lg border px-4 py-3 font-bold disabled:opacity-40">Previous chapter</button>
              <button type="button" disabled={!chaptersReady || chapterIndex >= sections.length - 1 || (!readOnly && !reviewedIds.has(active))} onClick={() => selectChapter(sections[chapterIndex + 1].id)} className="min-h-12 rounded-lg bg-teal-900 px-4 py-3 font-bold text-white disabled:opacity-40">Next chapter</button>
              {!readOnly && !reviewedIds.has(active) ? <p className="w-full text-sm leading-relaxed">Complete the writing and save your chapter review to use Next chapter. You can use the chapter menu to revisit other available work.</p> : null}
              {chapterIndex === sections.length - 1 && reviewedIds.has(active) ? <p className="w-full leading-relaxed">This is the last currently available chapter. Return to your course for assessments and any remaining requirements.</p> : null}
            </nav>
          </>
        ) : (
          <p className="rounded-lg border p-5 leading-relaxed">
            No sections are available yet. Check your course release schedule or contact your
            instructor.
          </p>
        )}
      </div>
    </div>
  );
}

