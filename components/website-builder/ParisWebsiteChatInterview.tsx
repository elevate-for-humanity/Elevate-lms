'use client';

import { readGenerationResponse } from '@/lib/website-builder/read-generation-response';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Mic, MicOff, Send, SkipForward, Sparkles, Volume2 } from 'lucide-react';
import { WebsiteDesignPicker } from '@/components/website-builder/WebsiteDesignPicker';
import { WebsiteLiveProfilePanel } from '@/components/website-builder/WebsiteLiveProfilePanel';
import { interviewWebsiteDesign } from '@/lib/website-builder/design-choices';
import { useNaturalVoice } from '@/components/voice/useNaturalVoice';
import {
  getWebsiteInterviewQuestions,
  missingRequiredWebsiteAnswers,
  type WebsiteInterviewAnswers,
  type WebsiteInterviewQuestion,
} from '@/lib/website-builder/interview';
import { draftWebsiteTagline, websiteAnswerLabel } from '@/lib/website-builder/chat-profile';

type ChatMessage = {
  id: string;
  role: 'paris' | 'customer';
  text: string;
  muted?: boolean;
};

const INTRO =
  "I'm PARIS. Tell me about your business, one answer at a time, and I'll build the first working site around what you share. Your site profile fills in beside us as we go — check it as it grows.";

/**
 * Questions-first chat presentation of the SAME guided interview the form
 * runs: one question set (lib/website-builder/interview), one answers record,
 * one generation call. Nothing here forks the interview logic — the chat is a
 * surface, and the live profile panel renders that same answers record.
 */
