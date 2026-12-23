// Branch refreshed to pick up main (71e31a22): /apply/student E2E fix + Dockerfile.google-lms.
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type NaturalVoiceStyle = 'default' | 'assistant' | 'instructor' | 'commercial';

type PlayOptions = {
  src?: string;
  voice?: string;
  style?: NaturalVoiceStyle;
  rate?: number;
  /** Only true for a visible speed control chosen by the learner. */
  userControlledRate?: boolean;
  onEnded?: () => void;
  onError?: () => void;
  /** The browser requires a user gesture; the audio service itself succeeded. */
  onPlaybackBlocked?: () => void;
  /** Deprecated: production narration never switches to a device voice. */
  allowBrowserFallback?: boolean;
};

const naturalVoiceCache = new Map<string, Promise<Blob>>();
export const NATURAL_VOICE_STOP_EVENT = 'elevate:natural-voice-stop';
let playbackGeneration = 0;
let standaloneAudio: HTMLAudioElement | null = null;

/**
 * The page has ONE speech channel. Raw speech <audio> elements that live
 * outside this hook (recorded hero voiceovers, pre-rendered section
 * narration) register here so every speech source obeys the same timing
 * rule: one voice at a time, a new voice stops the current one, and the
 * shared stop silences them all. Without this registry those elements
 * talked over the page narration while a visitor scrolled.
 */
const speechChannelElements = new Set<HTMLAudioElement>();

export function registerSpeechAudio(element: HTMLAudioElement) {
  speechChannelElements.add(element);
  return () => {
    speechChannelElements.delete(element);
  };
}

function pauseRegisteredSpeechAudio(except?: HTMLAudioElement) {
  speechChannelElements.forEach((element) => {
    if (element !== except && !element.paused) element.pause();
  });
}

/**
 * Claim the single speech channel before a raw speech element starts:
 * natural-voice narration stops and every other registered speech
 * element pauses, so two speeches never run into each other.
 */
export function claimSpeechChannel(except?: HTMLAudioElement) {
  if (typeof window === 'undefined') return;
  stopNaturalVoicePlayback();
  pauseRegisteredSpeechAudio(except);
}

const DELIVERY_RATE_BY_STYLE: Record<NaturalVoiceStyle, number> = {
  default: 0.88,
  assistant: 0.94,
  instructor: 0.84,
  commercial: 0.96,
};

/**
 * Keep every automatic voice on the platform within an understandable range.
 * A learner can still deliberately choose a faster rate from an exposed speed
 * control; page authors and generated experiences cannot accidentally race.
 */
export function narrationPlaybackRate(options: PlayOptions = {}) {
  const requested = Number(options.rate);
  if (options.userControlledRate && Number.isFinite(requested)) {
    return Math.min(1.5, Math.max(0.75, requested));
  }

  const style = options.style || 'default';
  const baseline = DELIVERY_RATE_BY_STYLE[style];
  return Number.isFinite(requested)
    ? Math.min(1, Math.max(0.8, requested))
    : baseline;
}

