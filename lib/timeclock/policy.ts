// Apprentice time policy. Theory has NO weekly maximum: Elizabeth removed
// the 10-hour weekly theory cap entirely on Dec 24, 2026. The weekly theory
// target below is a study goal, not a limit. (The OJL ceilings are shop
// clock-in policy, unrelated to coursework pacing.)
export const APPRENTICE_TIME_POLICY = {
  weeklyOjlMaxHours: 40,
  weeklyTheoryTargetHours: 3,
  weeklyCombinedMaxHours: 50,
  outsideGeofenceGraceMinutes: 15,
  heartbeatIntervalMinutes: 2,
  theoryHeartbeatIntervalSeconds: 60,
  theoryInactivityTimeoutSeconds: 90,
} as const;
