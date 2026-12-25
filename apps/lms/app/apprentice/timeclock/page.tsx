'use client';

import { TimeclockAttendanceNotice } from '@/components/timeclock/TimeclockAttendanceNotice';
import { getTimeclockWorkDate } from '@/lib/timeclock/work-date';
import { formatHours } from '@/lib/apprenticeship/hours-summary';
import { offlineQueue } from '@/lib/pwa/offline-queue';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Clock,
  MapPin,
  AlertTriangle,
  Coffee,
  LogOut,
  Loader2,
  ArrowLeft,
  RefreshCw,
  History,
  XCircle,
  ChevronRight,
} from 'lucide-react';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';

const HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const LOCATION_TIMEOUT_MS = 10000;
const MAX_ACCURACY_M = 50;

interface TimeclockContext {
  apprenticeId: string;
  userId: string;
  programId: string;
  programName: string;
  partnerId: string | null;
  defaultSiteId: string | null;
  allowedSites: { id: string; name: string; lat: number; lng: number; radius_m: number }[];
  hoursCompleted: number;
  hoursRequired: number;
  weeklyOjlHours: number;
  weeklyTheoryRecordedHours: number;
  weeklyTheoryVerifiedHours: number;
  weeklyOjlMaxHours: number;
  weeklyTheoryTargetHours: number;
  weeklyTheoryMaxHours: number;
  weeklyCombinedMaxHours: number;
  outsideGeofenceGraceMinutes: number;
  canClock: boolean;
  courseStartAlert?: {
    courseId: string;
    courseTitle: string;
    courseHref: string;
    totalLessons: number;
    graduation?: {
      theoryHoursOutstanding: number;
      termHoursRemaining: number;
      termHoursRequired: number;
    } | null;
  } | null;
  previewing?: boolean;
  configurationMessage?: string | null;
  activeShift: {
    entryId: string;
    clockInAt: string;
    lunchStartAt: string | null;
    lunchEndAt: string | null;
    siteId: string;
  } | null;
}

interface ShiftState {
  entryId: string | null;
  clockInAt: string | null;
  lunchStartAt: string | null;
  lunchEndAt: string | null;
  clockOutAt: string | null;
}

interface LocationState {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  error: string | null;
  loading: boolean;
}

interface GeofenceState {
  withinGeofence: boolean | null;
  distance: number | null;
  lastCheck: string | null;
}

