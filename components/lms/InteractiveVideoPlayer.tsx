'use client';
import { LESSON_SCENE_EVENT, lessonVideoTargetId } from '@/lib/lms/lesson-video-navigation';
import { installPlaybackResume } from '@/lib/lms/playback-resume.mjs';
import { playbackProgressSignal } from '@/lib/lms/playback-progress-signal.mjs';

import { createClient } from '@/lib/supabase/client';
import { LMS_VIDEO_CONTROL_LABELS } from '@/lib/ultimate-course-builder/accessibility/lms-runtime-accessibility';

import React from 'react';
import styles from './InteractiveVideoPlayer.module.css';
import { sendPlaybackEvent } from '@/lib/video/send-playback-event.mjs';

import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Settings,
  MessageSquare,
  FileText,
  Bookmark,
  SkipBack,
  SkipForward,
} from 'lucide-react';

/* Checkpoint types — exported for callers like /preview/video-quiz */
export type CheckpointType = 'quiz' | 'hotspot' | 'scenario' | 'reflection' | 'key-concept';
interface CheckpointBase {
  type: CheckpointType;
  timestamp: number;
}
export interface CheckpointQuiz extends CheckpointBase {
  type: 'quiz';
  question: string;
  options: string[];
  answer: number;
  explanation?: string;
}
export interface CheckpointHotspot extends CheckpointBase {
  type: 'hotspot';
  prompt: string;
  areas: { label: string; correct: boolean; info: string }[];
}
export interface CheckpointScenario extends CheckpointBase {
  type: 'scenario';
  situation: string;
  choices: { text: string; feedback: string; correct: boolean }[];
}
export interface CheckpointReflection extends CheckpointBase {
  type: 'reflection';
  prompt: string;
  minChars?: number;
}
export interface CheckpointKeyConcept extends CheckpointBase {
  type: 'key-concept';
  concept: string;
  bullets?: string[];
}
export type Checkpoint =
  | CheckpointQuiz
  | CheckpointHotspot
  | CheckpointScenario
  | CheckpointReflection
  | CheckpointKeyConcept;

interface VideoQuiz {
  id: string;
  timestamp: number; // seconds
  question: string;
  options: string[];
  correctAnswer: number;
  explanation?: string;
}

interface VideoNote {
  id: string;
  timestamp: number;
  content: string;
  createdAt: Date;
}

interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

const getCheckpointKey = (checkpoint: Checkpoint) => `${checkpoint.type}:${checkpoint.timestamp}`;

export interface InteractiveVideoPlayerProps {
  videoUrl: string;
  captionsUrl?: string;
  initialPositionSeconds?: number;
  title: string;
  lessonId?: string;
  courseId?: string;
  checkpoints?: Checkpoint[];
  quizzes?: VideoQuiz[];
  transcript?: TranscriptSegment[];
  validationErrors?: string[];
  readOnly?: boolean;
  adminReview?: boolean;
  simpleControls?: boolean;
  learnerId?: string;
  onProgress?: (progress: number) => void;
  onComplete?: () => void;
}

