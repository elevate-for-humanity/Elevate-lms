/**
 * Release-quarantine intake (owner order, Dec 30, 2026: "Make sure red
 * tests don't sit — something should automatically be there to audit
 * and fix them once other code is deployed.").
 *
 * The release director registers every red on the accepted build in
 * scripts/gcp/release-quarantine.json and directs a PARIS repair for
 * it. Until this intake existed, the directive ended in the director's
 * verdict JSON: nothing created a repair record from a register
 * entry. The tick's run-level intake files only for a failed run at
 * the exact current main SHA, and main has usually advanced before a
 * CI verdict exists — so a registered red whose proving run scrolled
 * off the tip got no repair at all (proved Dec 31, 2026: the CI
 * Preflight and Schema Contract Gate entries the director registered
 * at 04:21Z for run 52899038036 at 454d7ee8 have no repair record;
 * the one run-level repair that SHA did get settled
 * SOURCE_WORKFLOW_SUPERSEDED unverified and unworked at 04:34Z).
 *
 * This planner is the receiving end of the directive: one
 * fingerprint-deduped repair per standing register entry, designated
 * priority — the platform's own release-line breakage is selected
 * ahead of the FIFO queue (dispatchOrder honors the priority group
 * first; the queue otherwise holds hundreds of unrelated rows). The
 * repair's subject is the ENTRY, not a run: entries persist across
 * SHAs until the director retires them on a green verdict, so the
 * repair is never settled as superseded by main advancing. The goal
 * deliberately avoids the run-level intake's goal form, so the
 * workflow-evidence disposition that settles run repairs as
 * superseded never applies to it.
 */

export const RELEASE_QUARANTINE_INTAKE_DESIGNATION =
  'Designated priority by the release quarantine register: platform release-line breakage directed into repair by the release director under the owner\'s standing rule that a red check never sits (owner orders, Dec 28-30, 2026). Recorded on the row by the PARIS monitor tick\'s release-quarantine intake.';

export function releaseQuarantineRepairFingerprint(entryId) {
  return `release-quarantine:${entryId}`;
}

/** Parse the register's JSON text into its entries, or null when the
 * payload is not a readable register. A corrupt register files
 * nothing this tick — the director's own registry validation is the
 * loud surface for that defect; the intake never guesses. */
export function parseReleaseQuarantineRegistry(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let parsed;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!parsed || !Array.isArray(parsed.entries)) return null;
  return parsed.entries;
}

function validEntry(entry) {
  return Boolean(entry && typeof entry.id === 'string' && entry.id.length > 0 &&
    typeof entry.job === 'string' && entry.job.length > 0 &&
    Number.isInteger(entry.provedRedBy?.runId) &&
    /^[a-f0-9]{40}$/.test(entry.provedRedBy?.sha ?? ''));
}

/** One repair plan per standing register entry. Entries missing the
 * identity the register's own contract requires (id, job, proving
 * run + SHA) are skipped — validateQuarantineEntry names them as
 * register defects on the director side. */
export function planReleaseQuarantineIntake(entries) {
  const plans = [];
  for (const entry of entries ?? []) {
    if (!validEntry(entry)) continue;
    const surfaces = Array.isArray(entry.surfacesHeld)
      ? entry.surfacesHeld.filter(s => typeof s === 'string' && s.length > 0) : [];
    const goal = [
      `Repair the red CI check standing in the release quarantine register (entry ${entry.id}).`,
      `Job: "${entry.job}". Failure signature: ${entry.failureSignature ?? 'unavailable'}. Area: ${entry.area ?? entry.job}.`,
      `Proved red by CI run ${entry.provedRedBy.runId} at main commit ${entry.provedRedBy.sha}${entry.introducedBy ? `, introduced by ${entry.introducedBy}` : ''}.`,
      surfaces.length
        ? `While it stands red it holds these surfaces at their current build: ${surfaces.join(', ')}.`
        : 'It is a shared check: it holds no surface, and every green surface promotes past it.',
      `First re-read the named job on the current main commit: if it is green there, close this repair verified with no code change — the register entry retires on the release director's next pass. If it is still red, use workflow_log with run ${entry.provedRedBy.runId} and the failed job to read the real failing step before editing, diagnose the root cause in the source, fix it at the root, and add a regression test proving the fix. Do not weaken, skip or edit the failing check itself. Preserve credentials, authorization, billing, and all independent validation gates. Publish through the normal PARIS path and verify the named job green on the resulting main commit.`,
    ].join(' ');
    plans.push({
      entryId: entry.id,
      fingerprint: releaseQuarantineRepairFingerprint(entry.id),
      goal,
      priorityDesignation: RELEASE_QUARANTINE_INTAKE_DESIGNATION,
    });
  }
  return plans;
}