export default function TimeclockPage() {
  const router = useRouter();
  const heartbeatRef = useRef<NodeJS.Timeout | null>(null);

  // Context from API (replaces placeholder IDs)
  const [context, setContext] = useState<TimeclockContext | null>(null);
  const [contextLoading, setContextLoading] = useState(true);
  const [contextError, setContextError] = useState<string | null>(null);

  // Selected site (from allowedSites)
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);

  const [shift, setShift] = useState<ShiftState>({
    entryId: null,
    clockInAt: null,
    lunchStartAt: null,
    lunchEndAt: null,
    clockOutAt: null,
  });

  const [location, setLocation] = useState<LocationState>({
    lat: null,
    lng: null,
    accuracy: null,
    error: null,
    loading: false,
  });

  const [geofence, setGeofence] = useState<GeofenceState>({
    withinGeofence: null,
    distance: null,
    lastCheck: null,
  });

  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Recent shift history
  const [recentShifts, setRecentShifts] = useState<
    {
      id: string;
      work_date: string;
      clock_in_at: string | null;
      clock_out_at: string | null;
      hours_worked: number | null;
      status: string | null;
      auto_clocked_out: boolean | null;
    }[]
  >([]);
  const [refreshCount, setRefreshCount] = useState(0);

  // Fetch timeclock context on mount
  useEffect(() => {
    let cancelled = false;
    async function fetchContext() {
      try {
        const response = await fetch('/api/timeclock/context', { cache: 'no-store' });
        const data = await response.json();

        if (cancelled) return;
        if (!response.ok) {
          if (data.code === 'NO_APPRENTICESHIP') {
            setContextError(
              'You do not have an active apprenticeship. Please contact your program coordinator.',
            );
          } else if (response.status === 401) {
            router.push('/login?redirect=/apprentice/timeclock');
            return;
          } else {
            setContextError(data.error || 'Failed to load timeclock');
          }
          return;
        }

        setContextError(null);
        setContext(data);
        setRecentShifts(data.recentShifts || []);
        setSelectedSiteId(data.activeShift?.siteId || data.defaultSiteId);

        if (data.activeShift) {
          setShift({
            entryId: data.activeShift.entryId,
            clockInAt: data.activeShift.clockInAt,
            lunchStartAt: data.activeShift.lunchStartAt,
            lunchEndAt: data.activeShift.lunchEndAt,
            clockOutAt: null,
          });
        } else {
          const today = data.recentShifts?.find((row: { work_date: string }) => row.work_date === getTimeclockWorkDate());
          setShift({ entryId: today?.id || null, clockInAt: today?.clock_in_at || null,
            lunchStartAt: today?.lunch_start_at || null, lunchEndAt: today?.lunch_end_at || null,
            clockOutAt: today?.clock_out_at || null });
        }
      } catch (err) {
        if (!cancelled) setContextError('Failed to connect to server');
      } finally {
        if (!cancelled) setContextLoading(false);
      }
    }

    void fetchContext();
    return () => { cancelled = true; };
  }, [router, refreshCount]);

  // Get current location
  const getLocation = useCallback((): Promise<GeolocationPosition> => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        const message = 'This browser does not provide location. Open the clock in a browser with location access.';
        setLocation({ lat: null, lng: null, accuracy: null, error: message, loading: false });
        reject(new Error(message));
        return;
      }

      setLocation((prev) => ({ ...prev, loading: true, error: null }));

      navigator.geolocation.getCurrentPosition(
        (position) => {
          setLocation({
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy,
            error: null,
            loading: false,
          });
          resolve(position);
        },
        (err) => {
          const errorMsg =
            err.code === 1
              ? 'Allow Location for this LMS site in your browser settings and turn on device location. Then retry your clock action.'
              : err.code === 2
                ? 'Location unavailable. Please try again.'
                : 'Location request timed out.';
          setLocation({ lat: null, lng: null, accuracy: null, error: errorMsg, loading: false });
          reject(new Error(errorMsg));
        },
        {
          enableHighAccuracy: true,
          timeout: LOCATION_TIMEOUT_MS,
          maximumAge: 0,
        },
      );
    });
  }, []);

  // Send heartbeat
  const sendHeartbeat = useCallback(async () => {
    if (!shift.entryId || context?.previewing || shift.clockOutAt) return;

    try {
      const position = await getLocation();

      const response = await fetch('/api/timeclock/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entry_id: shift.entryId,
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy_m: position.coords.accuracy,
        }),
      });

      const data = await response.json();

      if (response.ok) {
        if (data.clock_out_at) {
          setShift((previous) => ({ ...previous, clockOutAt: data.clock_out_at }));
          setRefreshCount(n => n + 1);
        }
        setGeofence({
          withinGeofence: data.within_geofence,
          distance: data.distance_m,
          lastCheck: new Date().toISOString(),
        });
      }
    } catch (err) {
      logger.error(
        'Heartbeat failed',
        normalizeError(err, 'Heartbeat failed'),
        getErrorContext(err),
      );
    }
  }, [shift.entryId, shift.clockOutAt, context?.previewing, getLocation]);

  // Start heartbeat polling
  const startHeartbeat = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
    }

    // Send immediately
    sendHeartbeat();

    // Then poll every 2 minutes
    heartbeatRef.current = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
  }, [sendHeartbeat]);

  // Stop heartbeat polling
  const stopHeartbeat = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => stopHeartbeat();
  }, [stopHeartbeat]);

  // Start or restore heartbeat whenever an open shift exists. This is critical
  // after a page refresh/PWA restart: context restores the shift asynchronously,
  // so the clock must not rely only on the original clock-in click to start polling.
  useEffect(() => {
    if (shift.entryId && shift.clockInAt && !shift.clockOutAt) {
      startHeartbeat();
      return () => stopHeartbeat();
    }
    stopHeartbeat();
    return undefined;
  }, [shift.entryId, shift.clockInAt, shift.clockOutAt, startHeartbeat, stopHeartbeat]);

  // Resume heartbeat on visibility change
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && shift.entryId && !shift.clockOutAt) {
        sendHeartbeat();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [shift.entryId, shift.clockOutAt, sendHeartbeat]);

  // Reconnect only this learner's attempts. The server records these for staff
  // review and never converts a delayed request into a live punch.
  useEffect(() => {
    if (!context?.apprenticeId || context.previewing) return;
    let mounted = true;
    const sync = async () => {
      try {
        const { synced } = await offlineQueue.sync(context.apprenticeId);
        if (mounted && synced) setError('Your saved clock attempt was sent for attendance review. Check your shift before trying again.');
      } catch (err) {
        logger.warn('[Timeclock] Saved attempts could not be checked', normalizeError(err, 'Offline storage unavailable'));
      }
    };
    void sync();
    window.addEventListener('online', sync);
    return () => { mounted = false; window.removeEventListener('online', sync); };
  }, [context]);

  // Timeclock action handler
  const handleAction = async (action: 'clock_in' | 'lunch_start' | 'lunch_end' | 'clock_out') => {
    if (!context || context.previewing) return;

    setActionLoading(action);
    setError(null);

    try {
      // getLocation displays the specific device error. Do not queue a punch
      // unless this attempt actually captured an accurate location.
      const position = await getLocation().catch(() => null);
      if (!position) return;

      if (!Number.isFinite(position.coords.accuracy) || position.coords.accuracy < 0 || position.coords.accuracy > MAX_ACCURACY_M) {
        setError(
          `GPS accuracy too low (${Math.round(position.coords.accuracy)}m). Please wait for better signal.`,
        );
        setActionLoading(null);
        return;
      }

      // Require site selection for clock-in
      if (action === 'clock_in' && !selectedSiteId) {
        setError('Please select a work site before clocking in.');
        setActionLoading(null);
        return;
      }

      const payload = {
        action,
        apprentice_id: context.apprenticeId,
        program_id: context.programId,
        site_id: selectedSiteId,
        progress_entry_id: shift.entryId,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy_m: position.coords.accuracy,
      };
      const attemptedAt = Date.now();
      let response: Response;
      try {
        response = await fetch('/api/timeclock/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch {
        await offlineQueue.add({
          url: '/api/timeclock/action',
          method: 'POST',
          body: JSON.stringify({ ...payload, offline_submission: true, client_recorded_at: new Date(attemptedAt).toISOString() }),
          timestamp: attemptedAt,
          type: 'hours',
        });
        setError('The server could not confirm this punch. Your attempt is saved on this device for staff review. Reopen the clock here when connected.');
        return;
      }

      const data = await response.json();

      if (!response.ok) {
        setError(data.message || data.error || 'Action failed');
        setActionLoading(null);
        return;
      }

      if (data.success !== true || data.action !== action) throw new Error('Unconfirmed action');
      setRefreshCount(n => n + 1);
      // Update shift state based on action
      switch (action) {
        case 'clock_in':
          setShift({
            entryId: data.progress_entry_id,
            clockInAt: data.clock_in_at,
            lunchStartAt: null,
            lunchEndAt: null,
            clockOutAt: null,
          });
          break;

        case 'lunch_start':
          setShift((prev) => ({ ...prev, lunchStartAt: data.lunch_start_at }));
          break;

        case 'lunch_end':
          setShift((prev) => ({ ...prev, lunchEndAt: data.lunch_end_at }));
          break;

        case 'clock_out':
          setShift((prev) => ({ ...prev, clockOutAt: data.clock_out_at }));
          stopHeartbeat();
          break;
      }
    } catch {
      setError('The clock could not confirm this action. Refresh to check your shift. If the time is missing, report it to your supervisor.');
    } finally {
      setActionLoading(null);
    }
  };

  const isClockedIn = shift.clockInAt && !shift.clockOutAt;
  const isOnLunch = shift.lunchStartAt && !shift.lunchEndAt;

  // Loading state
  if (contextLoading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin text-brand-blue-600 mx-auto mb-4" />
          <p className="text-slate-700">Loading timeclock...</p>
        </div>
      </div>
    );
  }

  // Error state
  if (contextError || !context) {
    return (
      <div className="min-h-screen bg-white py-8">
        <div className="max-w-md mx-auto px-4">
          <Link
            href="/apprentice"
            className="inline-flex items-center text-slate-700 hover:text-slate-900 mb-6"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Dashboard
          </Link>
          <div className="bg-white rounded-xl shadow-lg p-6">
            <div className="text-center">
              <AlertTriangle className="w-12 h-12 text-brand-red-500 mx-auto mb-4" />
              <h2 className="text-xl font-bold text-slate-900 mb-2">Cannot Access Timeclock</h2>
              <p className="text-slate-700 mb-4">
                {contextError || 'Unable to load timeclock context'}
              </p>
              <button
                onClick={() => window.location.reload()}
                className="inline-flex items-center px-4 py-2 bg-brand-blue-600 text-white rounded-lg hover:bg-brand-blue-700"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                Try Again
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white py-8">
      <div className="max-w-md mx-auto px-4">
        {/* Nav strip */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/apprentice"
            className="inline-flex items-center text-slate-700 hover:text-slate-900"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            Dashboard
          </Link>
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <Link
              href="/apprentice/timeclock/history"
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-lg transition"
            >
              Shift Log
            </Link>
            <Link
              href="/apprentice/hours"
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-lg transition"
            >
              Hours
            </Link>
            <Link
              href="/apprentice/competencies"
              className="px-3 py-1.5 bg-brand-blue-50 hover:bg-brand-blue-100 text-brand-blue-700 rounded-lg font-medium transition"
            >
              + Competency
            </Link>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-lg p-6">
          <h1 className="text-2xl font-bold text-slate-900 mb-2 flex items-center">
            <Clock className="w-6 h-6 mr-2 text-brand-blue-600" />
            Timeclock
          </h1>
          <p className="text-sm text-slate-700 mb-6">{context.programName}</p>

          <div className="mb-6 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
            <div className="flex gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
              <div>
                <p className="font-black text-amber-950">Clock out before leaving the shop</p>
                <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
                  Clock in only after arriving inside the approved site radius. If you leave the
                  geofence for {context.outsideGeofenceGraceMinutes} continuous minutes, the system
                  may clock you out and no later time is accepted.
                </p>
                <Link
                  href="/apprentice/policies/timeclock"
                  className="mt-2 inline-flex text-sm font-black text-amber-950 underline"
                >
                  Read and sign the complete clocking policy
                </Link>
              </div>
            </div>
          </div>

          {context.courseStartAlert ? (
            <div className="mb-6 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
              <div className="flex gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-800" />
                <div>
                  {context.courseStartAlert.graduation ? (
                    <>
                      <p className="font-black text-amber-950">
                        Complete your theory before you graduate
                      </p>
                      <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
                        You are close to finishing your apprenticeship —{' '}
                        {context.courseStartAlert.graduation.termHoursRemaining} hours left of
                        your {context.courseStartAlert.graduation.termHoursRequired}-hour term —
                        but your theory is not done. You still have{' '}
                        {context.courseStartAlert.graduation.theoryHoursOutstanding} theory (RTI)
                        hours outstanding, and you must complete the theory lessons and your
                        workbook in {context.courseStartAlert.courseTitle} before you can
                        graduate. Start your theory now.
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-black text-amber-950">
                        Start your new course — theory lessons are mandatory
                      </p>
                      <p className="mt-1 text-sm font-semibold leading-6 text-amber-900">
                        Your course has been updated to {context.courseStartAlert.courseTitle}.
                        You have not started any of its {context.courseStartAlert.totalLessons}{' '}
                        theory lessons yet. Starting your theory lessons is mandatory — begin now
                        and keep working through them alongside your shop hours.
                      </p>
                    </>
                  )}
                  <Link
                    href={context.courseStartAlert.courseHref}
                    className="mt-2 inline-flex text-sm font-black text-amber-950 underline"
                  >
                    Start your theory lessons
                  </Link>
                </div>
              </div>
            </div>
          ) : null}

          <TimeclockAttendanceNotice />

          {/* Hours Progress */}
          <div className="mb-6 p-3 bg-brand-blue-50 rounded-lg">
            <div className="flex justify-between text-sm mb-1">
              <span className="text-brand-blue-700 font-medium">Hours Progress</span>
              <span className="text-brand-blue-700">
                {formatHours(context.hoursCompleted)} / {formatHours(context.hoursRequired)}
              </span>
            </div>
            <div className="w-full bg-brand-blue-200 rounded-full h-2">
              <div
                className="h-2 rounded-full bg-brand-blue-600 transition-all"
                style={{
                  width: `${context.hoursRequired > 0 ? Math.min(100, (context.hoursCompleted / context.hoursRequired) * 100) : 0}%`,
                }}
              />
            </div>
          </div>

          {/* Weekly limits and attendance rules */}
          <section
            className="mb-6 rounded-lg border border-brand-blue-200 bg-brand-blue-50 p-4"
            aria-labelledby="timeclock-rules-heading"
          >
            <h2 id="timeclock-rules-heading" className="font-bold text-slate-900">
              Weekly hours and timeclock rules
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-md bg-white p-3">
                <p className="font-semibold text-slate-900">OJL this week</p>
                <p className="text-brand-blue-700">
                  {formatHours(context.weeklyOjlHours)} / {formatHours(context.weeklyOjlMaxHours)} hours
                </p>
              </div>
              <div className="rounded-md bg-white p-3">
                <p className="font-semibold text-slate-900">Recorded theory</p>
                <p className="text-brand-blue-700">
                  {formatHours(context.weeklyTheoryRecordedHours)} / {formatHours(context.weeklyTheoryMaxHours)} hours
                </p>
              </div>
              <div className="rounded-md bg-white p-3">
                <p className="font-semibold text-slate-900">Verified RTI</p>
                <p className="text-brand-blue-700">{formatHours(context.weeklyTheoryVerifiedHours)} hours</p>
              </div>
            </div>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-800">
              <li>Do not exceed {context.weeklyOjlMaxHours} OJL/work hours in one week.</li>
              <li>
                Complete at least {context.weeklyTheoryTargetHours} theory hours weekly; no more
                than {context.weeklyTheoryMaxHours} may be credited.
              </li>
              <li>
                Combined OJL and theory may not exceed {context.weeklyCombinedMaxHours} hours per
                week.
              </li>
              <li>
                Theory and workplace hours cannot overlap. Clock out before starting an online
                lesson.
              </li>
              <li>Clock in and out only at your approved Host Shop with location enabled.</li>
              <li>
                Leaving the geofence continuously for {context.outsideGeofenceGraceMinutes} minutes
                automatically clocks you out.
              </li>
              <li>
                Login alone does not earn theory credit. Active lesson time is recorded
                automatically, then reviewed before it becomes verified RTI.
              </li>
            </ul>
          </section>

          {/* Site Selection (only show if not clocked in and has multiple sites) */}
          {!isClockedIn && context.allowedSites.length > 0 && (
            <div className="mb-6">
              <label className="block text-sm font-medium text-slate-900 mb-2">Work Site</label>
              {context.allowedSites.length === 1 ? (
                <div className="p-3 bg-white rounded-lg text-sm text-slate-900">
                  {context.allowedSites[0].name}
                </div>
              ) : (
                <select
                  value={selectedSiteId || ''}
                  onChange={(e) => setSelectedSiteId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-brand-blue-500"
                >
                  <option value="">Select a site...</option>
                  {context.allowedSites.map((site) => (
                    <option key={site.id} value={site.id}>
                      {site.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {/* No site assigned warning */}
          {!isClockedIn && context.allowedSites.length === 0 && (
            <div className="mb-6 p-4 bg-yellow-50 rounded-lg">
              <div className="flex items-center">
                <AlertTriangle className="w-5 h-5 mr-2 text-yellow-600" />
                <span className="text-sm text-yellow-700">
                  {context.configurationMessage ||
                    'No verified work site is assigned. Please contact your program coordinator.'}
                </span>
              </div>
            </div>
          )}

          {/* Eligibility warning (read-only preview or other clock-in blockers;
              identity verification is not one — owner policy, Dec 7, 2026) */}
          {!isClockedIn && context.allowedSites.length > 0 && !context.canClock && (
            <div className="mb-6 rounded-lg bg-yellow-50 p-4">
              <div className="flex items-start">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-yellow-600" />
                <div className="ml-2">
                  <p className="text-sm text-yellow-800">
                    {context.configurationMessage || 'Clock-in is not available for this account.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Location Status */}
          <div className="mb-6 p-4 bg-white rounded-lg">
            <div className="flex items-center justify-between">
              <div className="flex items-center">
                <MapPin
                  className={`w-5 h-5 mr-2 ${location.error ? 'text-brand-red-500' : 'text-brand-green-500'}`}
                />
                <span className="text-sm font-medium">
                  {location.loading
                    ? 'Getting location...'
                    : location.error
                      ? 'Location error'
                      : location.lat
                        ? `${location.lat.toFixed(4)}, ${location.lng?.toFixed(4)}`
                        : 'Location not available'}
                </span>
              </div>
              {location.accuracy && (
                <span
                  className={`text-xs px-2 py-1 rounded ${
                    location.accuracy <= MAX_ACCURACY_M
                      ? 'bg-brand-green-100 text-brand-green-700'
                      : 'bg-yellow-100 text-yellow-700'
                  }`}
                >
                  ±{Math.round(location.accuracy)}m
                </span>
              )}
            </div>
            {location.error && <p role="alert" className="text-sm text-brand-red-600 mt-2">{location.error}</p>}
          </div>

          {/* Geofence Status */}
          {geofence.withinGeofence !== null && (
            <div
              className={`mb-6 p-4 rounded-lg ${
                geofence.withinGeofence ? 'bg-brand-green-50' : 'bg-brand-red-50'
              }`}
            >
              <div className="flex items-center">
                {geofence.withinGeofence ? (
                  <span className="text-slate-500 flex-shrink-0">•</span>
                ) : (
                  <AlertTriangle className="w-5 h-5 mr-2 text-brand-red-600" />
                )}
                <span
                  className={`text-sm font-medium ${
                    geofence.withinGeofence ? 'text-brand-green-700' : 'text-brand-red-700'
                  }`}
                >
                  {geofence.withinGeofence ? 'Within work site' : 'Outside work site'}
                  {geofence.distance && ` (${Math.round(geofence.distance)}m away)`}
                </span>
              </div>
            </div>
          )}

          {/* Error Display */}
          {error && (
            <div className="mb-6 p-4 bg-brand-red-50 rounded-lg">
              <div className="flex items-center">
                <AlertTriangle className="w-5 h-5 mr-2 text-brand-red-600" />
                <span role="alert" className="text-sm text-brand-red-700">{error}</span>
              </div>
            </div>
          )}

          {/* Shift Status */}
          {isClockedIn && (
            <div className="mb-6 p-4 bg-brand-blue-50 rounded-lg">
              <p className="text-sm text-brand-blue-700">
                <strong>Clocked in:</strong> {new Date(shift.clockInAt!).toLocaleTimeString()}
              </p>
              {shift.lunchStartAt && (
                <p className="text-sm text-brand-blue-700 mt-1">
                  <strong>Lunch started:</strong>{' '}
                  {new Date(shift.lunchStartAt).toLocaleTimeString()}
                </p>
              )}
              {shift.lunchEndAt && (
                <p className="text-sm text-brand-blue-700 mt-1">
                  <strong>Lunch ended:</strong> {new Date(shift.lunchEndAt).toLocaleTimeString()}
                </p>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="space-y-3">
            {!isClockedIn ? (
              <button
                onClick={() => handleAction('clock_in')}
                disabled={
                  actionLoading !== null || location.loading || !selectedSiteId || !context.canClock || Boolean(shift.clockOutAt)
                }
                className="w-full flex items-center justify-center px-6 py-4 bg-brand-green-600 hover:bg-brand-green-700 disabled:bg-slate-400 text-white font-bold rounded-lg transition-colors"
              >
                {actionLoading === 'clock_in' ? (
                  <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                ) : (
                  <Clock className="w-5 h-5 mr-2" />
                )}
                Clock In
              </button>
            ) : (
              <>
                {!isOnLunch && !shift.lunchEndAt && (
                  <button
                    onClick={() => handleAction('lunch_start')}
                    disabled={actionLoading !== null || context.previewing}
                    className="w-full flex items-center justify-center px-6 py-3 bg-yellow-500 hover:bg-yellow-600 disabled:bg-slate-400 text-white font-semibold rounded-lg transition-colors"
                  >
                    {actionLoading === 'lunch_start' ? (
                      <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                    ) : (
                      <Coffee className="w-5 h-5 mr-2" />
                    )}
                    Start Lunch
                  </button>
                )}

                {isOnLunch && (
                  <button
                    onClick={() => handleAction('lunch_end')}
                    disabled={actionLoading !== null || context.previewing}
                    className="w-full flex items-center justify-center px-6 py-3 bg-yellow-500 hover:bg-yellow-600 disabled:bg-slate-400 text-white font-semibold rounded-lg transition-colors"
                  >
                    {actionLoading === 'lunch_end' ? (
                      <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                    ) : (
                      <Coffee className="w-5 h-5 mr-2" />
                    )}
                    End Lunch
                  </button>
                )}

                <button
                  onClick={() => handleAction('clock_out')}
                  disabled={actionLoading !== null || isOnLunch || context.previewing}
                  className="w-full flex items-center justify-center px-6 py-4 bg-brand-red-600 hover:bg-brand-red-700 disabled:bg-slate-400 text-white font-bold rounded-lg transition-colors"
                >
                  {actionLoading === 'clock_out' ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : (
                    <LogOut className="w-5 h-5 mr-2" />
                  )}
                  Clock Out
                </button>
              </>
            )}
          </div>

          {/* Shift Complete */}
          {/* RECENT SHIFT LOG */}
          <div className="mt-8">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <History className="w-4 h-4 text-brand-blue-500" />
                Recent Shifts
              </h2>
              <Link
                href="/apprentice/timeclock/history"
                className="text-xs text-brand-blue-600 hover:underline flex items-center gap-0.5"
              >
                View all <ChevronRight className="w-3 h-3" />
              </Link>
            </div>

            {contextLoading ? (
              <div className="flex items-center justify-center py-6 text-slate-700">
                <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading…
              </div>
            ) : recentShifts.length === 0 ? (
              <p className="text-sm text-slate-700 text-center py-6">No shifts recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {recentShifts.map((s) => {
                  const hrs = s.hours_worked ?? 0;
                  const isToday = s.work_date === getTimeclockWorkDate();
                  return (
                    <div
                      key={s.id}
                      className="flex items-center justify-between p-3 bg-slate-50 rounded-lg text-sm"
                    >
                      <div className="flex items-center gap-2">
                        {s.auto_clocked_out ? (
                          <XCircle className="w-4 h-4 text-amber-500 flex-shrink-0" />
                        ) : s.clock_out_at ? (
                          <span
                            className="w-4 h-4 rounded-full bg-brand-green-500 inline-block flex-shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Clock className="w-4 h-4 text-brand-blue-500 flex-shrink-0 animate-pulse" />
                        )}
                        <div>
                          <p className="font-medium text-slate-900">
                            {isToday
                              ? 'Today'
                              : new Date(s.work_date + 'T12:00:00').toLocaleDateString('en-US', {
                                  weekday: 'short',
                                  month: 'short',
                                  day: 'numeric',
                                })}
                          </p>
                          <p className="text-xs text-slate-700">
                            {s.clock_in_at
                              ? new Date(s.clock_in_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                            {' → '}
                            {s.clock_out_at
                              ? new Date(s.clock_out_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : s.clock_in_at
                                ? (isToday ? 'Active' : 'Clock-out missing')
                                : '—'}
                            {s.auto_clocked_out && ' (auto)'}
                          </p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold text-slate-900">{Number(hrs).toFixed(1)}h</p>
                        <p
                          className={`text-xs capitalize ${
                            s.status === 'approved'
                              ? 'text-brand-green-600'
                              : s.status === 'rejected'
                                ? 'text-brand-red-600'
                                : 'text-slate-700'
                          }`}
                        >
                          {s.status ?? 'pending'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {shift.clockOutAt && (
            <div className="mt-6 p-4 bg-brand-green-50 rounded-lg">
              <div className="flex items-center">
                <span className="text-slate-500 flex-shrink-0">•</span>
                <span className="text-sm font-medium text-brand-green-700">
                  Shift complete! Clocked out at {new Date(shift.clockOutAt).toLocaleTimeString()}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