export default function InteractiveVideoPlayer({
  videoUrl,
  captionsUrl,
  initialPositionSeconds = 0,
  title,
  learnerId,
  lessonId: lessonRecordId,
  courseId,
  checkpoints = [],
  quizzes = [],
  transcript = [],
  validationErrors = [],
  readOnly = false,
  adminReview = false,
  simpleControls = false,
  onProgress,
  onComplete,
}: InteractiveVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [expandedPlayer, setExpandedPlayer] = useState(false);
  const [nativePlayerFullscreen, setNativePlayerFullscreen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showQuiz, setShowQuiz] = useState(false);
  const [currentQuiz, setCurrentQuiz] = useState<VideoQuiz | null>(null);
  const [quizAnswer, setQuizAnswer] = useState<number | null>(null);
  const [showQuizResult, setShowQuizResult] = useState(false);
  const [notes, setNotes] = useState<VideoNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [activeTab, setActiveTab] = useState<'transcript' | 'notes' | 'resources'>('transcript');
  const [showCaptions, setShowCaptions] = useState(false);
  const [currentCaption, setCurrentCaption] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const [playbackEvidenceError, setPlaybackEvidenceError] = useState<string | null>(null);
  const [activeCheckpoint, setActiveCheckpoint] = useState<Checkpoint | null>(null);
  const [checkpointResponse, setCheckpointResponse] = useState('');
  const [checkpointChoice, setCheckpointChoice] = useState<number | null>(null);
  const [checkpointFeedback, setCheckpointFeedback] = useState('');
  const [completedCheckpointKeys, setCompletedCheckpointKeys] = useState<Set<string>>(new Set());
  const resumePendingRef = useRef(initialPositionSeconds > 0);
  const resumeCleanupRef = useRef<() => void>(() => {});
  const restorePosition = useCallback((position: number) => {
    resumeCleanupRef.current();
    resumePendingRef.current = Number.isFinite(position) && position > 0;
    resumeCleanupRef.current = installPlaybackResume(videoRef.current, position, () => {
      resumePendingRef.current = false;
      if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
    });
  }, []);
  useEffect(() => {
    restorePosition(initialPositionSeconds);
    return () => resumeCleanupRef.current();
  }, [videoUrl, initialPositionSeconds, restorePosition]);
  const playbackSessionRef = useRef<string | null>(null);
  const lastPlaybackHeartbeatBucketRef = useRef(-1);

  const recordPlaybackEvent = async (
    eventType: 'play' | 'pause' | 'heartbeat' | 'ended' | 'error',
    positionSeconds?: number,
    durationSeconds?: number,
    errorMessage?: string,
  ) => {
    if (readOnly || !lessonRecordId || !courseId) return;
    if (!playbackSessionRef.current) {
      playbackSessionRef.current = crypto.randomUUID();
    }
    const result = await sendPlaybackEvent({
        courseId,
        lessonId: lessonRecordId,
        eventType,
        currentTime:
          typeof positionSeconds === 'number' && Number.isFinite(positionSeconds)
            ? Math.max(0, positionSeconds)
            : null,
        duration:
          typeof durationSeconds === 'number' && Number.isFinite(durationSeconds)
            ? Math.max(0, durationSeconds)
            : null,
        sessionId: playbackSessionRef.current,
        errorMessage,
    });
    setPlaybackEvidenceError(result.saved ? null : result.error || 'Playback could not be recorded.');
  };

  const effectiveQuizzes = useMemo(() => {
    const checkpointQuizzes: VideoQuiz[] = checkpoints
      .filter((checkpoint): checkpoint is CheckpointQuiz => checkpoint.type === 'quiz')
      .map((checkpoint) => ({
        id: getCheckpointKey(checkpoint),
        timestamp: checkpoint.timestamp,
        question: checkpoint.question,
        options: checkpoint.options,
        correctAnswer: checkpoint.answer,
        explanation: checkpoint.explanation,
      }));
    return [
      ...quizzes,
      ...checkpointQuizzes.filter(
        (checkpoint) => !quizzes.some((quiz) => quiz.id === checkpoint.id),
      ),
    ];
  }, [checkpoints, quizzes]);
  const nonQuizCheckpoints = useMemo(
    () => checkpoints.filter((checkpoint) => checkpoint.type !== 'quiz'),
    [checkpoints],
  );

  // Detect media type from URL
  const isAudioOnly = /\.(mp3|wav|ogg|aac|m4a)(\?|$)/i.test(videoUrl);

  // Load saved notes from database
  useEffect(() => {
    const loadNotes = async () => {
      if(readOnly)return;
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !lessonRecordId || !courseId) return;

      const { data, error } = await supabase
        .from('learner_video_notes')
        .select('id, body, position_seconds, created_at')
        .eq('user_id', user.id)
        .eq('course_id', courseId)
        .eq('lesson_id', lessonRecordId)
        .order('position_seconds', { ascending: true });

      if (error) {
        setPersistenceError(
          'Your saved video notes could not be loaded. Refresh the page or contact support.',
        );
        return;
      }

      if (data) {
        setNotes(
          data.map((n) => ({
            id: n.id,
            timestamp: Number(n.position_seconds),
            content: n.body,
            createdAt: new Date(n.created_at),
          })),
        );
      }
    };
    void loadNotes();
  }, [courseId, lessonRecordId, readOnly]);

  // Restore durable playback and checkpoint state before allowing completion.
  useEffect(() => {
    const loadPlaybackState = async () => {
      if(readOnly)return;
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user || !lessonRecordId || !courseId) return;

      const [progressResult, quizResult, checkpointResult] = await Promise.all([
        supabase
          .from('learner_video_progress')
          .select('last_position_seconds')
          .eq('user_id', user.id)
          .eq('course_id', courseId)
          .eq('lesson_id', lessonRecordId)
          .maybeSingle(),
        supabase
          .from('interactive_video_quiz_answers')
          .select('timestamp_sec,is_correct')
          .eq('user_id', user.id)
          .eq('course_id', courseId)
          .eq('lesson_id', lessonRecordId)
          .eq('is_correct', true),
        supabase
          .from('learner_video_checkpoint_responses')
          .select('checkpoint_key')
          .eq('user_id', user.id)
          .eq('course_id', courseId)
          .eq('lesson_id', lessonRecordId)
          .eq('completed', true),
      ]);

      const failure = progressResult.error || quizResult.error || checkpointResult.error;
      if (failure) {
        setPersistenceError(
          'Saved playback and checkpoint progress could not be loaded. Refresh and try again.',
        );
        return;
      }
      restorePosition(Number(progressResult.data?.last_position_seconds ?? 0));
      setCompletedCheckpointKeys(
        new Set([
          ...(quizResult.data ?? []).map((row) => `quiz:${Number(row.timestamp_sec)}`),
          ...(checkpointResult.data ?? []).map((row) => row.checkpoint_key),
        ]),
      );
    };
    void loadPlaybackState();
  }, [courseId, lessonRecordId, readOnly, restorePosition]);

  // Save note to database
  const saveNote = async () => {
    if (readOnly || !newNote.trim()) return;

    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user || !lessonRecordId || !courseId) {
      setPersistenceError(
        'Sign in and open this lesson from your enrolled course before saving notes.',
      );
      return;
    }

    const body = newNote.trim();
    const { data, error } = await supabase
      .from('learner_video_notes')
      .insert({
        user_id: user.id,
        course_id: courseId,
        lesson_id: lessonRecordId,
        body,
        position_seconds: currentTime,
      })
      .select('id, body, position_seconds, created_at')
      .single();

    if (error || !data) {
      setPersistenceError('Your note was not saved. Confirm your course access and try again.');
      return;
    }

    setNotes((current) => [
      ...current,
      {
        id: data.id,
        timestamp: Number(data.position_seconds),
        content: data.body,
        createdAt: new Date(data.created_at),
      },
    ]);
    setNewNote('');
    setPersistenceError(null);
  };

  // Save progress to database. The position that produced `progress` is
  // passed in explicitly: reading the currentTime state here would persist
  // the position from the previous render, one timeupdate behind the
  // percent being saved.
  const saveProgress = async (progress: number, positionSeconds: number) => {
    if(readOnly)return;
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user || !lessonRecordId || !courseId) return;

    const completed = progress >= 95 && allCheckpointsComplete;
    const now = new Date().toISOString();
    const payload = {
      user_id: user.id,
      course_id: courseId,
      lesson_id: lessonRecordId,
      progress_percent: progress,
      last_position_seconds: positionSeconds,
      completed,
      completed_at: completed ? now : null,
      updated_at: now,
    };

    // Bounded retry, mirroring sendPlaybackEvent: one rejected upsert must
    // not strand the learner until the next 10% bucket. The upsert is
    // idempotent on (user_id, lesson_id), so resending the same payload is
    // safe. If every attempt fails, surface the real PostgREST error code
    // and message instead of swallowing them, so the failure is
    // self-identifying in the log and in the banner's diagnostic detail.
    let lastError: { code?: string; message?: string } | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { error } = await supabase
        .from('learner_video_progress')
        .upsert(payload, { onConflict: 'user_id,lesson_id' });
      if (!error) {
        setPersistenceError(null);
        return;
      }
      lastError = error;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }

    console.error('Learner video progress save failed', {
      code: lastError?.code,
      message: lastError?.message,
      courseId,
      lessonId: lessonRecordId,
      progress,
      positionSeconds,
    });
    setPersistenceError(
      'Playback progress could not be saved. Keep this page open and try again.' +
        (lastError?.code ? ` (Error ${lastError.code})` : ''),
    );
  };

  // Pause once for each required timestamped interaction.
  useEffect(() => {
    if (!isPlaying || showQuiz || activeCheckpoint) return;

    const quiz = effectiveQuizzes.find(
      (item) =>
        Math.abs(item.timestamp - currentTime) < 0.75 &&
        !completedCheckpointKeys.has(`quiz:${item.timestamp}`),
    );
    if (quiz) {
      setCurrentQuiz(quiz);
      setShowQuiz(true);
      setIsPlaying(false);
      videoRef.current?.pause();
      return;
    }

    const checkpoint = nonQuizCheckpoints.find(
      (item) =>
        Math.abs(item.timestamp - currentTime) < 0.75 &&
        !completedCheckpointKeys.has(getCheckpointKey(item)),
    );
    if (checkpoint) {
      setActiveCheckpoint(checkpoint);
      setCheckpointResponse('');
      setCheckpointChoice(null);
      setCheckpointFeedback('');
      setIsPlaying(false);
      videoRef.current?.pause();
    }
  }, [
    activeCheckpoint,
    completedCheckpointKeys,
    currentTime,
    effectiveQuizzes,
    isPlaying,
    nonQuizCheckpoints,
    showQuiz,
  ]);

  // Update caption based on current time
  useEffect(() => {
    if (showCaptions && transcript.length > 0) {
      const segment = transcript.find((s) => currentTime >= s.start && currentTime <= s.end);
      setCurrentCaption(segment?.text || '');
    }
  }, [currentTime, transcript, showCaptions]);

  // Use one caption surface. A VTT track has short synchronized cues; the
  // transcript contains whole teaching segments and must not cover the film.
  useEffect(() => {
    const tracks = videoRef.current?.textTracks;
    if (!tracks) return;
    for (const track of Array.from(tracks)) {
      if (track.kind === 'captions') track.mode = showCaptions ? 'showing' : 'disabled';
    }
  }, [captionsUrl, showCaptions]);

  useEffect(() => {
    if (simpleControls) setShowCaptions(false);
  }, [simpleControls, videoUrl]);

  useEffect(() => {
    if (!simpleControls) return;
    const syncFullscreen = () =>
      setNativePlayerFullscreen(document.fullscreenElement === surfaceRef.current);
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpandedPlayer(false);
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('keydown', close);
    };
  }, [simpleControls]);

  // Store callbacks in refs to avoid re-render churn
  const onProgressRef = useRef(onProgress);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);
  const lastProgressRef = useRef(-1);
  const lastProgressNotifyBucketRef = useRef(-1);
  const completeFiredRef = useRef(false);

  // Reset progress tracking when video changes
  useEffect(() => {
    lastProgressRef.current = -1;
    lastProgressNotifyBucketRef.current = -1;
    completeFiredRef.current = false;
    playbackSessionRef.current = null;
    lastPlaybackHeartbeatBucketRef.current = -1;
  }, [videoUrl]);

  const togglePlay = () => {
    const media = videoRef.current;
    if (!media || showQuiz || activeCheckpoint) return;
    if (!media.paused) {
      media.pause();
    } else {
      syncAudioOutput();
      // onPlay/onPause own the icon state. A rejected mobile play request
      // must not leave a Pause icon on media that never started.
      void media.play().catch(() => setIsPlaying(false));
    }
  };

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = volume > 0 ? volume : 1;
    setIsMuted(false);
  }, [videoUrl, volume]);

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    if (resumePendingRef.current || videoRef.current.seeking) return;
    const { currentTime: ct, duration: dur } = videoRef.current;
    setCurrentTime(ct);

    if (!readOnly && ct > 0 && Number.isFinite(dur) && dur > 0) {
      const heartbeatBucket = Math.floor(ct / 30);
      if (
        heartbeatBucket > 0 &&
        heartbeatBucket !== lastPlaybackHeartbeatBucketRef.current
      ) {
        lastPlaybackHeartbeatBucketRef.current = heartbeatBucket;
        void recordPlaybackEvent('heartbeat', ct, dur);
      }
    }

    if (dur > 0) {
      const pct = Math.round((ct / dur) * 100);

      // Server-side learner progress needs periodic playback time, not only
      // whole-percent changes. For a long film, 1% can exceed the staged
      // learner QA readback window. Notify on a bounded three-second clock
      // bucket while preserving the existing percentage callback contract.
      const signal = playbackProgressSignal({
        timeSeconds: ct,
        percent: pct,
        lastPercent: lastProgressRef.current,
        lastBucket: lastProgressNotifyBucketRef.current,
      });
      const percentChanged = signal.percentChanged;
      if (!readOnly && signal.notify) {
        lastProgressNotifyBucketRef.current = signal.bucket;
        onProgressRef.current?.(pct);
      }
      if (percentChanged) {
        lastProgressRef.current = pct;
        // Canonical learner-video progress remains throttled to every 10%.
        if (pct % 10 === 0) {
          saveProgress(pct, ct);
        }
      }

      // Fire onComplete once when 95%+ reached. Persist the >=95% evidence
      // at the same moment: the %10 bucket throttle above would otherwise
      // never save a 95-99% finish, leaving the completion gate downstream
      // without the completed watch record it requires.
      if (!readOnly && pct >= 95 && allCheckpointsComplete && !completeFiredRef.current) {
        completeFiredRef.current = true;
        void saveProgress(pct, ct);
        onCompleteRef.current?.();
      }
    }
  };

  const syncAudioOutput = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = false;
    el.volume = volume > 0 ? volume : 1;
    setIsMuted(false);
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) {
      setDuration(videoRef.current.duration);
      if (simpleControls) {
        for (const track of Array.from(videoRef.current.textTracks ?? [])) {
          if (track.kind === 'captions' || track.kind === 'subtitles') {
            track.mode = showCaptions ? 'showing' : 'disabled';
          }
        }
      }
      // Metadata is not playback evidence. The resume controller observes a
      // completed seek before time updates may persist progress.
      syncAudioOutput();
    }
  };

  const handleSeek = useCallback((time: number) => {
    if (videoRef.current) {
      const blockingCheckpoint = checkpoints
        .filter((checkpoint) => !completedCheckpointKeys.has(getCheckpointKey(checkpoint)))
        .map((checkpoint) => checkpoint.timestamp)
        .filter((timestamp) => timestamp > currentTime && timestamp < time)
        .sort((left, right) => left - right)[0];
      const allowedTime = readOnly && adminReview ? time : blockingCheckpoint ?? time;
      videoRef.current.currentTime = allowedTime;
      setCurrentTime(allowedTime);
    }
  }, [checkpoints, completedCheckpointKeys, currentTime, readOnly, adminReview]);

  useEffect(() => {
    const media = videoRef.current;
    if (!media || !lessonRecordId) return;
    let pendingSeek: (() => void) | undefined;
    const openScene = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.lessonId !== lessonRecordId || typeof detail.seconds !== 'number' ||
          !Number.isFinite(detail.seconds) || detail.seconds < 0) return;
      if (pendingSeek) media.removeEventListener('loadedmetadata', pendingSeek);
      const seek = () => {
        // Use the same checkpoint guard as the player's own seek controls.
        const target = Number.isFinite(media.duration)
          ? Math.min(detail.seconds, media.duration) : detail.seconds;
        handleSeek(target);
        media.focus();
      };
      if (media.readyState >= 1) seek();
      else {
        pendingSeek = seek;
        media.addEventListener('loadedmetadata', seek, { once: true });
      }
    };
    window.addEventListener(LESSON_SCENE_EVENT, openScene);
    return () => {
      window.removeEventListener(LESSON_SCENE_EVENT, openScene);
      if (pendingSeek) media.removeEventListener('loadedmetadata', pendingSeek);
    };
  }, [lessonRecordId, handleSeek]);

  const handleVolumeChange = (newVolume: number) => {
    if (videoRef.current) {
      videoRef.current.volume = newVolume;
      setVolume(newVolume);
      setIsMuted(newVolume === 0);
    }
  };

  const toggleMute = () => {
    if (videoRef.current) {
      videoRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  };

  const changePlaybackRate = (rate: number) => {
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
      setPlaybackRate(rate);
    }
  };

  const skip = (seconds: number) => {
    if (videoRef.current) {
      handleSeek(Math.max(0, Math.min(duration, videoRef.current.currentTime + seconds)));
    }
  };

  const toggleFullscreen = async () => {
    const surface = surfaceRef.current;
    if (!surface) return;
    setFullscreenError(null);
    if (expandedPlayer) {
      setExpandedPlayer(false);
      return;
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (surface.requestFullscreen) {
        await surface.requestFullscreen();
      } else if (simpleControls) {
        setExpandedPlayer(true);
      } else {
        setFullscreenError('Use “Full screen lesson” above the player to expand this lesson on your device.');
      }
    } catch {
      if (simpleControls) setExpandedPlayer(true);
      else setFullscreenError('Full-screen video could not open. Use “Full screen lesson” above the player instead.');
    }
  };

  const submitQuizAnswer = async () => {
    if (quizAnswer !== null && currentQuiz) {
      const isCorrect = quizAnswer === currentQuiz.correctAnswer;
      setShowQuizResult(true);
      if(!readOnly){
      const response = await fetch('/api/video-quiz-results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonId: lessonRecordId,
          courseId,
          question: currentQuiz.question,
          selectedAnswer: quizAnswer,
          correctAnswer: currentQuiz.correctAnswer,
          isCorrect,
          timestamp: currentQuiz.timestamp,
        }),
      }).catch(() => null);
      if (!response?.ok) {
        setPersistenceError(
          'Your quiz response was not saved. Check your connection and submit it again.',
        );
        return;
      }
      setPersistenceError(null);

      }

      if (!isCorrect) return;
      setCompletedCheckpointKeys((current) =>
        new Set(current).add(`quiz:${currentQuiz.timestamp}`),
      );
      setTimeout(() => {
        setShowQuiz(false);
        setShowQuizResult(false);
        setQuizAnswer(null);
        setCurrentQuiz(null);
        setIsPlaying(true);
        videoRef.current?.play().then(
          () => {},
          () => {},
        );
      }, 1500);
    }
  };

  const retryQuiz = () => {
    setShowQuizResult(false);
    setQuizAnswer(null);
  };

  const completeActiveCheckpoint = async () => {
    if (!activeCheckpoint) return;
    let valid = false;
    let feedback = '';

    if (activeCheckpoint.type === 'key-concept') valid = true;
    if (activeCheckpoint.type === 'reflection') {
      valid = checkpointResponse.trim().length >= (activeCheckpoint.minChars ?? 1);
      if (!valid)
        feedback = `Write at least ${activeCheckpoint.minChars ?? 1} characters before continuing.`;
    }
    if (activeCheckpoint.type === 'hotspot' && checkpointChoice !== null) {
      const area = activeCheckpoint.areas[checkpointChoice];
      valid = !!area?.correct;
      feedback = area?.info || (valid ? 'Correct.' : 'Review the demonstration and try again.');
    }
    if (activeCheckpoint.type === 'scenario' && checkpointChoice !== null) {
      const choice = activeCheckpoint.choices[checkpointChoice];
      valid = !!choice?.correct;
      feedback =
        choice?.feedback || (valid ? 'Correct.' : 'Review the safety decision and try again.');
    }

    setCheckpointFeedback(feedback);
    if (!valid) return;

    if(readOnly){
      setCompletedCheckpointKeys(current=>new Set(current).add(getCheckpointKey(activeCheckpoint)));
      setActiveCheckpoint(null);setCheckpointChoice(null);setCheckpointResponse('');setCheckpointFeedback('');
      return;
    }
    if (!lessonRecordId || !courseId) {
      setPersistenceError(
        'Open this video from your enrolled course before completing checkpoints.',
      );
      return;
    }
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setPersistenceError('Sign in before completing this checkpoint.');
      return;
    }
    const completed = activeCheckpoint;
    const checkpointKey = getCheckpointKey(completed);
    const { error } = await supabase.from('learner_video_checkpoint_responses').upsert(
      {
        user_id: user.id,
        course_id: courseId,
        lesson_id: lessonRecordId,
        checkpoint_key: checkpointKey,
        checkpoint_type: completed.type,
        response:
          completed.type === 'reflection'
            ? { text: checkpointResponse.trim() }
            : completed.type === 'key-concept'
              ? { acknowledged: true }
              : { selectedIndex: checkpointChoice },
        is_correct:
          completed.type === 'reflection' || completed.type === 'key-concept' ? null : true,
        completed: true,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,lesson_id,checkpoint_key' },
    );
    if (error) {
      setPersistenceError(
        'Your checkpoint response was not saved. Confirm course access and try again.',
      );
      return;
    }
    setPersistenceError(null);
    setCompletedCheckpointKeys((current) => new Set(current).add(checkpointKey));
    setTimeout(
      () => {
        setActiveCheckpoint(null);
        setCheckpointChoice(null);
        setCheckpointResponse('');
        setCheckpointFeedback('');
        setIsPlaying(true);
        videoRef.current?.play().then(
          () => {},
          () => {},
        );
      },
      feedback ? 1200 : 0,
    );
  };

  const allCheckpointsComplete =
    checkpoints.length === 0 ||
    checkpoints.every((checkpoint) => completedCheckpointKeys.has(getCheckpointKey(checkpoint)));

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const showPlayerChrome = !loadError;
  const ExtraControls = simpleControls ? 'details' : 'div';

  return (
    <div id={lessonRecordId ? lessonVideoTargetId(lessonRecordId) : undefined} tabIndex={-1} className="scroll-mt-24 bg-black rounded-lg overflow-hidden shadow-2xl">
      {readOnly && <p role="status" className="bg-amber-100 p-3 text-sm text-amber-950">{adminReview ? 'Administrator playback · Seek freely to inspect any scene. Learner records are unchanged.' : 'Read-only preview. Playback, notes and answers do not change learner records.'}</p>}
      {validationErrors.length > 0 && (
        <div
          className="border-b border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
          role="alert"
        >
          This lesson has {validationErrors.length} interaction configuration issue
          {validationErrors.length === 1 ? '' : 's'}. An instructor has been notified.
        </div>
      )}
      {playbackEvidenceError && (
        <div role="alert" className="border-b border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          {playbackEvidenceError}
        </div>
      )}
      {fullscreenError && (
        <div className="border-b border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="alert">
          {fullscreenError}
        </div>
      )}
      {persistenceError && (
        <div className="border-b border-red-300 bg-red-50 p-3 text-sm text-red-900" role="alert">
          {persistenceError}
        </div>
      )}
      <div ref={surfaceRef} className={styles.surface} data-lesson-video-surface data-expanded-player={expandedPlayer || undefined}>
        {simpleControls && !isAudioOnly && (!loadError || expandedPlayer) ? (
          <div data-lesson-playback-controls className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 px-3 py-2 text-white">
            {learnerId ? <span aria-label="Licensed learner" className="break-all text-xs">Elevate for Humanity · Licensed learner {learnerId}</span> : null}
            <button
              type="button"
              onClick={toggleFullscreen}
              className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg border border-white/50 px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              aria-label={expandedPlayer || nativePlayerFullscreen ? 'Exit lesson video fullscreen' : LMS_VIDEO_CONTROL_LABELS.fullscreen}
              aria-pressed={expandedPlayer || nativePlayerFullscreen}
            >
              <Maximize aria-hidden="true" className="h-4 w-4" />
              {expandedPlayer || nativePlayerFullscreen ? 'Exit full screen' : 'Full screen'}
            </button>
          </div>
        ) : null}
        {/* Media Element — video or audio with graceful fallback */}
        {loadError ? (
          <div className="w-full aspect-video flex items-center justify-center bg-slate-900 text-white">
            <div className="text-center p-8">
              <p className="text-lg font-medium mb-2">Media file not found</p>
              <p className="text-sm text-slate-300 mb-2">
                This lesson video is not available yet in the current environment.
              </p>
              <p className="text-xs text-slate-400 mb-4">
                You can continue with Reading and Quiz activities while media is being published.
              </p>
              <button
                onClick={() => {
                  setLoadError(false);
                  videoRef.current?.load();
                }}
                className="px-4 py-2 bg-brand-blue-600 rounded-lg text-sm hover:bg-brand-blue-700"
              >
                Retry
              </button>
            </div>
          </div>
        ) : isAudioOnly ? (
          <div data-lesson-audio-surface className="w-full aspect-video flex flex-col items-center justify-center bg-slate-900">
            <div className="w-24 h-24 rounded-full bg-brand-blue-600 flex items-center justify-center mb-4">
              <Volume2 className="w-12 h-12 text-white" />
            </div>
            <p className="text-white text-lg font-medium mb-2">{title}</p>
            <p className="text-slate-300 text-sm">Audio Lesson</p>
            {/* Hidden audio element using same ref */}
            <audio
              ref={videoRef as React.RefObject<HTMLAudioElement>}
              src={videoUrl}
              aria-label={title}
              onTimeUpdate={handleTimeUpdate}
              onLoadedMetadata={handleLoadedMetadata}
              onPlay={() => {
                setIsPlaying(true);
                void recordPlaybackEvent(
                  'play',
                  videoRef.current?.currentTime,
                  videoRef.current?.duration,
                );
              }}
              onPause={() => {
                setIsPlaying(false);
                if (!videoRef.current?.ended) {
                  void recordPlaybackEvent(
                    'pause',
                    videoRef.current?.currentTime,
                    videoRef.current?.duration,
                  );
                }
              }}
              onError={() => {
                setLoadError(true);
                void recordPlaybackEvent(
                  'error',
                  videoRef.current?.currentTime,
                  videoRef.current?.duration,
                  videoRef.current?.error?.message || 'Media element error',
                );
              }}
              onEnded={() => {
                setIsPlaying(false);
                void recordPlaybackEvent(
                  'ended',
                  videoRef.current?.currentTime,
                  videoRef.current?.duration,
                );
                if (!readOnly && allCheckpointsComplete) {
                  // The video ended: persist the 100% watch record before
                  // signalling completion, so the completion gate sees the
                  // finished evidence even if no %10 bucket landed on 100.
                  void saveProgress(100, videoRef.current?.currentTime ?? 0);
                  if (onComplete) onComplete();
                }
              }}
            />
          </div>
        ) : (
          <video
            ref={videoRef}
            src={videoUrl}
            controlsList="nodownload noremoteplayback"
            disablePictureInPicture
            disableRemotePlayback
            onContextMenu={event => event.preventDefault()}
            crossOrigin={captionsUrl ? 'anonymous' : undefined}
            aria-label={title}
            className="w-full aspect-video object-contain bg-black"
            controls={!simpleControls}
            preload="metadata"
            playsInline
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onPlay={() => {
              setIsPlaying(true);
              void recordPlaybackEvent(
                'play',
                videoRef.current?.currentTime,
                videoRef.current?.duration,
              );
            }}
            onPause={() => {
              setIsPlaying(false);
              if (!videoRef.current?.ended) {
                void recordPlaybackEvent(
                  'pause',
                  videoRef.current?.currentTime,
                  videoRef.current?.duration,
                );
              }
            }}
            onError={() => {
              setLoadError(true);
              void recordPlaybackEvent(
                'error',
                videoRef.current?.currentTime,
                videoRef.current?.duration,
                videoRef.current?.error?.message || 'Media element error',
              );
            }}
            onEnded={() => {
              setIsPlaying(false);
              void recordPlaybackEvent(
                'ended',
                videoRef.current?.currentTime,
                videoRef.current?.duration,
              );
              if (!readOnly && allCheckpointsComplete) {
                // The video ended: persist the 100% watch record before
                // signalling completion, so the completion gate sees the
                // finished evidence even if no %10 bucket landed on 100.
                void saveProgress(100, videoRef.current?.currentTime ?? 0);
                if (onComplete) onComplete();
              }
            }}
          >
            {captionsUrl ? (
              <track
                kind="captions"
                src={captionsUrl}
                srcLang="en"
                label="English"
                onLoad={(event) => {
                  event.currentTarget.track.mode = showCaptions ? 'showing' : 'disabled';
                }}
              />
            ) : null}
          </video>
        )}

        {learnerId && (!simpleControls || isAudioOnly) && <div aria-label="Licensed learner" className="pointer-events-none absolute right-3 top-3 z-10 rounded bg-black/60 px-2 py-1 text-xs text-white">
          Elevate for Humanity · Licensed learner {learnerId}
        </div>}

        {/* Captions Overlay */}
        {!captionsUrl && showCaptions && currentCaption && (
          <div className="absolute bottom-20 left-0 right-0 flex justify-center px-4">
            <div className="bg-black bg-opacity-80 text-white px-4 py-2 rounded text-center max-w-3xl">
              {currentCaption}
            </div>
          </div>
        )}

        {/* Structured checkpoint overlay */}
        {activeCheckpoint && (
          <div
            className={`${styles.checkpoint} bg-black/90 p-4`}
            role="dialog"
            aria-modal="true"
            aria-label="Required video checkpoint"
          >
            <div className="w-full max-w-2xl rounded-xl bg-white p-6 text-slate-900">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-brand-blue-700">
                Required {activeCheckpoint.type.replace('-', ' ')}
              </p>
              {activeCheckpoint.type === 'key-concept' && (
                <>
                  <h3 className="text-xl font-bold">{activeCheckpoint.concept}</h3>
                  {activeCheckpoint.bullets?.length ? (
                    <ul className="mt-4 list-disc space-y-2 pl-6">
                      {activeCheckpoint.bullets.map((bullet) => (
                        <li key={bullet}>{bullet}</li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
              {activeCheckpoint.type === 'reflection' && (
                <>
                  <h3 className="text-xl font-bold">{activeCheckpoint.prompt}</h3>
                  <textarea
                    autoFocus
                    value={checkpointResponse}
                    onChange={(event) => setCheckpointResponse(event.target.value)}
                    className="mt-4 min-h-32 w-full rounded-lg border border-slate-300 p-3"
                    aria-label="Reflection response"
                  />
                </>
              )}
              {activeCheckpoint.type === 'hotspot' && (
                <>
                  <h3 className="text-xl font-bold">{activeCheckpoint.prompt}</h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {activeCheckpoint.areas.map((area, index) => (
                      <button
                        key={area.label}
                        type="button"
                        onClick={() => setCheckpointChoice(index)}
                        className={`rounded-lg border-2 p-4 text-left ${checkpointChoice === index ? 'border-brand-blue-600 bg-brand-blue-50' : 'border-slate-200'}`}
                      >
                        {area.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {activeCheckpoint.type === 'scenario' && (
                <>
                  <h3 className="text-xl font-bold">{activeCheckpoint.situation}</h3>
                  <div className="mt-4 space-y-3">
                    {activeCheckpoint.choices.map((choice, index) => (
                      <button
                        key={choice.text}
                        type="button"
                        onClick={() => setCheckpointChoice(index)}
                        className={`w-full rounded-lg border-2 p-4 text-left ${checkpointChoice === index ? 'border-brand-blue-600 bg-brand-blue-50' : 'border-slate-200'}`}
                      >
                        {choice.text}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {checkpointFeedback ? (
                <p className="mt-4 rounded-lg bg-slate-100 p-3" role="status">
                  {checkpointFeedback}
                </p>
              ) : null}
              <button
                type="button"
                onClick={completeActiveCheckpoint}
                className="mt-5 w-full rounded-lg bg-brand-blue-600 px-4 py-3 font-semibold text-white"
              >
                {activeCheckpoint.type === 'key-concept'
                  ? 'I understand — continue'
                  : 'Submit and continue'}
              </button>
            </div>
          </div>
        )}

        {/* Quiz Overlay */}
        {showQuiz && currentQuiz && (
          <div className={`${styles.checkpoint} bg-black bg-opacity-90 p-4 sm:p-8`} role="dialog" aria-modal="true" aria-label="Video quiz">
            <div className="bg-white rounded-lg p-8 max-w-2xl w-full">
              <h3 className="text-2xl font-bold mb-4">Quick Quiz</h3>
              <p className="text-lg mb-6">{currentQuiz.question}</p>

              <div className="space-y-3 mb-6">
                {currentQuiz.options.map((option, index) => (
                  <button
                    key={index}
                    onClick={() => setQuizAnswer(index)}
                    disabled={showQuizResult}
                    className={`w-full p-4 text-left rounded-lg border-2 transition-colors ${
                      showQuizResult
                        ? index === currentQuiz.correctAnswer
                          ? 'border-brand-green-500 bg-brand-green-50'
                          : index === quizAnswer
                            ? 'border-brand-red-500 bg-brand-red-50'
                            : 'border-slate-200'
                        : quizAnswer === index
                          ? 'border-brand-blue-500 bg-brand-blue-50'
                          : 'border-slate-200 hover:border-brand-blue-300'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                          quizAnswer === index
                            ? 'border-brand-blue-500 bg-brand-blue-500'
                            : 'border-slate-300'
                        }`}
                      >
                        {quizAnswer === index && <div className="w-3 h-3 bg-white rounded-full" />}
                      </div>
                      <span>{option}</span>
                    </div>
                  </button>
                ))}
              </div>

              {showQuizResult && (
                <div
                  className={`p-4 rounded-lg mb-4 ${
                    quizAnswer === currentQuiz.correctAnswer
                      ? 'bg-brand-green-50 text-brand-green-900'
                      : 'bg-brand-red-50 text-brand-red-900'
                  }`}
                >
                  <p className="font-semibold mb-2">
                    {quizAnswer === currentQuiz.correctAnswer ? '• Correct!' : '✗ Incorrect'}
                  </p>
                  {currentQuiz.explanation && <p className="text-sm">{currentQuiz.explanation}</p>}
                  {quizAnswer !== currentQuiz.correctAnswer && (
                    <button
                      type="button"
                      onClick={retryQuiz}
                      className="mt-3 rounded-lg bg-brand-blue-600 px-4 py-2 font-semibold text-white"
                    >
                      Review and try again
                    </button>
                  )}
                </div>
              )}

              {!showQuizResult && (
                <button
                  onClick={submitQuizAnswer}
                  disabled={quizAnswer === null}
                  className="w-full py-3 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed"
                >
                  Submit Answer
                </button>
              )}
            </div>
          </div>
        )}

        {/* Video Controls */}
        {showPlayerChrome && (
          <div data-lesson-playback-controls className="relative bg-slate-950 p-3 sm:p-4">
            {/* Progress Bar */}
            <div className="mb-4">
              <input
                type="range"
                aria-label={LMS_VIDEO_CONTROL_LABELS.playbackPosition}
                min="0"
                max={duration}
                value={currentTime}
                onChange={(
                  e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
                ) => handleSeek(parseFloat(e.target.value))}
                className="w-full h-1 bg-slate-600 rounded-lg appearance-none cursor-pointer"
                style={{
                  background: `linear-gradient(to right, #3b82f6 0%, #3b82f6 ${(currentTime / duration) * 100}%, #4b5563 ${(currentTime / duration) * 100}%, #4b5563 100%)`,
                }}
              />
              {/* Interaction markers */}
              <div className="relative h-2">
                {effectiveQuizzes.map((quiz) => (
                  <div
                    key={quiz.id}
                    className="absolute w-2 h-2 bg-yellow-400 rounded-full -mt-1"
                    style={{ left: `${(quiz.timestamp / duration) * 100}%` }}
                    title={`Quiz at ${formatTime(quiz.timestamp)}`}
                  />
                ))}
                {nonQuizCheckpoints.map((checkpoint) => (
                  <div
                    key={getCheckpointKey(checkpoint)}
                    className="absolute h-2 w-2 rounded-full bg-cyan-400 -mt-3"
                    style={{ left: `${(checkpoint.timestamp / duration) * 100}%` }}
                    title={`${checkpoint.type} at ${formatTime(checkpoint.timestamp)}`}
                  />
                ))}
              </div>
            </div>

            {/* Control Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-white">
              <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-3">
                <button
                  onClick={togglePlay}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                  aria-label={
                    isPlaying ? LMS_VIDEO_CONTROL_LABELS.pause : LMS_VIDEO_CONTROL_LABELS.play
                  }
                >
                  {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
                </button>

                {!simpleControls && <>
                <button
                  onClick={() => skip(-10)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                  aria-label={LMS_VIDEO_CONTROL_LABELS.skipBack}
                >
                  <SkipBack className="w-5 h-5" />
                </button>

                <button
                  onClick={() => skip(10)}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                  aria-label={LMS_VIDEO_CONTROL_LABELS.skipForward}
                >
                  <SkipForward className="w-5 h-5" />
                </button>
                </>}

                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleMute}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                    aria-label={
                      isMuted ? LMS_VIDEO_CONTROL_LABELS.unmute : LMS_VIDEO_CONTROL_LABELS.mute
                    }
                  >
                    {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                  </button>
                  {!simpleControls && (
                  <input
                    type="range"
                    aria-label={LMS_VIDEO_CONTROL_LABELS.volume}
                    min="0"
                    max="1"
                    step="0.1"
                    value={volume}
                    onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                    className="hidden h-5 w-20 sm:block"
                  />
                  )}
                </div>

                <span className="whitespace-nowrap text-xs sm:text-sm">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-1 sm:gap-3">
                {!simpleControls && (
                <select
                  aria-label={LMS_VIDEO_CONTROL_LABELS.playbackSpeed}
                  value={playbackRate}
                  onChange={(
                    e: React.ChangeEvent<
                      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                    >,
                  ) => changePlaybackRate(parseFloat(e.target.value))}
                  className="min-h-11 rounded border border-slate-600 bg-slate-900 px-2 py-2 text-sm"
                >
                  <option value="0.5">0.5x</option>
                  <option value="0.75">0.75x</option>
                  <option value="1">1x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2x</option>
                </select>
                )}

                <button
                  onClick={() => setShowCaptions(!showCaptions)}
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${showCaptions ? 'text-brand-blue-400' : 'text-white'}`}
                  aria-label={
                    showCaptions
                      ? LMS_VIDEO_CONTROL_LABELS.captionsOn
                      : LMS_VIDEO_CONTROL_LABELS.captionsOff
                  }
                  aria-pressed={showCaptions}
                >
                  {simpleControls ? <span className="text-sm font-bold">CC</span> : <MessageSquare className="w-5 h-5" />}
                </button>

                {(!simpleControls || isAudioOnly) && (
                <button
                  onClick={toggleFullscreen}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                  aria-label={LMS_VIDEO_CONTROL_LABELS.fullscreen}
                >
                  <Maximize className="w-5 h-5" />
                </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tabs Section */}
      {showPlayerChrome && (
        <ExtraControls className="bg-slate-900 text-white">
          {simpleControls && <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">Transcript and notes</summary>}
          <div className="flex border-b border-slate-700">
            <button
              onClick={() => setActiveTab('transcript')}
              className={`flex items-center gap-2 px-6 py-3 ${
                activeTab === 'transcript'
                  ? 'border-b-2 border-brand-blue-500 text-brand-blue-400'
                  : 'text-slate-300'
              }`}
            >
              <FileText className="w-4 h-4" />
              Transcript
            </button>
            <button
              onClick={() => setActiveTab('notes')}
              className={`flex items-center gap-2 px-6 py-3 ${
                activeTab === 'notes'
                  ? 'border-b-2 border-brand-blue-500 text-brand-blue-400'
                  : 'text-slate-300'
              }`}
            >
              <Bookmark className="w-4 h-4" />
              My Notes ({notes.length})
            </button>
          </div>

          <div className="p-6 max-h-96 overflow-y-auto">
            {activeTab === 'transcript' && (
              <div className="space-y-2">
                {transcript.length > 0 ? (
                  transcript.map((segment, index) => (
                    <div
                      key={index}
                      className={`p-3 rounded cursor-pointer hover:bg-slate-800 ${
                        currentTime >= segment.start && currentTime <= segment.end
                          ? 'bg-slate-800'
                          : ''
                      }`}
                      onClick={() => handleSeek(segment.start)}
                    >
                      <span className="text-brand-blue-400 text-sm mr-3">
                        {formatTime(segment.start)}
                      </span>
                      <span className="text-slate-300">{segment.text}</span>
                    </div>
                  ))
                ) : (
                  <p className="text-slate-300">No transcript available</p>
                )}
              </div>
            )}

            {activeTab === 'notes' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newNote}
                    onChange={(
                      e: React.ChangeEvent<
                        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
                      >,
                    ) => setNewNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveNote();
                    }}
                    disabled={readOnly}
                    placeholder={readOnly ? "Notes are disabled in preview" : "Add a note at current timestamp..."}
                    className="flex-1 px-4 py-2 bg-slate-800 border border-slate-700 rounded text-white"
                  />
                  <button
                    onClick={() => void saveNote()}
                    disabled={readOnly}
                    className="px-4 py-2 bg-brand-blue-600 rounded hover:bg-brand-blue-700"
                  >
                    Add Note
                  </button>
                </div>

                <div className="space-y-3">
                  {notes.map((note) => (
                    <div key={note.id} className="p-4 bg-slate-800 rounded">
                      <div className="flex items-center justify-between mb-2">
                        <button
                          onClick={() => handleSeek(note.timestamp)}
                          className="text-brand-blue-400 text-sm hover:underline"
                        >
                          {formatTime(note.timestamp)}
                        </button>
                        <span className="text-slate-700 text-xs">
                          {note.createdAt.toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-slate-700">{note.content}</p>
                    </div>
                  ))}
                  {notes.length === 0 && (
                    <p className="text-slate-700 text-center py-8">
                      No notes yet. Add your first note!
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </ExtraControls>
      )}
    </div>
  );
}