function stopNaturalVoicePlayback() {
  playbackGeneration += 1;
  standaloneAudio?.pause();
  standaloneAudio = null;
  window.dispatchEvent(new Event(NATURAL_VOICE_STOP_EVENT));
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

/** Stops every natural-voice hook instance, including audio created on another page section, and every registered raw speech element. */
export function stopAllNaturalVoicePlayback() {
  if (typeof window === 'undefined') return;
  stopNaturalVoicePlayback();
  pauseRegisteredSpeechAudio();
}

function naturalVoiceCacheKey(text: string, options: PlayOptions) {
  return JSON.stringify([
    text,
    options.voice || 'coral',
    options.style || 'default',
    narrationPlaybackRate(options),
    options.src || '',
  ]);
}

async function requestNaturalVoiceBlob(text: string, options: PlayOptions): Promise<Blob> {
  const key = naturalVoiceCacheKey(text, options);
  const cached = naturalVoiceCache.get(key);
  if (cached) return cached;

  const source = options.src?.trim();
  if (source && (!source.startsWith('/') || source.startsWith('//') || source.includes('\\'))) {
    throw new Error('Natural voice media must use a same-origin path.');
  }

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  const request = fetch(source || '/api/voice/natural', {
      ...(source
        ? { method: 'GET' }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
            body: JSON.stringify({
              text,
              voice: options.voice || 'coral',
              style: options.style || 'default',
              rate: narrationPlaybackRate(options),
            }),
          }),
      cache: source ? 'force-cache' : 'no-store',
      signal: controller.signal,
    })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Natural voice request failed (${response.status})`);
      const blob = await response.blob();
      if (!blob.size) throw new Error('Natural voice returned empty audio.');
      return blob;
    })
    .catch((error) => {
      naturalVoiceCache.delete(key);
      throw error;
    })
    .finally(() => window.clearTimeout(timeout));

  naturalVoiceCache.set(key, request);
  return request;
}

async function requestNaturalVoice(text: string, options: PlayOptions): Promise<HTMLAudioElement> {
  const source = options.src?.trim();
  if (source) {
    if (!source.startsWith('/') || source.startsWith('//') || source.includes('\\')) {
      throw new Error('Natural voice media must use a same-origin path.');
    }
    const audio = new Audio(source);
    audio.preload = 'auto';
    audio.playbackRate = narrationPlaybackRate(options);
    return audio;
  }
  const blob = await requestNaturalVoiceBlob(text, options);
  const url = URL.createObjectURL(blob);
  const audio = new Audio(url);
  audio.preload = 'auto';
  audio.playbackRate = narrationPlaybackRate(options);
  const release = () => URL.revokeObjectURL(url);
  audio.addEventListener('ended', release, { once: true });
  audio.addEventListener('error', release, { once: true });
  return audio;
}

/**
 * Natural-TTS-first compatibility helper for non-hook callers.
 * The shared natural voice endpoint is authoritative; device/browser voices are never substituted.
 */
export async function speakNaturalVoice(text: string, options: PlayOptions = {}): Promise<boolean> {
  const clean = text.trim().slice(0, 2400);
  if (!clean || typeof window === 'undefined') return false;

  stopAllNaturalVoicePlayback();
  const generation = playbackGeneration;
  try {
    const audio = await requestNaturalVoice(clean, options);
    if (generation !== playbackGeneration) return false;
    document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((media) => {
      if (!media.paused && !media.muted && media.volume > 0) media.pause();
    });
    standaloneAudio = audio;
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

/** Play PWA notification audio without pausing phone-call media or taking exclusive voice ownership. */
export async function playNaturalVoiceNotification(text: string, volume = 1): Promise<boolean> {
  const clean = text.trim().slice(0, 2400);
  if (!clean || typeof window === 'undefined' || !Number.isFinite(volume) || volume <= 0) return false;
  try {
    const audio = await requestNaturalVoice(clean, { style: 'assistant' });
    audio.volume = Math.min(1, Math.max(0, volume));
    await audio.play();
    return true;
  } catch {
    return false;
  }
}

export function useNaturalVoice() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackTokenRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    playbackTokenRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setIsPlaying(false);
    setIsPaused(false);
    setIsLoading(false);
  }, []);

  const play = useCallback(async (text: string, options: PlayOptions = {}) => {
    const clean = text.trim().slice(0, 2400);
    if (!clean) return false;

    stopAllNaturalVoicePlayback();
    const playbackToken = playbackTokenRef.current;
    const generation = playbackGeneration;
    setError(null);
    setIsLoading(true);

    try {
      const audio = await requestNaturalVoice(clean, options);
      if (generation !== playbackGeneration || playbackToken !== playbackTokenRef.current) {
        audio.pause();
        return false;
      }
      document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((media) => {
        if (!media.paused && !media.muted && media.volume > 0) media.pause();
      });
      audioRef.current = audio;
      audio.onplay = () => {
        setIsLoading(false);
        setIsPlaying(true);
        setIsPaused(false);
      };
      audio.onended = () => {
        audioRef.current = null;
        setIsPlaying(false);
        setIsPaused(false);
        setIsLoading(false);
        options.onEnded?.();
      };
      audio.onerror = () => {
        audioRef.current = null;
        setIsPlaying(false);
        setIsPaused(false);
        setIsLoading(false);
        setError('Natural voice playback failed.');
        options.onError?.();
      };
      await audio.play();
      return true;
    } catch (cause) {
      if (playbackToken !== playbackTokenRef.current) return false;
      setIsLoading(false);
      setIsPlaying(false);
      setIsPaused(false);
      if (cause instanceof DOMException && cause.name === 'NotAllowedError') {
        setError(null);
        options.onPlaybackBlocked?.();
        return false;
      }
      setError('Natural voice is temporarily unavailable.');
      options.onError?.();
      return false;
    }
  }, []);

  const prepare = useCallback(async (text: string, options: PlayOptions = {}) => {
    const clean = text.trim().slice(0, 2400);
    if (!clean || typeof window === 'undefined') return false;
    try {
      await requestNaturalVoiceBlob(clean, options);
      return true;
    } catch {
      return false;
    }
  }, []);

  const pause = useCallback(() => {
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setIsPlaying(false);
      setIsPaused(true);
      return;
    }
  }, []);

  const resume = useCallback(async () => {
    if (audioRef.current && audioRef.current.paused) {
      const audio = audioRef.current;
      const position = audio.currentTime;
      stopAllNaturalVoicePlayback();
      audio.currentTime = position;
      audioRef.current = audio;
      document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((media) => {
        if (!media.paused && !media.muted && media.volume > 0) media.pause();
      });
      await audio.play();
      setIsPlaying(true);
      setIsPaused(false);
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const handleGlobalStop = () => stop();
    window.addEventListener(NATURAL_VOICE_STOP_EVENT, handleGlobalStop);
    return () => {
      window.removeEventListener(NATURAL_VOICE_STOP_EVENT, handleGlobalStop);
      stop();
    };
  }, [stop]);

  return {
    play,
    prepare,
    pause,
    resume,
    stop,
    isLoading,
    isPlaying,
    isPaused,
    error,
  };
}
