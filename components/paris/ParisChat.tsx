'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  ArrowRight,
  Bot,
  FileCheck,
  GraduationCap,
  Loader2,
  Mic,
  MicOff,
  Scissors,
  Send,
  Stethoscope,
  User,
  Wrench,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useNaturalVoice } from '@/components/voice/useNaturalVoice';
import ParisAvatar from './ParisAvatar';
import { type DocumentNavigationGuard, ParisDocuments } from './ParisDocuments';
import { useParisReplyRecovery, type RecoveryScope } from './useParisReplyRecovery';
import { usePathname, useRouter } from 'next/navigation';
import { storedOverlapCount } from '@/lib/paris/conversation-overlap';
import { resolvePortalNavigation } from '@/lib/paris/portal-navigation';
import type { PortalSupportIssue } from '@/lib/paris/portal-support';
import {
  createBrowserSpeechRecognition,
  type BrowserSpeechRecognition,
} from '@/lib/browser/speech-recognition';
import { linkifyParisRoutes, resolvePublicNavigation } from '@/lib/paris/public-navigation';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  historyUnavailable?: boolean;
  documentReply?: boolean;
}

const STORAGE_PREFIX = 'elevate:paris:conversation:';

function createConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `paris-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function plainTextForSpeech(content: string): string {
  return content
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_`#>~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface StreamedReply {
  text: string;
  mode: 'ai' | 'guided';
  liveAiAvailable: boolean;
  completed: boolean;
}

/**
 * Read a PARIS server-sent-events stream, calling onDelta for each text
 * chunk as it arrives so the answer appears word by word. Returns the full
 * assembled text plus the stream's final mode. A stream that dies after
 * some text arrived returns the partial text; one that yields nothing throws
 * so the caller can show the usual fallback message.
 */
async function readStreamedReply(
  body: ReadableStream<Uint8Array>,
  onDelta: (text: string) => void,
): Promise<StreamedReply> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let assembled = '';
  let mode: 'ai' | 'guided' = 'ai';
  let liveAiAvailable = true;
  let sawDone = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (value) buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = rawEvent
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n');
        if (data) {
          try {
            const event = JSON.parse(data) as {
              delta?: string;
              done?: boolean;
              mode?: string;
              liveAiAvailable?: boolean;
              reply?: string;
            };
            if (typeof event.delta === 'string' && event.delta) {
              assembled += event.delta;
              onDelta(event.delta);
            }
            if (event.done) {
              sawDone = true;
              if (event.mode === 'guided') mode = 'guided';
              if (event.liveAiAvailable === false) liveAiAvailable = false;
              if (typeof event.reply === 'string' && event.reply) assembled = event.reply;
            }
          } catch {
            // One malformed event must not kill the stream.
          }
        }
        boundary = buffer.indexOf('\n\n');
      }
      if (done) break;
    }
  } catch (error) {
    if (!assembled) throw error;
  } finally {
    reader.releaseLock();
  }
  if (!assembled) throw new Error('PARIS stream ended before completion');
  return { text: assembled, mode, liveAiAvailable, completed: sawDone };
}

interface ParisChatProps {
  onComplete?: (recommendations: string[]) => void;
  showHeader?: boolean;
  className?: string;
  surface?: 'public' | 'learner' | 'store' | 'portal';
  courseTitle?: string | null;
  nextLessonTitle?: string | null;
  courseProgress?: number | null;
  voiceEnabled?: boolean;
  portalRole?: string | null;
  subjectId?: string | null;
  workspaceConversationId?: string;
  onDocumentDirtyChange?: (dirty: boolean) => void;
  personName?: string | null;
  portalIssue?: PortalSupportIssue | null;
}

const PATHWAYS = [
  { id: 'healthcare', label: 'Healthcare', icon: Stethoscope },
  { id: 'trades', label: 'Skilled Trades', icon: Wrench },
  { id: 'beauty', label: 'Barber & Beauty', icon: Scissors },
  { id: 'testing', label: 'Testing & Credentials', icon: FileCheck },
] as const;

const PUBLIC_GREETING: Message = {
  role: 'assistant',
  content: `Hi — I'm PARIS, Elevate's public admissions and career-navigation assistant.

I can help you find the current program, funding, apprenticeship, testing, or application page. Program requirements and funding vary, so I will point you to the specific page that controls the details.

Choose a pathway below or type your question.`,
};

const STORE_GREETING: Message = {
  role: 'assistant',
  content: `Hi — I'm PARIS, your Elevate platform advisor.

I'll ask a few focused questions, recommend the smallest setup that fits, explain useful add-ons, and walk you through the relevant demos. What are you trying to accomplish first?`,
};

