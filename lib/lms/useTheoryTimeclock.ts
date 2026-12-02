'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
export function useTheoryTimeclock(courseId: string, lessonId: string, enabled = true) {
  // 'checking' is the initial state: applicability is not known until the
  // scope probe resolves, and the panel renders nothing while checking —
  // no learner is ordered to clock in before the clock is known to apply
  // to them (dashboard scoping fix, 2026-12-02).
  const [theoryStatus, setTheoryStatus] = useState<
    'checking' | 'starting' | 'active' | 'paused' | 'untracked' | 'stopping' | 'stop_failed'
  >('checking');
  const [theoryMessage, setTheoryMessage] = useState('');
  const clockRequested = useRef(false);
  const scopeResolved = useRef(false);
  const [weeklyTheorySeconds, setWeeklyTheorySeconds] = useState(0);
  const theorySessionId = useRef<string | null>(null);
  const lastActivityAt = useRef(Date.now());
  const stopRequest = useRef<Promise<void> | null>(null);
  const startingTheorySession = useRef(false);

  const startTheorySession = useCallback(async () => {
    if (!enabled || startingTheorySession.current || theorySessionId.current || document.hidden)
      return;
    startingTheorySession.current = true;
    setTheoryStatus('starting');
    try {
      const response = await fetch('/api/theory/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start', courseId, lessonId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setTheoryStatus('paused');
        setTheoryMessage(data.error || 'Theory tracking is paused.');
        return;
      }
      if (!data.tracked) {
        setTheoryStatus('untracked');
        setTheoryMessage('Standard course progress tracking is active.');
        return;
      }
      theorySessionId.current = data.sessionId;
      setWeeklyTheorySeconds(Number(data.weeklyActiveSeconds || 0));
      setTheoryStatus('active');
      setTheoryMessage('Active lesson time is being recorded for RTI review.');
    } catch {
      setTheoryStatus('paused');
      setTheoryMessage('Theory timeclock could not start. Please try again.');
    } finally {
      startingTheorySession.current = false;
    }
  }, [courseId, lessonId, enabled]);

  const resolveScope = useCallback(async () => {
    if (!enabled || scopeResolved.current) return;
    scopeResolved.current = true;
    try {
      const response = await fetch('/api/theory/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'scope', courseId, lessonId }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && !data.tracked) {
        setTheoryStatus('untracked');
        setTheoryMessage('');
        return;
      }
      if (response.ok && data.tracked) {
        setTheoryStatus('paused');
        setTheoryMessage(
          'Start the Theory Timeclock before studying. Theory time and OJL cannot overlap.',
        );
        return;
      }
      throw new Error('Theory scope could not be verified.');
    } catch {
      // A failed probe must not hide the clock from a learner who needs
      // it: fall back to the pre-scope behavior and let Start resolve
      // applicability against the server.
      setTheoryStatus('paused');
      setTheoryMessage(
        'Start the Theory Timeclock before studying. Theory time and OJL cannot overlap.',
      );
    }
  }, [courseId, lessonId, enabled]);

  useEffect(() => {
    void resolveScope();
  }, [resolveScope]);

  const stopTheorySession = useCallback(async (creditFinal = false) => {
    if (stopRequest.current) return stopRequest.current;
    const sessionId = theorySessionId.current;
    if (!sessionId) return;

    setTheoryStatus('stopping');
    const request = (async () => {
      const response = await fetch('/api/theory/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'stop', sessionId, creditFinal }),
        keepalive: true,
      });
      if (!response.ok) throw new Error('Theory timeclock could not be stopped.');
      theorySessionId.current = null;
      setTheoryStatus('paused');
    })();
    stopRequest.current = request;
    try {
      await request;
    } catch {
      clockRequested.current = false;
      setTheoryStatus('stop_failed');
      throw new Error('Theory timeclock could not stop. Select Stop to retry.');
    } finally {
      stopRequest.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const noteActivity = () => {
      lastActivityAt.current = Date.now();
      if (clockRequested.current && !theorySessionId.current && !document.hidden)
        void startTheorySession();
    };
    const videoActivity = (event: Event) => {
      const video = event.target;
      if (
        clockRequested.current &&
        !document.hidden &&
        video instanceof HTMLVideoElement &&
        !video.paused &&
        !video.seeking
      )
        noteActivity();
    };
    const handleVisibility = () => {
      if (document.hidden && clockRequested.current) {
        void stopTheorySession(true)
          .then(() => setTheoryMessage('Theory tracking paused while this lesson is not visible.'))
          .catch((error: Error) => setTheoryMessage(error.message));
      } else if (!document.hidden) {
        lastActivityAt.current = Date.now();
        if (clockRequested.current) void startTheorySession();
      }
    };
    const activityEvents: (keyof WindowEventMap)[] = [
      'pointerdown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    activityEvents.forEach((event) =>
      window.addEventListener(event, noteActivity, { passive: true }),
    );
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('timeupdate', videoActivity, true);

    const heartbeat = window.setInterval(async () => {
      const sessionId = theorySessionId.current;
      if (!sessionId || document.hidden || !clockRequested.current || stopRequest.current) return;
      if (Date.now() - lastActivityAt.current > 90_000) {
        void stopTheorySession(false)
          .then(() =>
            setTheoryMessage(
              'Theory tracking paused after inactivity. Interact with the lesson to resume.',
            ),
          )
          .catch((error: Error) => setTheoryMessage(error.message));
        return;
      }
      try {
        const response = await fetch('/api/theory/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'heartbeat', sessionId }),
        });
        const data = await response.json().catch(() => ({}));
        if (theorySessionId.current !== sessionId || stopRequest.current || !clockRequested.current)
          return;
        if (!response.ok) throw new Error(data.error);
        if (data.status !== 'active') {
          clockRequested.current = false;
          theorySessionId.current = null;
          setTheoryStatus('paused');
          setTheoryMessage(data.message || 'Theory tracking is paused.');
          return;
        }
        setWeeklyTheorySeconds(Number(data.weeklyActiveSeconds || 0));
        setTheoryMessage('Active lesson time is being recorded for RTI review.');
      } catch {
        if (
          theorySessionId.current === sessionId &&
          clockRequested.current &&
          !stopRequest.current
        ) {
          setTheoryMessage(
            'Theory tracking could not sync. Keep this lesson open to retry, or select Stop.',
          );
        }
      }
    }, 60_000);

    return () => {
      window.clearInterval(heartbeat);
      activityEvents.forEach((event) => window.removeEventListener(event, noteActivity));
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('timeupdate', videoActivity, true);
      void stopTheorySession(true).catch(() => undefined);
    };
  }, [startTheorySession, stopTheorySession, enabled]);
  return {
    theoryStatus,
    theoryMessage,
    weeklyTheorySeconds,
    startClock() {
      if (!enabled || theorySessionId.current) return;
      clockRequested.current = true;
      lastActivityAt.current = Date.now();
      void startTheorySession();
    },
    async stopClock() {
      clockRequested.current = false;
      try {
        await stopTheorySession(true);
        setTheoryStatus('paused');
        setTheoryMessage(
          'Theory timeclock stopped. Recorded active time remains available for RTI review.',
        );
      } catch (error) {
        setTheoryMessage(
          error instanceof Error ? error.message : 'Theory timeclock could not stop. Please retry.',
        );
      }
    },
    async finalize() {
      if (!enabled) return;
      clockRequested.current = false;
      await stopTheorySession(true);
      if (theoryStatus !== 'untracked') {
        setTheoryStatus('paused');
        setTheoryMessage(
          'Theory timeclock stopped. If the lesson needs more study, start the clock again before continuing.',
        );
      }
    },
  };
}
