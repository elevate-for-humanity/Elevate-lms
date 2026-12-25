'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Volume2, VolumeX } from 'lucide-react';
import {
  createBrowserSpeechRecognition,
  emailDictationError,
  speechSessionText,
  type BrowserSpeechRecognition,
} from '@/lib/browser/speech-recognition';
import { useNaturalVoice } from '@/components/voice/useNaturalVoice';
import {
  getStudioVoiceMode,
  setStudioVoiceMode,
} from '@/lib/devstudio/studio-voice-preferences';
import {
  createVoiceNarrationState,
  narrationForProgress,
  type VoiceNarrationState,
  type VoiceProgressSnapshot,
} from '@/lib/invicta/voice-narration';

/**
 * Invicta voice controls (Dec 25, 2026) — code by talking.
 *
 * Built entirely on the platform's existing voice machinery, nothing
 * parallel: speech capture is the shared browser speech-recognition
 * lib (lib/browser/speech-recognition.ts, the same one email
 * dictation and the PARIS interview use), and every spoken response
 * goes through the shared natural voice hook → POST /api/voice/natural
 * (the PARIS voice path). Voice is a steering wheel, not a meter:
 * a spoken job is submitted through the exact same composer submit as
 * a typed one — same endpoint, same credit rules, same named refusals,
 * and a refusal is spoken in the same words the screen shows.
 *
 * Flow: tap the microphone and talk → the words land in the job box
 * live → when you stop, Invicta reads back what it heard (spoken and
 * on screen) → say "yes" (or tap Start) and the job submits; say "no"
 * and nothing starts. While a job runs, the voice narrates milestones
 * from the live view's own progress stream, and "Ask about my site"
 * answers from the customer's real records (GET
 * /api/apps/invicta/voice/status), never from a guess.
 */

export type InvictaVoiceApi = {
  /** Speak a line now (submit confirmations and named refusals). */
  speak: (text: string) => void;
  /** Feed a live-view progress snapshot; milestones are narrated. */
  narrateProgress: (snapshot: VoiceProgressSnapshot) => void;
};

type ListenMode = 'job' | 'confirm' | 'question';

const YES_PATTERN = /^(yes|yeah|yep|yup|start|go|confirm|do it|run it)\b/i;
const NO_PATTERN = /^(no|nope|cancel|stop|never mind|nevermind)\b/i;

