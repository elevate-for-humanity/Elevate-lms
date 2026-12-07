import { learnerProfileId, type LearnerProgramRecord } from './enrollment-identity';

type TrainingEnrollment = LearnerProgramRecord & { program_slug?: string | null };
const pendingStatus = (status: unknown) => ['pending', 'submitted'].includes(String(status).toLowerCase());
const verifiedStatus = (status: unknown) => ['approved', 'verified', 'complete', 'completed'].includes(String(status).toLowerCase());

function scopedTrainingRows(enrollment: TrainingEnrollment, hours: any[], progress: any[]) {
  const learnerId = learnerProfileId(enrollment);
  if (!learnerId || !enrollment.program_id) return { hours: [], progress: [] };
  const learnerProgress = progress.filter(row =>
    row.apprentice_id === learnerId && row.program_id === enrollment.program_id);
  const progressIds = new Set(learnerProgress.map(row => row.id));
  const linkedHourIds = new Set(learnerProgress.map(row => row.hour_entry_id).filter(Boolean));
  return {
    progress: learnerProgress,
    hours: hours.filter(row => row.user_id === learnerId &&
      (row.program_slug
        ? row.program_slug === enrollment.program_slug
        : progressIds.has(row.progress_entry_id) || linkedHourIds.has(row.id))),
  };
}

/** Count verified clocks once, within the student's assigned program. */
export function verifiedTrainingForEnrollment(enrollment: TrainingEnrollment, hours: any[], progress: any[]) {
  let total = 0;
  let firstDate: string | null = null;
  const mirrored = new Set<string>(), countedHours = new Set<string>(), countedProgress = new Set<string>();
  const add = (amount: unknown, date: unknown) => { const value = Number(amount); if (!Number.isFinite(value) || value <= 0) return; total += value; if (typeof date === 'string' && (!firstDate || date < firstDate)) firstDate = date; };
  const scoped = scopedTrainingRows(enrollment, hours, progress);
  for (const row of scoped.hours) {
    if (!verifiedStatus(row.approval_status || row.status) || countedHours.has(row.id)) continue;
    countedHours.add(row.id); if (row.progress_entry_id) mirrored.add(row.progress_entry_id);
    add(row.accepted_hours ?? row.hours_claimed ?? row.hours, row.work_date);
  }
  for (const row of scoped.progress) {
    if (row.status !== 'verified' || mirrored.has(row.id) || countedProgress.has(row.id) || (row.hour_entry_id && countedHours.has(row.hour_entry_id))) continue;
    countedProgress.add(row.id); add(row.hours_worked, row.work_date);
  }
  return { total, firstDate };
}

/** Keep pending hours distinct from approved hours and count a mirrored submission once. */
export function submittedTrainingHours(enrollment: TrainingEnrollment, hours: any[], progress: any[]) {
  const scoped = scopedTrainingRows(enrollment, hours, progress);
  const verifiedProgress = scoped.progress.filter(row => row.status === 'verified');
  const verifiedProgressIds = new Set(verifiedProgress.map(row => row.id));
  const verifiedHourIds = new Set(verifiedProgress.map(row => row.hour_entry_id).filter(Boolean));
  const ledger = new Map(scoped.hours.map(row => [row.id, row]));
  const mirrored = new Set(scoped.hours.map(row => row.progress_entry_id).filter(Boolean));
  const pendingLedger = [...ledger.values()].filter(row =>
    pendingStatus(row.approval_status || row.status) &&
    !verifiedProgressIds.has(row.progress_entry_id) && !verifiedHourIds.has(row.id));
  const pendingProgress = [...new Map(scoped.progress.map(row => [row.id, row])).values()].filter(row =>
    pendingStatus(row.status) && !mirrored.has(row.id) && !ledger.has(row.hour_entry_id));
  return [
    ...pendingLedger.map(row => row.hours_claimed ?? row.hours),
    ...pendingProgress.map(row => row.hours_worked),
  ].reduce((total, amount) => {
    const hours = Number(amount);
    return Number.isFinite(hours) && hours > 0 ? total + hours : total;
  }, 0);
}
