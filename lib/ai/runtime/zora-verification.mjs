/**
 * ZORA — independent verification engine (PARIS unification, Item 4,
 * 2026-12-07).
 *
 * The owner's role split: Paris repairs, Ellie checks, Lizzy produces,
 * ZORA VERIFIES. Before this module, "Zora" existed only as registry /
 * catalog labels and two admissions files under lib/zora/ that nothing
 * imports; work was called done by the same systems that produced it.
 * This module is the verifier those labels promised.
 *
 * Independence contract:
 * - Zora never reads the producer's own success assertions as evidence.
 *   For a Paris repair she re-derives the completion accounting herself
 *   from artifacts: the repair's declared goal and the candidate's real
 *   compare diff (goal parts via prebuiltCandidateCompletion, the same
 *   pure accounting the R2-G4 bypass gate uses — re-run here, by the
 *   verifier, over the diff, not copied from any producer claim).
 * - Her verdict is a signed record (HMAC-SHA256 over the canonical
 *   record, keyed by ZORA_VERIFICATION_SECRET). A verdict that cannot be
 *   signed cannot be issued; a record whose signature does not verify
 *   does not open any gate. Missing secret = fail closed everywhere.
 * - The certification gate (zoraCertificationGate) is what
 *   certifyVerifiedRepair consults: no record, a rejected record, a
 *   record bound to a different candidate/release, or an unverifiable
 *   signature all refuse certification.
 */
import {createHash, createHmac, timingSafeEqual} from 'node:crypto';
import {prebuiltCandidateCompletion} from './code-repair-policy.mjs';
import {extractGoalParts} from '../../devstudio/paris-goal-parts.mjs';
import {unifiedRoleEvidence, unifiedStoredEvidence} from './unified-role-evidence.mjs';

export const ZORA_VERIFIER = 'ZORA';
export const ZORA_VERIFICATION_VERSION = 1;

const FULL_SHA = /^[a-f0-9]{40}$/;

function goalHash(goal) {
  return createHash('sha256').update(String(goal ?? ''), 'utf8').digest('hex');
}

/** Deterministic JSON for the signed payload: object keys sorted at every
 * depth, so a record re-serialized from storage signs identically. */
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

/** The task command used both for execution and for validating its receipt. */
export function commandFromTask(task) {
  if (typeof task.command === 'string' && task.command.trim()) return task.command.trim();
  const steps = task.plan_json?.steps;
  const fromPlan = Array.isArray(steps)
    ? steps.find(step => typeof step?.input_json?.command === 'string')?.input_json?.command
    : null;
  if (typeof fromPlan === 'string' && fromPlan.trim()) return fromPlan.trim();
  return `${task.title ?? ''} ${task.description ?? ''}`.trim();
}

function outputDigest(output) {
  return createHash('sha256').update(canonical(output ?? null), 'utf8').digest('hex');
}

function signRecord(payload, secret) {
  if (typeof secret !== 'string' || !secret.trim()) throw Error('ZORA_SIGNING_SECRET_REQUIRED');
  return createHmac('sha256', secret).update(canonical(payload), 'utf8').digest('hex');
}

