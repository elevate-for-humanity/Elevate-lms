"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import {
  BEAUTY_PRACTICE_TARGETS,
  type BeautyPractice,
} from "@/lib/lms/beauty-workbook-practice";
import WorkbookNarration from "./WorkbookNarration";
import { LearningPreview } from "@/components/lms/LearningWorkspace";

const WorkbookStation3D = lazy(() => import("./WorkbookStation3D"));
export type BeautyPracticeProps = {
  visible?: boolean;
  readOnly?: boolean;
  onRecord?: (summary: string) => Promise<boolean>;
};

/** Formative practice uses the existing workbook save path; never posts grades or hours. */
export default function BeautyPracticeActivity({
  lab,
  visible = true,
  readOnly = false,
  onRecord,
}: BeautyPracticeProps & { lab: BeautyPractice }) {
  const [modelReady, setModelReady] = useState(false);
  useEffect(() => setModelReady(true), []);
  const [target, setTarget] = useState<string | null>(null);
  const [choice, setChoice] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [retries, setRetries] = useState(0);
  const [response, setResponse] = useState("");
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [message, setMessage] = useState("");
  const targets = BEAUTY_PRACTICE_TARGETS[lab.variant];
  const correct =
    checked && target === lab.targetId && choice === lab.correctIndex;
  const selectTarget = (id: string) => {
    if (saveLock.current) return;
    setTarget(id);
    setChecked(false);
    setMessage("");
  };
  const check = () => {
    if (saveLock.current || target === null || choice === null) return;
    setChecked(true);
    setMessage("");
    if (target !== lab.targetId || choice !== lab.correctIndex)
      setRetries((value) => value + 1);
  };
  const save = async () => {
    if (
      !correct ||
      response.trim().length < 20 ||
      readOnly ||
      !onRecord ||
      saveLock.current
    )
      return;
    saveLock.current = true;
    setSaving(true);
    setMessage("");
    const summary = [
      `[Virtual practice ${lab.id}] ${lab.title}`,
      `Selected area: ${targets.find((point) => point.id === target)?.label ?? target}.`,
      `Decision: ${lab.choices[choice!]}. Earlier incorrect checks: ${retries}.`,
      `Assignment: ${lab.assignment}`,
      `My response: ${response.trim()}`,
      "Formative rehearsal only; no workplace hours, practical sign-off or credential awarded.",
    ].join("\n");
    try {
      const saved = await onRecord(summary);
      setMessage(
        saved
          ? "Practice summary saved in your workbook."
          : "The practice summary was not saved. Your response remains here; try again.",
      );
    } catch {
      setMessage(
        "The practice summary was not saved. Your response remains here; try again.",
      );
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  };
  // Keep the exercise state when another workbook slide is visible; release WebGL.
  if (!visible) return null;
  return (
    <section
      aria-label={lab.title}
      className="my-6 rounded-2xl border border-slate-300 bg-white p-5"
    >
      <p className="text-xs font-extrabold uppercase tracking-wide text-violet-900">
        3D guided practice · Workbook section {lab.sectionNumber}
      </p>
      <h3 className="mt-2 text-2xl font-bold">{lab.title}</h3>
      <p className="mt-2">
        Explore the model, select the relevant area, then explain the next
        decision. The same area controls work with a keyboard or without 3D.
      </p>
      <LearningPreview>
        <div
          role="group"
          aria-label={`${lab.title} preview`}
          className="space-y-3"
        >
          {modelReady && (
            <ErrorBoundary
              fallback={
                <p role="status" className="my-4 rounded-xl bg-stone-100 p-4">
                  The 3D view could not load. Use the labeled area controls to
                  continue this practice.
                </p>
              }
            >
              <Suspense
                fallback={
                  <p role="status">
                    Loading the 3D model… The area controls below are available.
                  </p>
                }
              >
                <WorkbookStation3D
                  variant={lab.variant}
                  selectedPointId={target}
                  onSelectPoint={selectTarget}
                  showControls={false}
                />
              </Suspense>
            </ErrorBoundary>
          )}
          <p
            role="status"
            aria-live="polite"
            className="rounded-lg border border-slate-300 bg-white p-3 font-semibold"
          >
            Selected area:{" "}
            {targets.find((point) => point.id === target)?.label ??
              "None yet. Select an area using the model or the instruction controls."}
          </p>
          {checked && (
            <p
              role="status"
              aria-live="polite"
              className={`mt-4 rounded-lg p-4 ${correct ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`}
            >
              {correct
                ? "Correct area and decision. "
                : target !== lab.targetId
                  ? "Recheck the selected area. "
                  : "Recheck the decision. "}
              {lab.explanation}
            </p>
          )}
        </div>
      </LearningPreview>
      <fieldset disabled={saving} className="mt-4">
        <legend className="font-bold">1. {lab.targetPrompt}</legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {targets.map((point) => (
            <button
              type="button"
              key={point.id}
              aria-pressed={target === point.id}
              onClick={() => selectTarget(point.id)}
              className={`min-h-11 rounded-lg border px-3 py-2 font-semibold ${target === point.id ? "border-violet-700 bg-violet-50" : "border-slate-400"}`}
            >
              {point.label}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset disabled={saving} className="mt-5 space-y-2">
        <legend className="font-bold">2. {lab.question}</legend>
        <WorkbookNarration
          text={`${lab.title}. ${lab.targetPrompt} ${lab.question} ${lab.choices.join(". ")}`}
        />
        {lab.choices.map((option, index) => (
          <label
            key={option}
            className="flex min-h-12 items-center gap-3 rounded-lg border p-3"
          >
            <input
              type="radio"
              name={lab.id}
              checked={choice === index}
              onChange={() => {
                if (saveLock.current) return;
                setChoice(index);
                setChecked(false);
                setMessage("");
              }}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <button
        type="button"
        disabled={saving || target === null || choice === null}
        onClick={check}
        className="mt-4 min-h-12 rounded-lg bg-slate-900 px-5 py-3 font-semibold text-white disabled:opacity-50"
      >
        Check area and decision
      </button>
      <div className="mt-5 rounded-xl border border-slate-300 bg-slate-50 p-4">
        <h4 className="font-bold">3. Workbook assignment</h4>
        <p className="mt-2">{lab.assignment}</p>
        <p className="mt-3 font-semibold">
          Review your response against these criteria:
        </p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {lab.rubric.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <label
          htmlFor={`${lab.id}-response`}
          className="mt-4 block font-semibold"
        >
          My practice explanation and plan (at least 20 characters)
        </label>
        <textarea
          id={`${lab.id}-response`}
          value={response}
          maxLength={4000}
          rows={5}
          readOnly={readOnly || saving}
          onChange={(event) => {
            if (saveLock.current) return;
            setResponse(event.target.value);
            setMessage("");
          }}
          className="mt-2 w-full rounded-lg border border-slate-400 bg-white p-3"
        />
        {readOnly ? (
          <p className="mt-3">
            Preview only. Workbook records cannot be changed here.
          </p>
        ) : onRecord ? (
          <button
            type="button"
            disabled={!correct || response.trim().length < 20 || saving}
            onClick={() => void save()}
            className="mt-3 min-h-12 rounded-lg bg-violet-800 px-5 py-3 font-semibold text-white disabled:opacity-50"
          >
            {saving
              ? "Saving practice summary…"
              : "Save practice summary to workbook"}
          </button>
        ) : (
          <p className="mt-3">
            Record your explanation in the workbook answer field and use its
            Save control. This activity does not save automatically.
          </p>
        )}
        {message && (
          <p role="status" aria-live="polite" className="mt-3 font-semibold">
            {message}
          </p>
        )}
      </div>
      <p className="mt-4 text-sm text-slate-700">
        This virtual rehearsal does not approve attendance, award practical
        hours, replace qualified supervision, or certify hands-on competency.
      </p>
    </section>
  );
}