export function InvictaVoiceControls({
  goal,
  onGoalChange,
  onConfirmSubmit,
  disabled = false,
  onReady,
}: {
  goal: string;
  onGoalChange: (text: string) => void;
  onConfirmSubmit: () => void;
  disabled?: boolean;
  onReady?: (api: InvictaVoiceApi) => void;
}) {
  const naturalVoice = useNaturalVoice();
  const naturalVoiceRef = useRef(naturalVoice);
  naturalVoiceRef.current = naturalVoice;

  const [voiceOn, setVoiceOn] = useState(false);
  const voiceOnRef = useRef(false);
  const [supported, setSupported] = useState(true);
  const [listening, setListening] = useState<ListenMode | null>(null);
  const [readback, setReadback] = useState<string | null>(null);
  const [saidText, setSaidText] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const listenModeRef = useRef<ListenMode | null>(null);
  const sessionPrefixRef = useRef('');
  const sessionTextRef = useRef('');
  const narrationStateRef = useRef<VoiceNarrationState>(createVoiceNarrationState());
  const speechQueueRef = useRef<string[]>([]);
  const speakingRef = useRef(false);
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const onGoalChangeRef = useRef(onGoalChange);
  onGoalChangeRef.current = onGoalChange;
  const onConfirmSubmitRef = useRef(onConfirmSubmit);
  onConfirmSubmitRef.current = onConfirmSubmit;

  const applyVoiceOn = useCallback((on: boolean) => {
    voiceOnRef.current = on;
    setVoiceOn(on);
    setStudioVoiceMode(on ? 'voice' : 'text');
    if (!on) {
      speechQueueRef.current = [];
      speakingRef.current = false;
      naturalVoiceRef.current.stop();
    }
  }, []);

  useEffect(() => {
    setVoiceOn(getStudioVoiceMode() === 'voice');
    voiceOnRef.current = getStudioVoiceMode() === 'voice';
    if (!createBrowserSpeechRecognition()) setSupported(false);
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Already stopped.
      }
      naturalVoiceRef.current.stop();
    };
  }, []);

  const playNext = useCallback(function playNext() {
    const next = speechQueueRef.current.shift();
    if (!next) {
      speakingRef.current = false;
      return;
    }
    speakingRef.current = true;
    void naturalVoiceRef.current.play(next, {
      voice: 'coral',
      style: 'assistant',
      onEnded: () => playNext(),
      onError: () => playNext(),
      onPlaybackBlocked: () => playNext(),
    });
  }, []);

  const enqueueSpeech = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      setSaidText(clean);
      if (!voiceOnRef.current) return;
      speechQueueRef.current.push(clean);
      if (!speakingRef.current) playNext();
    },
    [playNext],
  );

  /** Priority line: clears the queue and speaks immediately. */
  const speakNow = useCallback(
    (text: string, after?: () => void) => {
      const clean = text.trim();
      if (!clean) return;
      setSaidText(clean);
      if (!voiceOnRef.current) {
        after?.();
        return;
      }
      speechQueueRef.current = [];
      speakingRef.current = true;
      let afterFired = false;
      const finish = () => {
        speakingRef.current = false;
        if (!afterFired) {
          afterFired = true;
          after?.();
        }
        playNext();
      };
      void naturalVoiceRef.current.play(clean, {
        voice: 'coral',
        style: 'assistant',
        onEnded: finish,
        onError: finish,
        onPlaybackBlocked: finish,
      });
    },
    [playNext],
  );

  const narrateProgress = useCallback(
    (snapshot: VoiceProgressSnapshot) => {
      if (!voiceOnRef.current) return;
      const { state, utterances } = narrationForProgress(narrationStateRef.current, snapshot);
      narrationStateRef.current = state;
      for (const utterance of utterances) enqueueSpeech(utterance);
    },
    [enqueueSpeech],
  );

  const apiRef = useRef<InvictaVoiceApi | null>(null);
  if (!apiRef.current) {
    apiRef.current = {
      speak: (text: string) => speakNow(text),
      narrateProgress: (snapshot: VoiceProgressSnapshot) => narrateProgress(snapshot),
    };
  }
  useEffect(() => {
    if (apiRef.current) onReady?.(apiRef.current);
  }, [onReady]);

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // Already stopped.
    }
    recognitionRef.current = null;
    listenModeRef.current = null;
    setListening(null);
  }, []);

  const fetchAndSpeakStatus = useCallback(async () => {
    setStatusBusy(true);
    try {
      const res = await fetch('/api/apps/invicta/voice/status', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || typeof data.text !== 'string') {
        throw new Error(data.error ?? 'status');
      }
      setStatusText(data.text);
      speakNow(data.text);
    } catch {
      setVoiceError('Your site status could not be loaded just now. Try again in a moment.');
    } finally {
      setStatusBusy(false);
    }
  }, [speakNow]);

  const startListening = useCallback(
    (mode: ListenMode) => {
      const recognition = createBrowserSpeechRecognition();
      if (!recognition) {
        setSupported(false);
        setVoiceError(emailDictationError('unsupported'));
        if (mode === 'question') void fetchAndSpeakStatus();
        return;
      }
      naturalVoiceRef.current.stop();
      speechQueueRef.current = [];
      speakingRef.current = false;
      setVoiceError(null);
      sessionPrefixRef.current = mode === 'job' ? goalRef.current : '';
      sessionTextRef.current = '';
      recognition.lang = 'en-US';
      recognition.continuous = false;
      recognition.interimResults = mode === 'job';

      recognition.onresult = (event) => {
        if (mode === 'job') {
          const text = speechSessionText(sessionPrefixRef.current, event.results);
          sessionTextRef.current = text;
          onGoalChangeRef.current(text);
          return;
        }
        const index = event.resultIndex ?? Math.max(0, event.results.length - 1);
        const result = event.results[index];
        const transcript = result?.[0]?.transcript?.trim() ?? '';
        if (!transcript || result?.isFinal === false) return;
        sessionTextRef.current = transcript;
        if (mode === 'confirm') {
          if (YES_PATTERN.test(transcript)) {
            setReadback(null);
            stopListening();
            onConfirmSubmitRef.current();
          } else if (NO_PATTERN.test(transcript)) {
            setReadback(null);
            stopListening();
            speakNow(
              "Okay — I didn't start it. Your words are still in the job box, so you can edit them or tap the microphone to say it again.",
            );
          }
        }
      };
      recognition.onerror = (event) => {
        setListening(null);
        listenModeRef.current = null;
        recognitionRef.current = null;
        setVoiceError(emailDictationError(event.error));
      };
      recognition.onend = () => {
        const finishedMode = listenModeRef.current;
        setListening(null);
        listenModeRef.current = null;
        recognitionRef.current = null;
        if (finishedMode === 'job') {
          const text = sessionTextRef.current.trim();
          if (text) {
            setReadback(text);
            speakNow(
              `Here's what I heard: ${text} If that's right, say yes, or tap Start the job.`,
              () => {
                if (voiceOnRef.current) startListening('confirm');
              },
            );
          }
        } else if (finishedMode === 'question') {
          void fetchAndSpeakStatus();
        }
      };
      recognitionRef.current = recognition;
      listenModeRef.current = mode;
      setListening(mode);
      try {
        recognition.start();
      } catch {
        setListening(null);
        listenModeRef.current = null;
        recognitionRef.current = null;
        setVoiceError(emailDictationError(undefined));
      }
    },
    [fetchAndSpeakStatus, speakNow, stopListening],
  );

  const toggleJobListening = useCallback(() => {
    if (listening) {
      stopListening();
      return;
    }
    if (!voiceOnRef.current) applyVoiceOn(true);
    setReadback(null);
    startListening('job');
  }, [listening, startListening, stopListening, applyVoiceOn]);

  const askAboutSite = useCallback(() => {
    if (listening) {
      stopListening();
      return;
    }
    if (!voiceOnRef.current) applyVoiceOn(true);
    if (supported) {
      speakNow('Go ahead — ask me about your site.', () => startListening('question'));
    } else {
      void fetchAndSpeakStatus();
    }
  }, [listening, stopListening, applyVoiceOn, supported, speakNow, startListening, fetchAndSpeakStatus]);

  const confirmReadback = useCallback(() => {
    setReadback(null);
    stopListening();
    onConfirmSubmitRef.current();
  }, [stopListening]);

  const listeningLabel =
    listening === 'job'
      ? 'Listening — speak your job now. Tap the microphone again when you finish.'
      : listening === 'confirm'
        ? 'Listening for yes or no…'
        : listening === 'question'
          ? 'Listening — ask me about your site.'
          : null;

  return (
    <div className="mt-3 rounded-lg border border-neutral-200 px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggleJobListening}
          disabled={disabled}
          className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50 ${
            listening === 'job'
              ? 'bg-red-700 text-white'
              : 'bg-neutral-900 text-white'
          }`}
          aria-pressed={listening === 'job'}
        >
          <Mic className="h-4 w-4" aria-hidden="true" />
          {listening === 'job' ? 'Stop — read it back' : 'Speak your job'}
        </button>
        <button
          type="button"
          onClick={askAboutSite}
          disabled={statusBusy}
          className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-900 disabled:opacity-50"
        >
          <Volume2 className="h-4 w-4" aria-hidden="true" />
          {statusBusy ? 'Checking your site…' : "Ask: what's going on with my site?"}
        </button>
        <button
          type="button"
          onClick={() => applyVoiceOn(!voiceOn)}
          className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-900"
          aria-pressed={voiceOn}
        >
          {voiceOn ? (
            <Volume2 className="h-4 w-4" aria-hidden="true" />
          ) : (
            <VolumeX className="h-4 w-4" aria-hidden="true" />
          )}
          Voice responses: {voiceOn ? 'on' : 'off'}
        </button>
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        Talk instead of typing: say the job, hear it read back, confirm, and Invicta runs it at the
        same credit cost as a typed job. While it works, the voice calls out milestones — and you
        can watch every step in the live view below.
      </p>
      {!supported && (
        <p className="mt-2 text-sm text-amber-800">
          This browser does not offer microphone dictation here. You can still hear your site
          status spoken, and type jobs as usual.
        </p>
      )}
      {listeningLabel && (
        <p role="status" className="mt-2 text-sm font-medium text-neutral-800">
          {listeningLabel}
        </p>
      )}
      {readback && listening !== 'job' && (
        <div className="mt-3 rounded-lg border border-neutral-300 px-3 py-2">
          <p className="text-sm text-neutral-800">
            <span className="font-semibold">I heard:</span> “{readback}”
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={confirmReadback}
              className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-semibold text-white"
            >
              Start this job
            </button>
            <button
              type="button"
              onClick={toggleJobListening}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-900"
            >
              Say it again
            </button>
            <button
              type="button"
              onClick={() => setReadback(null)}
              className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-semibold text-neutral-900"
            >
              Keep it as text
            </button>
          </div>
        </div>
      )}
      {statusText && (
        <div className="mt-3 rounded-lg bg-neutral-50 px-3 py-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
            Your site status
          </p>
          <p className="mt-1 text-sm leading-relaxed text-neutral-800">{statusText}</p>
        </div>
      )}
      {!statusText && saidText && (
        <p className="mt-2 text-sm text-neutral-700">
          <span className="font-semibold">Invicta says:</span> {saidText}
        </p>
      )}
      {voiceError && (
        <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {voiceError}
        </p>
      )}
    </div>
  );
}