export function zoraSignatureValid(record, secret) {
  if (!record || typeof record !== 'object' || typeof record.signature !== 'string') return false;
  if (typeof secret !== 'string' || !secret.trim()) return false;
  const {signature, ...payload} = record;
  let expected;
  try { expected = signRecord(payload, secret); } catch { return false; }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function baseRecord({subjectType, subjectId, goal, secret, now}) {
  return {
    verifier: ZORA_VERIFIER,
    version: ZORA_VERIFICATION_VERSION,
    subjectType,
    subjectId: String(subjectId ?? ''),
    goalHash: goalHash(goal),
    verifiedAt: new Date(now ?? Date.now()).toISOString(),
  };
}

function issue(payload, secret) {
  return {...payload, signature: signRecord(payload, secret)};
}

/** Check that the accepted release retains the exact repair files and regression tests. */
export function releaseRetainsRepair(files, releaseFiles) {
  if (!Array.isArray(files) || files.length === 0 || files.length >= 300 ||
      !Array.isArray(releaseFiles) || releaseFiles.length >= 300) return false;
  const accepted = new Map(releaseFiles.map(file => [file.filename, file]));
  return files.every(file => {
    const release = accepted.get(file.filename);
    if (!release || release.status !== file.status) return false;
    if (file.status === 'removed') return true;
    if (file.status === 'renamed' && release.previous_filename !== file.previous_filename) return false;
    return FULL_SHA.test(file.sha ?? '') && file.sha === release.sha;
  });
}

/**
 * Zora's independent verification of a Paris repair candidate.
 *
 * Inputs are artifacts, never producer claims: the repair's declared
 * goal, the candidate's base/head SHAs, and the candidate's real compare
 * diff files (filename/status/patch, the GitHub compare shape). The
 * goal-part and deliverable accounting is re-derived from those inputs.
 * `acceptedReleaseSha` binds the verdict to the exact release the
 * certification gate will attest, so a verdict earned by one candidate
 * or release can never certify another.
 */
export function verifyRepairCandidate({repairId, goal, candidateSha, baseSha, files, releaseFiles, acceptedReleaseSha, secret, now} = {}) {
  const reasons = [];
  if (!FULL_SHA.test(candidateSha ?? '')) reasons.push('CANDIDATE_SHA_UNVERIFIED');
  if (!FULL_SHA.test(baseSha ?? '')) reasons.push('BASE_SHA_UNVERIFIED');
  if (!FULL_SHA.test(acceptedReleaseSha ?? '')) reasons.push('ACCEPTED_RELEASE_SHA_UNVERIFIED');
  if (candidateSha !== acceptedReleaseSha && !releaseRetainsRepair(files, releaseFiles)) {
    reasons.push('ACCEPTED_RELEASE_REPAIR_CONTENT_UNVERIFIED');
  }
  let completion = null;
  if (!Array.isArray(files)) {
    reasons.push('CANDIDATE_DIFF_UNAVAILABLE');
  } else if (files.length >= 300) {
    // Same inventory bound publication enforces: a truncated diff cannot
    // prove the goal parts it does not show.
    reasons.push('CANDIDATE_DIFF_INCOMPLETE');
  } else {
    completion = prebuiltCandidateCompletion(goal, files);
    for (const part of completion.unaddressedParts) reasons.push(`GOAL_PART_${part}_UNADDRESSED`);
    if (completion.deliverablesMissing) reasons.push('REPAIR_DELIVERABLES_UNADDRESSED');
  }
  return issue({
    ...baseRecord({subjectType: 'paris_repair', subjectId: repairId, goal, secret, now}),
    candidateSha: candidateSha ?? null,
    baseSha: baseSha ?? null,
    acceptedReleaseSha: acceptedReleaseSha ?? null,
    declaredParts: completion?.declaredParts ?? null,
    unaddressedParts: completion?.unaddressedParts ?? null,
    deliverablesMissing: completion?.deliverablesMissing ?? null,
    verdict: reasons.length ? 'rejected' : 'verified',
    reasons,
  }, secret);
}

/**
 * The certification gate. certifyVerifiedRepair must refuse unless this
 * returns allowed. Every failure mode is closed: absent record, record
 * for another repair/candidate/release, invalid or unverifiable
 * signature (including a missing signing secret at gate time), and a
 * rejected verdict — whose reasons are surfaced verbatim.
 */
export function zoraCertificationGate({verification, repairId, candidateSha, acceptedReleaseSha, secret} = {}) {
  const record = verification?.zoraVerification;
  if (!record || typeof record !== 'object') {
    return {allowed: false, code: 'ZORA_VERIFICATION_REQUIRED',
      reasons: ['No Zora verification record exists for this repair.']};
  }
  if (record.verifier !== ZORA_VERIFIER || record.subjectType !== 'paris_repair' ||
      record.subjectId !== String(repairId ?? '')) {
    return {allowed: false, code: 'ZORA_VERIFICATION_MISMATCH',
      reasons: ['The recorded verification is not a Zora verdict for this repair.']};
  }
  if (!zoraSignatureValid(record, secret)) {
    return {allowed: false, code: 'ZORA_VERIFICATION_SIGNATURE_INVALID',
      reasons: ['The Zora verification record cannot be authenticated.']};
  }
  if (record.candidateSha !== (candidateSha ?? null) ||
      record.acceptedReleaseSha !== (acceptedReleaseSha ?? null)) {
    return {allowed: false, code: 'ZORA_VERIFICATION_BINDING_MISMATCH',
      reasons: ['The Zora verdict was issued for a different candidate or release.']};
  }
  if (record.verdict === 'rejected') {
    return {allowed: false, code: 'ZORA_VERIFICATION_REJECTED',
      reasons: Array.isArray(record.reasons) && record.reasons.length
        ? [...record.reasons] : ['Zora rejected this repair.']};
  }
  if (record.verdict !== 'verified') {
    return {allowed: false, code: 'ZORA_VERIFICATION_MISMATCH',
      reasons: ['The Zora record carries no verified verdict.']};
  }
  return {allowed: true, code: 'ZORA_VERIFIED', reasons: []};
}

/**
 * Zora's independent verification of a produced ai_tasks output (the
 * Lizzy completion boundary). The producer's result object is the
 * artifact under examination, not evidence: Zora requires a real,
 * non-empty output artifact, and when the task's goal declares bounded
 * parts she requires the produced file artifacts to account for them —
 * a goal with declared parts but no file artifact to check is
 * unverifiable and is rejected, never waved through.
 *
 * The repair deliverable gate (source correction + new regression test)
 * is deliberately NOT applied here: Lizzy's tasks are not all code
 * repairs, and inventing a code-shaped requirement for advisory or
 * content output would manufacture rejections, not verification. Her
 * acceptance criteria are the task's own declared goal parts plus a
 * real output artifact.
 */
export function verifyProducedOutput({taskId, goal, output, files, secret, now, unifiedEvidence} = {}) {
  const reasons = [];
  const team = unifiedEvidence === undefined ? null : unifiedRoleEvidence(unifiedEvidence, taskId);
  if (team) reasons.push(...team.reasons);
  const outputPresent = typeof output === 'string' ? output.trim().length > 0
    : Array.isArray(output) ? output.length > 0
    : output !== null && typeof output === 'object' && Object.keys(output).length > 0;
  if (!outputPresent) reasons.push('PRODUCED_OUTPUT_MISSING');
  const declaredParts = extractGoalParts(goal).length;
  let unaddressedParts = null;
  if (Array.isArray(files)) {
    const completion = prebuiltCandidateCompletion(goal, files);
    unaddressedParts = completion.unaddressedParts;
    for (const part of unaddressedParts) reasons.push(`GOAL_PART_${part}_UNADDRESSED`);
  } else if (declaredParts > 0) {
    reasons.push('GOAL_PARTS_UNVERIFIABLE_NO_ARTIFACT');
  }
  return issue({
    ...baseRecord({subjectType: 'ai_task', subjectId: taskId, goal, secret, now}),
    declaredParts,
    unaddressedParts,
    outputPresent,
    outputDigest: outputDigest(output),
    ...(team ? { unifiedKind: team.kind, unifiedEvidenceDigest: outputDigest(JSON.parse(JSON.stringify(unifiedEvidence))) } : {}),
    verdict: reasons.length ? 'rejected' : 'verified',
    reasons,
  }, secret);
}

/**
 * Finality of an ai_tasks row. A producer-side 'completed' status is a
 * claim, not a finish: the row is final only when it carries Zora's
 * signed 'verified' verdict bound to that task. Rows completed before
 * Zora's activation (or without a record) report 'pending_verification'
 * — their stored status is not rewritten by this reader.
 */
export function zoraTaskFinality(row, secret) {
  const record = row?.result_json?.zoraVerification;
  if (!record || typeof record !== 'object') {
    if (row?.status !== 'completed') return {final: false, state: 'not_completed', reasons: []};
    return {final: false, state: 'pending_verification',
      reasons: ['No Zora verification record exists for this task.']};
  }
  if (record.verifier !== ZORA_VERIFIER || record.subjectType !== 'ai_task' ||
      record.subjectId !== String(row?.id ?? '') || !zoraSignatureValid(record, secret)) {
    return {final: false, state: 'pending_verification',
      reasons: ['The Zora verification record cannot be authenticated for this task.']};
  }
  const output = row.tool_output ?? (row.result_json?.executed === false ? row.result_json.message : null);
  if (record.goalHash !== goalHash(commandFromTask(row)) || record.outputDigest !== outputDigest(output)) {
    return {final: false, state: 'pending_verification',
      reasons: ['The saved goal or output does not match the Zora verification record.']};
  }
  if (record.verdict === 'rejected') {
    return {final: false, state: 'rejected', reasons: Array.isArray(record.reasons) ? [...record.reasons] : []};
  }
  if (row.status !== 'completed') return {final: false, state: 'not_completed', reasons: []};
  if (record.verdict !== 'verified') {
    return {final: false, state: 'pending_verification',
      reasons: ['The Zora record carries no verified verdict.']};
  }
  if (row.agent_type === 'UNIFIED' || row.result_json?.engine === 'unified-surface-v1') {
    const consolidated = row.result_json?.consolidated;
    const evidence = unifiedStoredEvidence(consolidated, row.id);
    const team = unifiedRoleEvidence(evidence, row.id);
    if (!evidence || team.reasons.length || record.unifiedKind !== team.kind ||
        record.unifiedEvidenceDigest !== outputDigest(JSON.parse(JSON.stringify(evidence))) ||
        outputDigest(evidence.produce.toolOutput) !== record.outputDigest ||
        consolidated.contributions.verify.output?.record?.signature !== record.signature ||
        (row.tenant_id && consolidated.scope?.tenantId !== row.tenant_id) ||
        ((row.user_id || row.requested_by) && consolidated.scope?.userId !== (row.user_id || row.requested_by))) {
      return {final: false, state: 'pending_verification',
        reasons: ['UNIFIED_ROLE_EVIDENCE_MISSING_OR_MISMATCHED', ...team.reasons]};
    }
  }
  return {final: true, state: 'final', reasons: []};
}
