/**
 * Crew dissent law for the PARIS verdict fold (owner ruling, Dec 28,
 * 2026, after the fold's dissent loop was proven in production):
 *
 *  1. A BLOCKING verdict that names no blocker is NOT a signed dissent
 *     and cannot hold the fold. The lane's own spec requires "BLOCKING
 *     with the specific unresolved issue / the specific blocker"; a
 *     bare verdict line is an unsigned stop, answered by re-asking the
 *     lane to name its blocker — a bounded number of times.
 *  2. A signed dissent (BLOCKING with the blocker named) sends the work
 *     back to the PLANNER as a corrective instruction. The candidate
 *     must be able to CHANGE in response; re-asking the dissenting
 *     lane to re-vote on an unchanged candidate with its own prior
 *     verdict as the only new input is not a round — it looped 14
 *     rounds on one repair (37102c30) and starved the whole line.
 *  3. Rounds on an unchanged candidate are BOUNDED — per candidate
 *     head and in total — and the bound ends in a named terminal
 *     disposition (PARIS_CREW_DISSENT_UNRESOLVED /
 *     PARIS_CREW_BLOCKING_UNSPECIFIED), never an infinite reopen.
 *
 * This module is the pure law: verdict-content reading, the dissent
 * decision, and the dissent state machine. code-repair.ts performs the
 * durable writes; repair-phase-worker.ts drives them.
 */

export const PARIS_CREW_DISSENT_MAX_ROUNDS_PER_HEAD = 2;
export const PARIS_CREW_DISSENT_MAX_TOTAL_ROUNDS = 6;
export const PARIS_CREW_UNNAMED_REASK_MAX = 2;
export const PARIS_CREW_DISSENT_UNRESOLVED = 'PARIS_CREW_DISSENT_UNRESOLVED';
export const PARIS_CREW_BLOCKING_UNSPECIFIED = 'PARIS_CREW_BLOCKING_UNSPECIFIED';

const VERDICT_PATTERN = /\b(RULES|ACCEPTANCE|LANDING)\s+(CLEAR|BLOCKING)\b/;

/** The same result head parisCrewVerdictOf reads the verdict line
 * from (first 1200 chars of stringified result_json + tool_output), so
 * the blocker is read from exactly the text the verdict was read from. */
export function crewTaskResultHead(task) {
  return [typeof task?.result_json === 'string' ? task.result_json : JSON.stringify(task?.result_json ?? ''), String(task?.tool_output ?? '')].join(' ').slice(0, 1200);
}

const BLOCKER_FIELDS = ['blocker', 'blockers', 'unresolvedIssue', 'unresolved_issue', 'blockingReason', 'blocking_issue', 'issue', 'issues', 'reason', 'explanation', 'detail', 'details'];

/** Strip the JSON boilerplate of a bare verdict form
 * ({"verdict":"ACCEPTANCE BLOCKING","readyToMerge":false,...}) so only
 * substantive prose can count as a named blocker. */