export function ParisWebsiteChatInterview({ onCreated }: { onCreated?: (website: any) => void }) {
  const [values, setValues] = useState<WebsiteInterviewAnswers>({});
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState('');
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [listening, setListening] = useState(false);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoVoice, setAutoVoice] = useState(false);
  const recognitionRef = useRef<any>(null);
  const taglineTouchedRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const naturalVoice = useNaturalVoice();

  const fields = useMemo(() => getWebsiteInterviewQuestions(values), [values]);
  const finished = step >= fields.length;
  const current: WebsiteInterviewQuestion | undefined = finished ? undefined : fields[step];
  const missingRequired = useMemo(() => missingRequiredWebsiteAnswers(values), [values]);
  const canBuild = missingRequired.length === 0;
  const answered = useMemo(() => fields.filter((field) => values[field.key]?.trim()).length, [fields, values]);
  const progress = fields.length > 0 ? Math.round(((Math.min(step, fields.length)) / fields.length) * 100) : 0;

  // PARIS re-drafts the tagline from the answers so far after every answer —
  // until the customer edits it, after which their words win, always.
  useEffect(() => {
    if (taglineTouchedRef.current) return;
    const drafted = draftWebsiteTagline(values);
    if (drafted && drafted !== (values.tagline || '')) {
      setValues((prev) => (taglineTouchedRef.current ? prev : { ...prev, tagline: draftWebsiteTagline(prev) }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.businessName, values.industry, values.goal]);

  const messages = useMemo<ChatMessage[]>(() => {
    const list: ChatMessage[] = [{ id: 'intro', role: 'paris', text: INTRO }];
    const visible = fields.slice(0, Math.min(step, fields.length));
    visible.forEach((field, index) => {
      if (index === 1 && values.businessName?.trim()) {
        list.push({ id: `ack-${field.key}`, role: 'paris', text: `“${values.businessName.trim()}” — that's on your profile. Let's keep going.` });
      }
      list.push({ id: `q-${field.key}`, role: 'paris', text: field.question });
      const answer = values[field.key];
      if (answer?.trim()) {
        list.push({ id: `a-${field.key}`, role: 'customer', text: websiteAnswerLabel(field.key, answer) || answer });
      } else if (skipped.has(field.key)) {
        list.push({ id: `a-${field.key}`, role: 'customer', text: 'Skip for now', muted: true });
      }
    });
    if (current) {
      list.push({ id: `q-${current.key}`, role: 'paris', text: current.question });
    } else if (finished) {
      list.push({
        id: 'closing',
        role: 'paris',
        text: canBuild
          ? "That's everything I need. Your profile is complete — say the word and I'll build the first draft of your site from it."
          : `Almost there — I still need a few details before I can build: ${missingRequired.map((key) => fields.find((field) => field.key === key)?.label || key).join(', ')}. Let's go back and fill those in.`,
      });
    }
    return list;
  }, [fields, step, values, skipped, current, finished, canBuild, missingRequired]);

  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }, [messages.length, step]);

  const speakQuestion = async () => {
    if (!current) return;
    setError(null);
    const spoken = step === 0 ? `I'm PARIS. ${current.question}` : current.question;
    const ok = await naturalVoice.play(spoken, {
      voice: interviewWebsiteDesign(values).speaker,
      style: 'assistant',
      rate: 1.05,
      allowBrowserFallback: false,
    });
    if (!ok && naturalVoice.error) setError(naturalVoice.error);
  };

  useEffect(() => {
    if (!autoVoice || !current) return;
    void speakQuestion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, autoVoice]);

  const listen = () => {
    if (typeof window === 'undefined') return;
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setError('Voice input is not supported in this browser. Type your answer instead.');
      return;
    }
    setError(null);
    if (listening) {
      recognitionRef.current?.stop?.();
      setListening(false);
      return;
    }
    naturalVoice.stop();
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognitionRef.current = recognition;
    recognition.start();
  };

  useEffect(() => () => recognitionRef.current?.stop?.(), []);

  const advance = () => {
    setDraft('');
    setStep((value) => value + 1);
  };

  const answerWith = (value: string) => {
    if (!current) return;
    const key = current.key;
    setValues((prev) => ({ ...prev, [key]: value }));
    setSkipped((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    advance();
  };

  /** The brand step's answer is the design picker itself (design keys in the
   *  same record) — Continue there advances without inventing a text answer. */
  const advanceOnly = () => {
    setDraft('');
    setStep((value) => value + 1);
  };

  const skip = () => {
    if (!current || current.required) return;
    const key = current.key;
    setSkipped((prev) => new Set(prev).add(key));
    advance();
  };

  const sendDraft = () => {
    if (!current) return;
    const text = draft.trim();
    if (!text) {
      if (!current.required) skip();
      return;
    }
    answerWith(text);
  };

  const jumpToMissing = () => {
    const firstMissing = missingRequired[0];
    const index = fields.findIndex((field) => field.key === firstMissing);
    if (index >= 0) setStep(index);
  };

  const build = async () => {
    if (!canBuild || building) return;
    setBuilding(true);
    setError(null);
    naturalVoice.stop();
    try {
      const response = await fetch('/api/apps/website-builder/ai-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
        body: JSON.stringify({ answers: values }),
      });
      const data = await readGenerationResponse(response);
      if (!response.ok) throw new Error(data.error || 'PARIS could not build the website');
      onCreated?.(data.website);
      window.location.href = data.editUrl || `/apps/website-builder/edit/${data.website.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PARIS could not build the website');
    } finally {
      setBuilding(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-white shadow-[0_24px_70px_rgba(15,23,42,0.08)]">
      <div className="grid gap-0 lg:grid-cols-[1fr_370px]">
        <div className="flex min-h-[640px] flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-red-600 text-white">
                <Sparkles className="h-5 w-5" />
              </span>
              <div>
                <p className="text-sm font-black text-slate-950">Chat with PARIS</p>
                <p className="text-xs text-slate-500">
                  {finished ? 'Interview complete' : `Question ${Math.min(step + 1, fields.length)} of ${fields.length}`} · {answered} details captured
                </p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => { setAutoVoice((value) => !value); naturalVoice.stop(); }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                {autoVoice ? 'Voice prompts on' : 'Voice prompts off'}
              </button>
              <button
                type="button"
                onClick={() => void speakQuestion()}
                disabled={!current || naturalVoice.isLoading}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {naturalVoice.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Volume2 className="h-4 w-4" />} Hear it
              </button>
            </div>
          </div>

          <div className="h-1.5 bg-slate-100">
            <div className="h-full bg-slate-950 transition-all duration-300" style={{ width: `${finished ? 100 : progress}%` }} />
          </div>

          <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto bg-slate-50/60 px-5 py-6 sm:px-6">
            {messages.map((message) => (
              <div key={message.id} className={`flex ${message.role === 'customer' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-3xl px-4 py-3 text-[15px] leading-6 shadow-sm ${
                    message.role === 'customer'
                      ? message.muted
                        ? 'rounded-br-lg bg-slate-200 font-semibold text-slate-500'
                        : 'rounded-br-lg bg-slate-950 font-semibold text-white'
                      : 'rounded-bl-lg border border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  {message.text}
                </div>
              </div>
            ))}

            {current?.options ? (
              <div className="flex flex-wrap gap-2 pl-1 pt-1">
                {current.options.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => answerWith(option.value)}
                    title={option.description}
                    className={`rounded-full border-2 px-4 py-2 text-sm font-bold transition ${values[current.key] === option.value ? 'border-brand-red-600 bg-brand-red-50 text-brand-red-700' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-red-600 hover:text-brand-red-700'}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}

            {current?.key === 'brand' ? (
              <div className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
                <WebsiteDesignPicker
                  value={interviewWebsiteDesign(values)}
                  disabled={building}
                  onChange={(choice) => setValues((prev) => ({ ...prev, templateId: choice.template, heroLayout: choice.layout, productDensity: choice.density, speaker: choice.speaker, narration: String(choice.narration), imageStyle: choice.imageStyle }))}
                />
                <button
                  type="button"
                  onClick={advanceOnly}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-black text-white hover:bg-slate-800"
                >
                  Continue with this design
                </button>
              </div>
            ) : null}

            {finished && !canBuild ? (
              <div className="pl-1">
                <button
                  type="button"
                  onClick={jumpToMissing}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-red-600 px-5 py-3 text-sm font-black text-white hover:bg-brand-red-700"
                >
                  <ArrowLeft className="h-4 w-4" /> Answer the missing details
                </button>
              </div>
            ) : null}
          </div>

          {error ? <div className="mx-6 mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-900">{error}</div> : null}

          <div className="border-t border-slate-100 px-5 py-4 sm:px-6">
            {finished ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setStep(Math.max(0, fields.length - 1))}
                  className="inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-4 w-4" /> Review an answer
                </button>
                <button
                  type="button"
                  onClick={build}
                  disabled={!canBuild || building}
                  className="inline-flex items-center gap-2 rounded-xl bg-brand-red-600 px-6 py-3 text-sm font-black text-white shadow-sm hover:bg-brand-red-700 disabled:opacity-50"
                >
                  {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {building ? 'Building the first draft…' : 'Build the Website'}
                </button>
              </div>
            ) : (
              <div className="flex items-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep((value) => Math.max(0, value - 1))}
                  disabled={step === 0}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-30"
                  aria-label="Back to the previous question"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      sendDraft();
                    }
                  }}
                  placeholder={current ? current.placeholder : ''}
                  rows={2}
                  autoFocus
                  className="max-h-32 flex-1 resize-none rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3 text-[15px] font-medium leading-6 text-slate-950 outline-none placeholder:text-slate-500 focus:border-slate-950 focus:bg-white focus:ring-2 focus:ring-slate-950/10"
                />
                <button
                  type="button"
                  onClick={listen}
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition ${listening ? 'bg-brand-red-600 text-white shadow-lg' : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'}`}
                  aria-label={listening ? 'Stop voice input' : 'Answer by voice'}
                >
                  {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </button>
                {!current?.required ? (
                  <button
                    type="button"
                    onClick={skip}
                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-slate-500 hover:bg-slate-50"
                  >
                    <SkipForward className="h-4 w-4" /> Skip
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={sendDraft}
                  disabled={!draft.trim() && Boolean(current?.required)}
                  className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-slate-950 px-4 text-sm font-black text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  <Send className="h-4 w-4" /> Send
                </button>
              </div>
            )}
            {listening ? <p className="mt-2 text-xs font-bold text-brand-red-700">Listening…</p> : null}
            {current?.required && !finished ? <p className="mt-2 text-xs font-semibold text-slate-400">This one is needed before PARIS can build.</p> : null}
          </div>
        </div>

        <div className="border-t border-slate-200 p-4 lg:border-l lg:border-t-0 lg:p-5">
          <div className="lg:sticky lg:top-5">
            <WebsiteLiveProfilePanel
              answers={values}
              answeredCount={answered}
              questionCount={fields.length}
              onTaglineChange={(tagline) => {
                taglineTouchedRef.current = true;
                setValues((prev) => ({ ...prev, tagline }));
              }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