function portalGreeting(portalRole?: string | null, personName?: string | null): Message {
  const role = portalRole?.replaceAll('_', ' ') || 'authenticated portal';
  const displayName = personName?.trim() || '';
  const firstName = /^(dr\.|doctor)\s/i.test(displayName)
    ? displayName
    : displayName.split(/\s+/)[0];
  const ownerPrompt = /program holder|host shop/i.test(role)
    ? '\n\nI can also help you interview new applicants and organize the follow-up call. Which applicant or required compliance item should we work on first?'
    : '\n\nWhat would you like to complete first?';
  return {
    role: 'assistant',
    content: `Hi${firstName ? ` ${firstName}` : ''} — I'm PARIS, your authenticated portal assistant for the ${role} workspace.

I can help you understand red to-dos, interview applicants, draft student notes and outreach, organize onboarding, and explain where to upload documents or record progress. I can prefill drafts, but you must review and submit official hours, milestones, compliance records, agreements, and messages.${ownerPrompt}`,
  };
}

function learnerGreeting(courseTitle?: string | null, nextLessonTitle?: string | null): Message {
  return {
    role: 'assistant',
    content: `Hi — I'm PARIS, your Elevate learner guide${courseTitle ? ` for ${courseTitle}` : ''}.

I can guide you through onboarding, the red to-do items on your dashboard, billing setup, required documents, handbook rules, attendance and geofenced timekeeping, RTI coursework, and study help. Your next step is${nextLessonTitle ? `: ${nextLessonTitle}` : ' shown on your dashboard'}. I will support your learning, but I will not approve compliance records or complete graded work for you.`,
  };
}

export default function ParisChat(props: ParisChatProps) {
  const identity = [props.surface, props.portalRole, props.subjectId, props.workspaceConversationId];
  return <ScopedParisChat key={JSON.stringify(identity)} {...props} />;
}