function substantiveRemainder(text) {
  const cleaned = String(text ?? '')
    .replace(/"(?:verdict|readyToMerge|testsVerified|deploymentVerified|ok|status|tool|provider|message|payload|error)"/g, ' ')
    .replace(/\b(?:true|false|null)\b/g, ' ')
    .replace(/[{}[\]",:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 12 && /[a-z]/i.test(cleaned) ? cleaned.slice(0, 600) : null;
}

function messageRemainder(message, verdictLine) {
  if (typeof message !== 'string' || !verdictLine || !message.includes(verdictLine)) return null;
  const after = message.slice(message.indexOf(verdictLine) + verdictLine.length);
  const body = after.replace(/^\s*[:\-—]?\s*/, '');
  return substantiveRemainder(body);
}

/**
 * The blocker text a BLOCKING verdict carries, or null when it names
 * none. Sources, in order: an explicit blocker/issue field on the
 * result (or its payload); the report text after the verdict line in
 * the lane's message; the result head after the verdict line with the
 * bare-form boilerplate stripped. The production bare form
 * {verdict, readyToMerge:false, testsVerified:false,
 * deploymentVerified:false} yields null — it names no blocker.
 */
export function crewBlockerText(task) {
  const head = crewTaskResultHead(task);
  const match = head.match(VERDICT_PATTERN);
  if (!match || match[2] !== 'BLOCKING') return null;
  const result = task?.result_json;
  if (result && typeof result === 'object') {
    for (const holder of [result, result.payload]) {
      if (!holder || typeof holder !== 'object') continue;
      for (const key of BLOCKER_FIELDS) {
        const value = holder[key];
        const text = Array.isArray(value) ? value.filter((v) => typeof v === 'string').join('; ') : (typeof value === 'string' ? value : '');
        if (text.trim().length >= 8) return text.trim().slice(0, 600);
      }
    }
    const fromMessage = messageRemainder(result.message, match[0]) ?? messageRemainder(result.payload?.message, match[0]);
    if (fromMessage) return fromMessage;
  }
  return substantiveRemainder(head.slice(match.index + match[0].length));
}

export function emptyCrewDissentState() {
  return { head: null, roundsForHead: 0, totalRounds: 0, unnamed: {}, history: [], awaitingRejudge: false, rejudgeFor: null };
}

export function normalizeCrewDissentState(raw) {
  const state = emptyCrewDissentState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return state;
  if (typeof raw.head === 'string') state.head = raw.head;
  if (Number.isSafeInteger(raw.roundsForHead) && raw.roundsForHead >= 0) state.roundsForHead = raw.roundsForHead;
  if (Number.isSafeInteger(raw.totalRounds) && raw.totalRounds >= 0) state.totalRounds = raw.totalRounds;
  if (raw.unnamed && typeof raw.unnamed === 'object' && !Array.isArray(raw.unnamed)) state.unnamed = raw.unnamed;
  if (Array.isArray(raw.history)) state.history = raw.history.slice(-24);
  state.awaitingRejudge = raw.awaitingRejudge === true;
  if (typeof raw.rejudgeFor === 'string') state.rejudgeFor = raw.rejudgeFor;
  return state;
}

function unnamedCount(state, lane, head) {
  const record = state.unnamed?.[lane];
  return record && record.head === head && Number.isSafeInteger(record.count) ? record.count : 0;
}

const publicDissent = (piece) => ({ lane: piece.lane, verdictLine: piece.verdictLine ?? null, blocker: piece.blocker ?? null, taskId: piece.taskId ?? null });

/**
 * The fold's decision for one convergence read. `pieces` are the
 * convergence pieces from readParisCrewConvergence (each carrying
 * signed / dissented / unsignedBlocking); `state` is the recorded
 * verification.crewDissent; `candidateSha` is the candidate head the
 * pieces judged. Pure: the caller performs the returned action's
 * durable writes and records the state transition.
 */
export function crewDissentDecision({ pieces, state, candidateSha }) {
  const current = normalizeCrewDissentState(state);
  const list = Array.isArray(pieces) ? pieces : [];
  // A piece is still working only while its task sits in a NON-terminal
  // state. A task that ended blocked / failed / cancelled produced no
  // verdict at all (the crew-task executor parks it, e.g.
  // PARIS_CREW_REVIEW_VERDICT_REQUIRED): that is an unsigned stop of
  // exactly the species the Dec 28, 2026 ruling re-asks by name — it is
  // not a lane still working, and reading it as one wedged the repair
  // in a silent 'wait' until its execution lease died (first observed
  // Dec 29, 2026: repair 71196e5a, ELLIE's piece blocked without a
  // verdict; no reopen was ever enqueued and no dissent state was ever
  // stamped, so every later drive repeated the same wait).
  const TERMINAL = ['completed', 'blocked', 'failed', 'cancelled'];
  if (!list.length || list.some((p) => !TERMINAL.includes(p.status))) return { action: 'wait' };
  const unsigned = list.filter((p) => p.unsignedBlocking || p.status !== 'completed');
  if (unsigned.length) {
    const exhausted = unsigned.filter((p) => unnamedCount(current, p.lane, candidateSha) >= PARIS_CREW_UNNAMED_REASK_MAX);
    if (exhausted.length) {
      return { action: 'settle-unspecified', code: PARIS_CREW_BLOCKING_UNSPECIFIED, lanes: exhausted.map((p) => p.lane) };
    }
    return { action: 'reask-unnamed', lanes: unsigned.map((p) => ({ lane: p.lane, taskId: p.taskId ?? null })) };
  }
  const dissents = list.filter((p) => p.dissented);
  if (!dissents.length) return { action: 'wait' };
  const roundsForHead = current.head === candidateSha ? current.roundsForHead : 0;
  if (roundsForHead >= PARIS_CREW_DISSENT_MAX_ROUNDS_PER_HEAD || current.totalRounds >= PARIS_CREW_DISSENT_MAX_TOTAL_ROUNDS) {
    return { action: 'settle-unresolved', code: PARIS_CREW_DISSENT_UNRESOLVED, dissents: dissents.map(publicDissent), roundsForHead, totalRounds: current.totalRounds };
  }
  return { action: 'reengage-planner', dissents: dissents.map(publicDissent), roundsForHead, totalRounds: current.totalRounds };
}

/** Advance the recorded dissent state for one performed action. */
export function advanceCrewDissentState(state, event, now = new Date().toISOString()) {
  const next = normalizeCrewDissentState(state);
  if (event?.type === 'reask-unnamed') {
    const count = unnamedCount(next, event.lane, event.head) + 1;
    next.unnamed = { ...next.unnamed, [event.lane]: { head: event.head ?? null, count } };
    next.history = [...next.history, { at: now, action: 'reask-unnamed', lane: event.lane, head: event.head ?? null, count }].slice(-24);
  } else if (event?.type === 'planner-reengaged') {
    next.roundsForHead = next.head === event.head ? next.roundsForHead + 1 : 1;
    next.totalRounds += 1;
    next.head = event.head ?? null;
    next.awaitingRejudge = true;
    next.history = [...next.history, { at: now, action: 'planner-reengaged', head: event.head ?? null, dissents: event.dissents ?? [] }].slice(-24);
  } else if (event?.type === 'rejudge-enqueued') {
    next.awaitingRejudge = false;
    next.rejudgeFor = event.head ?? null;
    next.history = [...next.history, { at: now, action: 'rejudge-enqueued', head: event.head ?? null }].slice(-24);
  } else if (event?.type === 'settled') {
    next.history = [...next.history, { at: now, action: 'settled', code: event.code ?? null, head: event.head ?? null }].slice(-24);
  }
  return next;
}

/** The corrective instruction the planner resumes with: the signed
 * dissent itself, verbatim blockers included, framed as defects to
 * change the candidate for — never as a request to re-argue. */
export function crewCorrectiveInstruction(dissents, candidateSha) {
  const lines = (dissents ?? []).map((d) => `- ${d.lane} ${d.verdictLine ?? 'BLOCKING'}: ${d.blocker ?? ''}`);
  return [
    `CREW DISSENT — CORRECTIVE PASS (verdict-fold Step 6): the crew review of candidate ${candidateSha ?? 'unknown'} returned signed dissent. Treat each named blocker below as a defect in the current candidate and CHANGE the code on this branch to resolve it. A re-vote on an unchanged candidate is not a round: if you conclude a named blocker cannot be resolved by a code change, complete with an explicit summary naming that blocker and why no code change resolves it.`,
    ...lines,
  ].join('\n');
}

const REGRESSION_TEST_PATH = /(^|\/)(tests?|__tests__)\/|(\.test|\.spec)\.[a-z]+$/i;

/**
 * Rebuild a resumable planner checkpoint from a COMPLETED candidate,
 * so the corrective pass continues on the same branch at the same
 * head with the dissent as its instruction. The staging engine
 * validates version/branch/base/head and the live branch ref, and the
 * planner's own observations channel carries the instruction into its
 * prompt (the same channel the zero-write corrective turn uses).
 */
export function reconstructPlannerCheckpoint(candidate, instruction, runId, now = new Date().toISOString()) {
  const changedFiles = Array.isArray(candidate?.changed_files) ? candidate.changed_files.map(String) : [];
  return {
    version: 1,
    branch: candidate.branch.name,
    baseSha: candidate.base_sha,
    headSha: candidate.branch.sha,
    nextTurn: 0,
    observations: [instruction],
    changedFiles,
    newRegressionTests: changedFiles.filter((path) => REGRESSION_TEST_PATH.test(path)),
    commits: Array.isArray(candidate?.commits) ? candidate.commits.map(String) : [],
    writes: changedFiles.length,
    summary: typeof candidate?.summary === 'string' ? candidate.summary : '',
    complete: false,
    // Corrective-pass marker (Dec 29, 2026): this checkpoint exists
    // because a signed crew dissent re-engaged the planner. The
    // engineer reads it to let a dissent-answering completion route
    // back to crew re-judgment instead of dying on goal-part
    // accounting that only new writes can satisfy.
    crewCorrective: true,
    startedAt: now,
    budgetRunId: runId,
  };
}