function ScopedParisChat({
  onComplete,
  showHeader = true,
  className = '',
  surface = 'public',
  courseTitle,
  nextLessonTitle,
  courseProgress,
  voiceEnabled = false,
  portalRole,
  subjectId,
  personName,
  workspaceConversationId,
  onDocumentDirtyChange,
  portalIssue,
}: ParisChatProps) {
  const learnerSurface = surface === 'learner';
  const portalSurface = surface === 'portal';
  const storeSurface = surface === 'store';
  const voice = useNaturalVoice();
  const router = useRouter();
  const pathname = usePathname();
  const documentNavigation = useRef<DocumentNavigationGuard | null>(null);
  const [navigating, startNavigation] = useTransition();
  useEffect(() => {
    if (!navigating) documentNavigation.current?.clearCommand();
  }, [navigating]);
  const dashboardId = subjectId
    ? 'dashboard-v1-' + subjectId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 110)
    : 'dashboard-workspace-v1';
  const documentWorkspace = workspaceConversationId || dashboardId;
  const [requestedThread, setRequestedThread] = useState('');
  const threadSnapshots = useRef(new Map<string, Message[]>());
  const [knownThreads, setKnownThreads] = useState<string[]>([]);
  const [earlierDocuments, setEarlierDocuments] = useState(false);
  const [documentDirty, setDocumentDirty] = useState(false);
  const reportDocumentDirty = useCallback((dirty: boolean) => {
    setDocumentDirty(dirty);
    onDocumentDirtyChange?.(dirty);
  }, [onDocumentDirtyChange]);
  const [messages, setMessages] = useState<Message[]>([
    learnerSurface
      ? learnerGreeting(courseTitle, nextLessonTitle)
      : portalSurface
        ? portalGreeting(portalRole, personName)
        : storeSurface
          ? STORE_GREETING
          : PUBLIC_GREETING,
  ]);
  const [input, setInput] = useState('');
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const retryHistory = useRef<(() => void) | null>(null);
  const [isVerifyingHistory, setIsVerifyingHistory] = useState(learnerSurface || portalSurface);
  const [isLoading, setIsLoading] = useState(false);
  const [awaitingFirstToken, setAwaitingFirstToken] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(voiceEnabled);
  const [isListening, setIsListening] = useState(false);
  const [speechInputAvailable, setSpeechInputAvailable] = useState(false);
  const [speechInputError, setSpeechInputError] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const requestAbortRef = useRef<AbortController | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const [recoveryScope, setRecoveryScope] = useState<RecoveryScope | null>(null);
  const verifiedConversationId = recoveryScope?.conversationId ?? null;
  const verified = useRef(false);
  const verificationAttempt = useRef(0);
  const resetGreetingOnVerify = useRef(false);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const initialGreeting = useRef(messages[0]);
  const stopVoice = useRef(voice.stop);
  stopVoice.current = voice.stop;
  const clearPrivateWorkspace = useCallback(() => {
    verified.current = false;
    threadSnapshots.current.clear();
    resetGreetingOnVerify.current = true;
    verificationAttempt.current++;
    requestAbortRef.current?.abort();
    recognitionRef.current?.stop();
    stopVoice.current?.();
    setAccessRevoked(true);
    setRecoveryScope(null);
    setInput('');
    setMessages([{ role: 'assistant', content: 'Your session or workspace changed. Reopen PARIS in your current account.' }]);
  }, []);
  const restoreSavedTurns = useCallback((turns: Message[]) => {
    if (verified.current) setMessages((previous) => [previous[0], ...turns.map(turn => ({...turn, documentReply: turn.role === 'assistant'}))]);
  }, []);
  const { remember, acknowledge, recover, stopChecking, hasPending, status: recoveryStatus } =
    useParisReplyRecovery(recoveryScope, restoreSavedTurns, clearPrivateWorkspace);
  const initialGreetingSpokenRef = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!portalIssue) return;
    setMessages((previous) => {
      const marker = `I noticed a problem with ${portalIssue.workflow.replaceAll('_', ' ')}`;
      if (previous.some((message) => message.content.includes(marker))) return previous;
      return [
        ...previous,
        {
          role: 'assistant',
          content: `${marker}. I’m here to help. Tell me what you were trying to do, and I’ll guide you through the next step. The reporting status appears above this conversation.`,
        },
      ];
    });
  }, [portalIssue]);

  useEffect(() => {
    const recognition = createBrowserSpeechRecognition();
    setSpeechInputAvailable(Boolean(recognition));
    if (!recognition) return;
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) setInput((current) => `${current} ${transcript}`.trim().slice(0, 2000));
      setSpeechInputError(null);
      setIsListening(false);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    };
    recognition.onerror = (event) => {
      setIsListening(false);
      setSpeechInputError(
        event.error === 'not-allowed' || event.error === 'service-not-allowed'
          ? 'Microphone access is blocked. Allow microphone access for this site, then tap the microphone again.'
          : 'PARIS could not hear you. Tap the microphone and try again, or type your question.',
      );
    };
    recognition.onend = () => setIsListening(false);
    recognitionRef.current = recognition;

    return () => {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.stop();
      recognitionRef.current = null;
    };
  }, []);

  const toggleListening = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      inputRef.current?.focus();
      return;
    }
    if (isListening) {
      recognition.stop();
      setIsListening(false);
      return;
    }
    try {
      setSpeechInputError(null);
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setSpeechInputError(
        'PARIS could not start the microphone. Check this site’s microphone permission and try again.',
      );
    }
  }, [isListening]);

  // The server authorizes the actor and workspace independently of this ID.
  // New dashboard threads use a deterministic ID across tabs and devices.
  useEffect(() => {
    if (!learnerSurface && !portalSurface) return;
    const previousKey = `${STORAGE_PREFIX}id:${surface}:${portalRole ?? ''}`;
    const storageKey = `${previousKey}:${subjectId ?? ''}`;
    const durableKey = storageKey + ':verified';
    const selectedKey = storageKey + ':selected';
    let conversationId = workspaceConversationId || requestedThread || dashboardId;
    if (!workspaceConversationId && !requestedThread) {
      // A pre-existing tab can still open its historical thread. Once authorization
      // succeeds, a subject-scoped bookmark also makes that thread visible in fresh tabs.
      try {
        const previous = (subjectId ? sessionStorage.getItem(selectedKey) : null) ||
          sessionStorage.getItem(storageKey) ||
          (learnerSurface ? sessionStorage.getItem(previousKey) : null);
        const bookmark = !previous && subjectId ? localStorage.getItem(durableKey) : null;
        const legacy = previous || bookmark;
        if (legacy && /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(legacy)) conversationId = legacy;
      } catch {
        // The deterministic default also works with all browser storage disabled.
      }
    }
    const scope: RecoveryScope = {
      conversationId, surface: learnerSurface ? 'learner' : 'portal', page: window.location.pathname,
      ...(subjectId ? { subjectId } : {}),
    };
    setRecoveryScope(null);
    conversationIdRef.current = conversationId;
    const controller = new AbortController();
    const params = new URLSearchParams({ conversationId, surface, page: window.location.pathname });
    if (subjectId) params.set('subjectId', subjectId);
    let retryTimer: number | undefined;
    const retryDelays = [1000, 4000];
    const verify = async (retry = 0) => {
      window.clearTimeout(retryTimer);
      const attempt = ++verificationAttempt.current;
      const current = () => !controller.signal.aborted && attempt === verificationAttempt.current;
      try {
        const response = await fetch('/api/ai-chat?' + params.toString(), {
          credentials: 'same-origin', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6500)]),
        });
        if (!current()) return;
        if ([401, 403, 409].includes(response.status)) {
          setHistoryUnavailable(false);
          const signedHolderCanPreview = response.status === 401 && scope.surface === 'portal' &&
            /^\/program-holder(?:\/|$)/.test(scope.page);
          if (verified.current || !signedHolderCanPreview) clearPrivateWorkspace();
          return;
        }
        if (!response.ok) throw new Error('Transcript temporarily unavailable');
        const stored = (await response.json())?.messages;
        if (!current()) return;
        if (!Array.isArray(stored)) throw new Error('Invalid transcript');
        setHistoryUnavailable(false);
        if (!workspaceConversationId && subjectId) {
          if (requestedThread) {
            try { sessionStorage.setItem(selectedKey, conversationId); } catch { /* In-memory selection still works. */ }
          }
          try {
            const first = localStorage.getItem(durableKey);
            if (!first) localStorage.setItem(durableKey, conversationId);
            // One key per verified thread prevents two tabs overwriting each other's bookmark.
            const prefix = durableKey + ':';
            if (conversationId !== dashboardId) localStorage.setItem(prefix + conversationId, '1');
            const threads = new Set([dashboardId, conversationId]);
            if (first && /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(first)) threads.add(first);
            for (let index = 0; index < localStorage.length; index++) {
              const item = localStorage.key(index);
              if (!item?.startsWith(prefix)) continue;
              const id = item.slice(prefix.length);
              if (/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/.test(id)) threads.add(id);
            }
            setKnownThreads([...threads]);
          } catch { /* Private browsing keeps the server-scoped default. */ }
        }
        if (resetGreetingOnVerify.current) {
          setMessages([initialGreeting.current]);
          resetGreetingOnVerify.current = false;
        }
        verified.current = true;
        setAccessRevoked(false);
        setRecoveryScope(scope);
        const restored = stored.filter(
          (item): item is Message => item && (item.role === 'user' || item.role === 'assistant') &&
            typeof item.content === 'string',
        ).map((turn: Message) => ({...turn, documentReply: turn.role === 'assistant'}));
        const snapshot = threadSnapshots.current.get(conversationId);
        if (snapshot) {
          // The server re-authorized this thread. Preserve turns the user had
          // already seen outside its newest history window, including local metadata.
          threadSnapshots.current.delete(conversationId);
          const overlap = storedOverlapCount(snapshot, restored);
          setMessages([initialGreeting.current, ...snapshot, ...restored.slice(overlap)]);
        } else if (restored.length) {
          setMessages((previous) => previous.some((item) => item.role === 'user')
            ? previous : [previous[0], ...restored, ...previous.slice(1)]);
        }
      } catch {
        if (!current()) return;
        setHistoryUnavailable(true);
        if (retry < retryDelays.length) {
          retryTimer = window.setTimeout(() => { void verify(retry + 1); }, retryDelays[retry]);
        }
      } finally {
        if (!controller.signal.aborted) setIsVerifyingHistory(false);
      }
    };
    const retryNow = () => { void verify(); };
    retryHistory.current = retryNow;
    retryNow();
    window.addEventListener('online', retryNow);
    return () => {
      retryHistory.current = null;
      window.clearTimeout(retryTimer);
      controller.abort();
      window.removeEventListener('online', retryNow);
    };
  }, [clearPrivateWorkspace, learnerSurface, portalSurface, portalRole, subjectId, surface, workspaceConversationId, dashboardId, requestedThread]);

  useEffect(() => {
    if (surface !== 'public' && surface !== 'store') return;
    try {
      const saved = window.sessionStorage.getItem(`${STORAGE_PREFIX}${surface}`);
      if (!saved) return;
      const parsed = JSON.parse(saved);
      if (
        Array.isArray(parsed) &&
        parsed.every((item) => item?.role && typeof item?.content === 'string')
      ) {
        setMessages(parsed.slice(-20));
      }
    } catch {
      // Storage availability must never block the assistant.
    }
  }, [surface]);

  useEffect(() => {
    if (surface !== 'public' && surface !== 'store') return;
    try {
      window.sessionStorage.setItem(
        `${STORAGE_PREFIX}${surface}`,
        JSON.stringify(messages.slice(-20)),
      );
    } catch {
      // Keep the conversation in component memory when storage is unavailable.
    }
  }, [messages, surface]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Detach the browser on close. Signed-in generation can finish under its
  // independent server deadline and the next mount can retrieve its receipt.
  useEffect(() => {
    return () => {
      requestAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!voiceEnabled || !autoSpeak || initialGreetingSpokenRef.current) return;
    const greeting = messages[0]?.content?.trim();
    if (!greeting) return;

    initialGreetingSpokenRef.current = true;
    void voice.play(plainTextForSpeech(greeting), {
      voice: 'coral',
      style: storeSurface ? 'commercial' : 'assistant',
      rate: 1,
      allowBrowserFallback: false,
    });
  }, [autoSpeak, messages, storeSurface, voice, voiceEnabled]);

  const sendingBlocked = isLoading || isVerifyingHistory || accessRevoked || Boolean(recoveryStatus) ||
    (historyUnavailable && !verifiedConversationId);
  const sendToApi = useCallback(
    async (content: string) => {
      const trimmed = content.trim();
      if (!trimmed || sendingBlocked || requestAbortRef.current || hasPending()) return;

      const destination = portalSurface
        ? resolvePortalNavigation(trimmed, pathname)
        : surface === 'public' ? resolvePublicNavigation(trimmed) : null;
      // Next may unmount the editor before it publishes its history update.
      if (destination && documentNavigation.current?.confirmCommand(destination.href) === false) {
        return;
      }

      const userMessage: Message = { role: 'user', content: trimmed };
      const requestMessages = [...messages, userMessage].slice(-20).map(({ role, content }) => ({ role, content }));
      setMessages((previous) => [...previous, userMessage]);
      setInput('');
      setIsLoading(true);
      setAwaitingFirstToken(true);
      const controller = new AbortController();
      requestAbortRef.current = controller;
      const exchangeId = createConversationId();
      let recoverable = false;

      try {
        if (destination) {
          const reply = `Opening ${destination.label}.`;
          setMessages((previous) => [...previous, { role: 'assistant', content: reply }]);
          if (autoSpeak)
            void voice.play(plainTextForSpeech(reply), {
              voice: 'coral',
              style: 'assistant',
              rate: 1,
              allowBrowserFallback: false,
            });
          startNavigation(() => router.push(destination.href));
          return;
        }
        recoverable = Boolean(verifiedConversationId && verifiedConversationId === conversationIdRef.current);
        if (recoverable) remember(exchangeId);
        const response = await fetch('/api/ai-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
          body: JSON.stringify({
            messages: requestMessages,
            context: {
              surface,
              conversationId: conversationIdRef.current,
              subjectId,
              exchangeId,
              courseTitle: courseTitle || null,
              nextLessonTitle: nextLessonTitle || null,
              courseProgress: typeof courseProgress === 'number' ? courseProgress : null,
              portalRole: portalRole || null,
              page: window.location.pathname,
              portalIssue: portalIssue
                ? {
                    workflow: portalIssue.workflow,
                    status: portalIssue.status || null,
                  }
                : null,
            },
          }),
        });

        // Streamed replies arrive as server-sent events: show each chunk as
        // it comes in so the first words appear in seconds. Anything else
        // (guided JSON, 503) falls through to the existing handling below.
        const contentType = response.headers.get('content-type') || '';
        if (response.ok && contentType.includes('text/event-stream') && response.body) {
          let messageStarted = false;
          const appendDelta = (delta: string) => {
            if (messageStarted) {
              setMessages((previous) => {
                const next = [...previous];
                const last = next[next.length - 1];
                if (last && last.role === 'assistant') {
                  next[next.length - 1] = { ...last, content: last.content + delta };
                }
                return next;
              });
            } else {
              messageStarted = true;
              setAwaitingFirstToken(false);
              setMessages((previous) => [...previous, { role: 'assistant', content: delta }]);
            }
          };
          const streamed = await readStreamedReply(response.body, appendDelta);
          if (recoverable) acknowledge(exchangeId);
          const reply =
            streamed.mode === 'guided' || streamed.liveAiAvailable === false
              ? `Live AI is temporarily unavailable. This is basic program guidance, not a live AI answer.\n\n${streamed.text}`
              : streamed.text;
          const documentReply = streamed.completed && streamed.mode === 'ai' && streamed.liveAiAvailable;
          setMessages((previous) => {
            const next = [...previous];
            const last = next[next.length - 1];
            if (last && last.role === 'assistant') {
              next[next.length - 1] = { ...last, content: reply, documentReply };
            } else {
              next.push({ role: 'assistant', content: reply, documentReply });
            }
            return next;
          });
          if (autoSpeak) {
            void voice.play(plainTextForSpeech(reply), {
              voice: 'coral',
              style: storeSurface ? 'commercial' : 'assistant',
              rate: 1,
              allowBrowserFallback: false,
            });
          }
          onComplete?.([]);
          return;
        }

        const data = await response.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (recoverable && (response.status === 401 || response.status === 403 ||
            (response.status === 409 && data.code === 'workspace_changed'))) {
          acknowledge(exchangeId);
          clearPrivateWorkspace();
          return;
        }
        if (!response.ok && [403, 409, 503].includes(response.status) && typeof data.error === 'string') {
          if (recoverable) acknowledge(exchangeId);
          setMessages((previous) => [...previous, { role: 'assistant', content: data.error }]);
          return;
        }
        if (!response.ok || typeof data.reply !== 'string') {
          throw new Error('PARIS unavailable');
        }

        if (recoverable) acknowledge(exchangeId);

        // Guided navigation is useful during an outage, but it is not an AI reply.
        // Do not present canned guidance as successful live PARIS inference.
        const reply = data.mode === 'guided' || data.liveAiAvailable === false
          ? `Live AI is temporarily unavailable. This is basic program guidance, not a live AI answer.\n\n${data.reply}`
          : data.reply;
        setMessages((previous) => [...previous, {
          role: 'assistant', content: reply, historyUnavailable: data.historyStatus === 'unavailable',
          documentReply: data.mode !== 'guided' && data.liveAiAvailable !== false && data.provider !== 'demo',
        }]);
        if (autoSpeak) {
          void voice.play(plainTextForSpeech(reply), {
            voice: 'coral',
            style: storeSurface ? 'commercial' : 'assistant',
            rate: 1,
            allowBrowserFallback: false,
          });
        }
        onComplete?.([]);
      } catch {
        if (controller.signal.aborted) return;
        if (recoverable) {
          void recover(exchangeId);
          return;
        }
        setMessages((previous) => [
          ...previous,
          {
            role: 'assistant',
            content: portalSurface
              ? 'I cannot reach live portal guidance right now. Use the red to-do list and student records on this dashboard, or contact an administrator. I will not submit official records without your review.'
              : learnerSurface
                ? 'I cannot retrieve your course guidance right now. Please continue from your learner dashboard or contact your instructor. I will not guess about your progress or graded work.'
                : storeSurface
                  ? 'I cannot reach the live advisor right now. You can still compare current plans at /store/plans or explore the interactive demos at /store/demos.'
                  : 'I cannot retrieve a verified answer right now. Please use the Program Directory at https://www.elevateforhumanity.org/programs or contact Admissions at https://www.elevateforhumanity.org/contact.',
          },
        ]);
      } finally {
        if (requestAbortRef.current === controller) requestAbortRef.current = null;
        setIsLoading(false);
        setAwaitingFirstToken(false);
        inputRef.current?.focus();
      }
    },
    [
      autoSpeak,
      acknowledge,
      hasPending,
      sendingBlocked,
      clearPrivateWorkspace,
      remember,
      recover,
      verifiedConversationId,
      courseProgress,
      courseTitle,
      learnerSurface,
      messages,
      nextLessonTitle,
      onComplete,
      pathname,
      portalIssue,
      portalSurface,
      portalRole,
      subjectId,
      router,
      startNavigation,
      storeSurface,
      surface,
      voice,
    ],
  );

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    void sendToApi(input);
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendToApi(input);
    }
  }

  return (
    <div className={`flex h-full min-w-0 max-w-full flex-col overflow-hidden ${className}`}>
      {showHeader && (
        <div className="shrink-0 bg-slate-950 px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/20">
              <ParisAvatar size={40} className="h-10 w-10" fallbackIconClassName="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold">
                {learnerSurface
                  ? 'PARIS Learning Assistant'
                  : storeSurface
                    ? 'PARIS Platform Advisor'
                    : 'PARIS'}
              </h2>
              <p className="text-sm text-slate-200">
                {learnerSurface
                  ? courseTitle || 'Course guidance and study support'
                  : storeSurface
                    ? 'Interview, recommendation, demos and answers'
                    : 'Admissions & career navigation'}
              </p>
            </div>
          </div>
        </div>
      )}

      <div
        className="flex-1 space-y-4 overflow-y-auto bg-slate-50 px-4 py-4 sm:px-6"
        aria-live="polite"
      >
        {messages.map((message, index) => (
          <div
            key={`${message.role}-${index}`}
            className={`flex gap-3 ${message.role === 'user' ? 'flex-row-reverse' : ''}`}
          >
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                message.role === 'user' ? 'bg-brand-blue-700 text-white' : 'bg-slate-950 text-white'
              }`}
            >
              {message.role === 'user' ? (
                <User className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ParisAvatar size={32} className="h-8 w-8" fallbackIconClassName="h-4 w-4" />
              )}
            </div>
            <div
              className={`max-w-[82%] rounded-2xl px-4 py-3 !text-[15px] !leading-6 ${
                message.role === 'user'
                  ? 'rounded-tr-sm bg-brand-blue-700 text-white'
                  : 'rounded-tl-sm border border-slate-200 bg-white text-slate-900 shadow-sm'
              }`}
            >
              {message.role === 'assistant' ? (
                <ReactMarkdown
                  components={{
                    p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
                    a: ({ children, href }) => (
                      <a
                        href={href}
                        className="font-semibold text-brand-blue-700 underline underline-offset-2"
                      >
                        {children}
                      </a>
                    ),
                    strong: ({ children }) => <strong className="font-bold">{children}</strong>,
                    ul: ({ children }) => (
                      <ul className="mb-3 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="mb-3 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>
                    ),
                    li: ({ children }) => <li>{children}</li>,
                  }}
                >
                  {linkifyParisRoutes(message.content)}
                </ReactMarkdown>
              ) : (
                <p className="whitespace-pre-wrap">{message.content}</p>
              )}
              {message.historyUnavailable && (
                <p className="mt-2 text-sm text-slate-600">PARIS could not confirm this exchange was saved. Copy anything you want to keep before closing the chat.</p>
              )}
            </div>
          </div>
        ))}

        {historyUnavailable && (
          <div role="status" className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
            Conversation history is temporarily unavailable.{' '}
            <button type="button" className="font-semibold underline" onClick={() => retryHistory.current?.()}>
              Retry loading conversation
            </button>
          </div>
        )}
        {recoveryStatus && (
          <div role="status" className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
            {recoveryStatus === 'checking' ? 'Checking for your saved reply…' : (
              <>
                Your reply has not been recovered.{' '}
                <button type="button" className="font-semibold underline" onClick={() => void recover()}>
                  Check for a saved reply
                </button>
              </>
            )}{' '}
            <button type="button" className="font-semibold underline" onClick={stopChecking}>
              Stop checking and ask another question
            </button>
          </div>
        )}
        {awaitingFirstToken && (
          <div className="flex gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-950 text-white">
              <ParisAvatar size={32} className="h-8 w-8" fallbackIconClassName="h-4 w-4" />
            </div>
            <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center gap-2 text-slate-700">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span className="text-sm">Working on your request…</span>
              </div>
            </div>
          </div>
        )}

        {!sendingBlocked && messages.length === 1 && learnerSurface && (
          <div className="grid gap-2">
            {[
              nextLessonTitle
                ? `What should I know before I start ${nextLessonTitle}?`
                : 'What should I do next in my course?',
              'Help me make a study plan from my current progress.',
              'Explain a course concept without giving me graded answers.',
            ].map((prompt) => (
              <button
                type="button"
                key={prompt}
                onClick={() => void sendToApi(prompt)}
                className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-left font-semibold text-slate-950 shadow-sm transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue-700"
              >
                <GraduationCap className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{prompt}</span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {!isLoading && messages.length === 1 && storeSurface && (
          <div className="grid gap-2">
            {[
              'Interview me and recommend the best Elevate setup.',
              'I need a website and more customers. What should I start with?',
              'Walk me through the platform and explain useful add-ons.',
            ].map((prompt) => (
              <button
                type="button"
                key={prompt}
                onClick={() => void sendToApi(prompt)}
                className="flex min-h-12 items-center gap-3 rounded-xl border border-cyan-200 bg-white px-4 py-3 text-left font-semibold text-slate-950 shadow-sm transition hover:bg-cyan-50"
              >
                <Bot className="h-5 w-5 shrink-0 text-cyan-700" aria-hidden="true" />
                <span>{prompt}</span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {!sendingBlocked && messages.length === 1 && portalSurface && (
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              pathname.startsWith('/host-shop')
                ? 'Show my shop status'
                : 'Show my dashboard summary',
              pathname.startsWith('/host-shop')
                ? 'How many pending hours need review?'
                : 'How many pending applicants do I have?',
              'Open email',
              'Draft an applicant follow-up message for me to review.',
            ].map((prompt) => (
              <button
                type="button"
                key={prompt}
                onClick={() => void sendToApi(prompt)}
                className="min-h-12 rounded-xl border border-slate-300 bg-white px-4 py-3 text-left font-semibold text-slate-950 hover:bg-slate-100"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        {!isLoading && messages.length === 1 && surface === 'public' && (
          <div className="grid gap-2 sm:grid-cols-2">
            {PATHWAYS.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                onClick={() =>
                  void sendToApi(
                    `I'm interested in ${label}. Show me the current options and the page I should review.`,
                  )
                }
                className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 font-semibold text-slate-950 shadow-sm transition hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue-700"
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{label}</span>
                <ArrowRight className="ml-auto h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        {(learnerSurface || portalSurface) && (verifiedConversationId || historyUnavailable) && (
          <>
          {verifiedConversationId && knownThreads.length > 1 && <label className="block text-sm font-semibold">
            Dashboard conversation
            <select className="block w-full rounded-lg border p-2" value={verifiedConversationId}
              disabled={documentDirty || navigating || sendingBlocked || Boolean(input.trim())}
              onChange={event => {
                threadSnapshots.current.set(verifiedConversationId, messages.slice(1));
                verified.current = false;
                setRecoveryScope(null);
                setIsVerifyingHistory(true);
                setMessages([initialGreeting.current]);
                setEarlierDocuments(false);
                setRequestedThread(event.target.value);
              }}>
              {knownThreads.map(id => <option key={id} value={id}>
                {id === dashboardId ? 'Current dashboard conversation' : 'Earlier conversation · ' + id}
              </option>)}
            </select>
          </label>}
          {verifiedConversationId && verifiedConversationId !== documentWorkspace && <label className="block text-sm font-semibold">
            <input type="checkbox" checked={earlierDocuments} disabled={documentDirty || navigating}
              onChange={event => setEarlierDocuments(event.target.checked)} /> View documents from this earlier conversation
          </label>}
          <ParisDocuments
            key={earlierDocuments && verifiedConversationId ? verifiedConversationId : documentWorkspace}
            onAccessDenied={clearPrivateWorkspace}
            onDirtyChange={reportDocumentDirty}
            navigationPending={navigating}
            readOnly={earlierDocuments}
            navigationGuard={documentNavigation}
            conversationId={earlierDocuments && verifiedConversationId ? verifiedConversationId : documentWorkspace}
            surface={portalSurface ? 'portal' : 'learner'}
            subjectId={subjectId}
            page={pathname}
            reply={!isLoading && messages.at(-1)?.documentReply
              ? messages.at(-1)?.content : undefined}
          />
          </>
        )}
        <div ref={messagesEndRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="min-w-0 max-w-full shrink-0 overflow-hidden border-t border-slate-200 bg-white px-3 py-4 sm:px-6"
      >
        <label htmlFor="paris-chat-input" className="sr-only">
          Ask PARIS a question
        </label>
        <div className="flex w-full min-w-0 max-w-full items-end gap-2 sm:gap-3">
          {voiceEnabled ? (
            <button
              type="button"
              aria-label={voice.isPlaying || voice.isLoading ? 'Stop PARIS voice' : 'Hear PARIS'}
              aria-pressed={voice.isPlaying || voice.isLoading}
              onClick={() => {
                if (voice.isPlaying || voice.isLoading) {
                  voice.stop();
                  setAutoSpeak(false);
                  return;
                }

                const latestReply = [...messages]
                  .reverse()
                  .find((message) => message.role === 'assistant')?.content;
                if (!latestReply) return;

                setAutoSpeak(true);
                void voice.play(plainTextForSpeech(latestReply), {
                  voice: 'coral',
                  style: storeSurface ? 'commercial' : 'assistant',
                  rate: 1,
                  allowBrowserFallback: false,
                });
              }}
              className={`inline-flex !h-11 !w-11 !min-w-11 !max-w-11 flex-none items-center justify-center rounded-full border !p-0 transition ${
                voice.isPlaying || voice.isLoading
                  ? 'border-brand-blue-700 bg-brand-blue-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {voice.isLoading ? (
                <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
              ) : voice.isPlaying ? (
                <VolumeX className="h-5 w-5 shrink-0" aria-hidden="true" />
              ) : (
                <Volume2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            aria-label={isListening ? 'Stop listening' : 'Talk to PARIS'}
            aria-pressed={isListening}
            title={
              speechInputAvailable
                ? isListening
                  ? 'Stop listening'
                  : 'Talk to PARIS'
                : 'Voice typing is unavailable in this browser'
            }
            onClick={toggleListening}
            className={`inline-flex !h-11 !w-11 !min-w-11 !max-w-11 flex-none items-center justify-center rounded-full border !p-0 transition ${
              isListening
                ? 'border-brand-red-600 bg-brand-red-600 text-white'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isListening ? (
              <MicOff className="h-5 w-5 shrink-0" aria-hidden="true" />
            ) : (
              <Mic className="h-5 w-5 shrink-0" aria-hidden="true" />
            )}
          </button>
          <textarea
            id="paris-chat-input"
            ref={inputRef}
            value={input}
            onChange={(event) => setInput(event.target.value.slice(0, 2000))}
            onKeyDown={handleKeyDown}
            placeholder={
              learnerSurface
                ? 'Ask about your course or next lesson…'
                : storeSurface
                  ? 'Tell PARIS about your business or ask a platform question…'
                  : portalSurface
                    ? 'Ask for applicant counts, shop status, hours, a draft, or open a dashboard page…'
                    : 'Ask about a program, funding, testing, or apprenticeship…'
            }
            style={{ width: 0, minWidth: 0, maxWidth: '100%', flex: '1 1 0%' }}
            className="min-h-11 max-h-28 min-w-0 flex-1 resize-none rounded-2xl border-2 border-slate-300 px-3 py-2.5 text-base text-slate-950 focus:border-brand-blue-700 focus:outline-none focus:ring-2 focus:ring-brand-blue-200 sm:min-h-[52px] sm:max-h-40 sm:px-4 sm:py-3 sm:text-sm"
            rows={1}
            disabled={isLoading}
            maxLength={2000}
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!input.trim() || sendingBlocked}
            className="inline-flex !h-11 !w-11 !min-w-11 !max-w-11 flex-none items-center justify-center gap-2 rounded-full bg-brand-blue-700 !p-0 font-semibold text-white transition hover:bg-brand-blue-800 disabled:cursor-not-allowed disabled:opacity-50 sm:!h-auto sm:!min-h-12 sm:!w-auto sm:!min-w-fit sm:!max-w-none sm:rounded-2xl sm:!px-5 sm:!py-3"
          >
            <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </div>
        {isListening ? (
          <p className="mt-2 text-sm font-bold text-brand-red-700" role="status">
            Listening… speak now.
          </p>
        ) : null}
        {speechInputError ? (
          <p className="mt-2 text-sm font-semibold leading-5 text-red-700" role="alert">
            {speechInputError}
          </p>
        ) : null}
        {voiceEnabled && voice.error ? (
          <p className="mt-2 text-sm font-semibold leading-5 text-red-700" role="alert">
            {voice.error} Tap the speaker to retry, or continue reading the response.
          </p>
        ) : null}
        {!speechInputAvailable ? (
          <p className="mt-2 text-xs font-semibold leading-5 text-slate-600">
            {voiceEnabled
              ? 'Voice input is unavailable in this browser. You can still type to PARIS, and spoken replies remain available.'
              : 'Voice input is unavailable in this browser. You can still type to PARIS.'}
          </p>
        ) : null}
      </form>
    </div>
  );
}

