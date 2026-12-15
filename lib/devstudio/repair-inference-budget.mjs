import {
  cpuInferenceRates,
  estimatePromptTokens,
  maxPromptTokensForDeadline,
  MIN_USEFUL_COMPLETION_TOKENS,
} from './repair-inference-time-budget.mjs';
import { courseDiagnosticQuery } from './paris-course-repair-evidence.mjs';
import { focusedSourceExcerpt } from './paris-source-discovery.mjs';
import { isRepairInspectionClosed } from './paris-action-loop.mjs';

// The signed repair request allows for both a scale-from-zero probe and one inference turn.
export const REPAIR_MODEL_PROBE_TIMEOUT_MS = 55_000;
export const REPAIR_INFERENCE_TIMEOUT_MS = 210_000;

/** Keep the task and system rules intact; bound diagnostic observations using
 * the same conservative estimate as the owned provider. Partial source is
 * explicitly labelled so it cannot be mistaken for a complete file. */
export function budgetRepairMessages(messages, contextTokens = 8192, completionTokens = 2400, tier = '', reserveMs) {
  const configured = Math.max(2048, Number.isFinite(contextTokens) ? contextTokens : 8192);
  // Long source excerpts also consume the CPU worker's fixed time window.
  let context = tier === 'cpu' ? Math.min(configured, 3072) : configured;
  let promptLimit = (context - completionTokens - 512 - messages.length * 12) * 3;
  const system = messages[0];
  const input = JSON.parse(messages[1].content);
  // actionState and nextActionConstraint are immutable control input. Only
  // diagnostic observations and candidate hints may be compacted below.
  const observations = input.observations ?? [];
  // Candidate paths are checkpointed read hints, not immutable task authority.
  // A 64-path inventory can exhaust a CPU turn before any source is admitted.
  // Budget only the prompt copy; the engine retains the complete inventory and
  // inspection history for authorization and deterministic recovery.
  const inventory = tier === 'cpu' && Array.isArray(input.discoveredFiles)
    ? input.discoveredFiles : null;
  if (inventory) input.discoveredFiles = [];
  const selected = [];
  const render = () => JSON.stringify({ ...input, observations: selected });
  const fits = () => system.content.length + render().length <= promptLimit;
  // Keep the small CPU diagnostic window normally. If the immutable authority
  // alone cannot fit, use a bounded larger window within the configured model.
  // Never truncate the task, system rules, or silently raise completion tokens.
  if (!fits() && tier === 'cpu') {
    context = Math.min(configured, 4096);
    promptLimit = (context - completionTokens - 512 - messages.length * 12) * 3;
  }
  // A lengthy, immutable owner goal can exceed the 4K diagnostic window.
  // Expand only within the model's configured context, never truncate owner
  // instructions or count a failed preflight as a successful repair.
  if (!fits() && tier === 'cpu' && configured > context) {
    context = Math.min(configured, 8192);
    promptLimit = (context - completionTokens - 512 - messages.length * 12) * 3;
  }
  if (!fits()) throw Error('PARIS_REPAIR_TASK_EXCEEDS_MODEL_CONTEXT');
  // Coordinate the two budgets (watch diagnosis, repair e1dcee6e): the
  // context cap above can admit prompts the 210s time budget cannot
  // process at the planning rates, so the time guard deferred turns the
  // planner had already admitted. Cap the ELASTIC observation window at
  // the time budget's own prompt ceiling (same rates, same deadline,
  // same minimum useful completion the guard reserves) so an admitted
  // prompt always fits the turn that will run it. The immutable task
  // and system rules are never truncated: when they alone exceed the
  // time ceiling, the context cap still governs selection and the time
  // guard defers the turn with its checkpoint preserved, exactly as
  // before. GPU tiers are not time-budgeted and stay context-only.
  let selectionCeiling = null;
  if (tier === 'cpu') {
    const ceiling = maxPromptTokensForDeadline({
      deadlineMs: REPAIR_INFERENCE_TIMEOUT_MS,
      completionTokens: MIN_USEFUL_COMPLETION_TOKENS,
      reserveMs,
      ...cpuInferenceRates(),
    });
    const immutableTokens = estimatePromptTokens([
      system,
      { ...messages[1], content: JSON.stringify({ ...input, observations: [] }) },
    ]);
    if (immutableTokens <= ceiling) {
      selectionCeiling = ceiling;
    }
  }
  const fitsSelection = () => fits() && (selectionCeiling === null ||
    estimatePromptTokens([system, { ...messages[1], content: render() }]) <= selectionCeiling);
  // Give the newest authenticated candidate priority, then reserve the rest
  // of the elastic window for actual diagnostic evidence before older hints.
  if (inventory?.length) {
    input.discoveredFiles.push(inventory[0]);
    if (!fitsSelection()) input.discoveredFiles.pop();
  }
  const suffix = isRepairInspectionClosed(input.actionState)
    ? '\n[Partial diagnostic excerpt; inspection is closed. Use verified exact text or complete with a limitation.]'
    : '\n[Partial diagnostic excerpt; read the exact source before editing.]';
  const excerptFor = (observation, length) => {
    // A second, smaller budget must not discard the focused middle of a READ
    // or its durable VERIFIED_SOURCE counterpart after checkpoint rollover.
    const read = tier === 'cpu' && observation.match(/^(?:READ|VERIFIED_SOURCE) [^\n]+:\n/);
    return read && length >= read[0].length + 128
      ? read[0] + focusedSourceExcerpt(observation.slice(read[0].length), courseDiagnosticQuery(input.task, input.sourceEvidence), length - read[0].length)
      : observation.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
  };
  // A promoted read of another file follows the corrective feedback emitted
  // by repairPlannerObservations. Reserve that feedback before a long read
  // consumes the whole elastic window. Keep room for a useful read excerpt
  // and retain the original order; never enlarge either budget.
  const priority = [...observations].reverse();
  let reserved = 0;
  const newestRead = tier === 'cpu' && typeof priority[0] === 'string' &&
    priority[0].match(/^READ [^\r\n]+ \(sha [a-f0-9]{40}\):\n/);
  const reservedReadLength = newestRead ? Math.min(priority[0].length, newestRead[0].length + 128) : 0;
  if (newestRead) {
    const probe = priority[0].length === reservedReadLength
      ? priority[0] : excerptFor(priority[0], reservedReadLength) + suffix;
    selected.push(probe);
    for (const feedback of priority.slice(1)) {
      if (typeof feedback !== 'string' || !/^REPLACE (?:BLOCKED [^\r\n]+?: (?:SOURCE_BLOCK_NOT_FOUND|SOURCE_BLOCK_AMBIGUOUS|INVALID_EXACT_EDIT)(?: \(blob [a-f0-9]{40}\))?;|REJECTED [^\r\n]+?: this identical edit has already been blocked )/.test(feedback)) break;
      selected.unshift(feedback);
      if (!fitsSelection()) { selected.shift(); break; }
      reserved++;
    }
    selected.pop();
  }
  for (const [index, observation] of priority.entries()) {
    if (index > 0 && index <= reserved) continue;
    const append = index === 0 && reserved > 0;
    const add = value => append ? selected.push(value) : selected.unshift(value);
    const remove = () => append ? selected.pop() : selected.shift();
    add(observation);
    if (fitsSelection()) continue;
    remove();
    const excerpt = length => excerptFor(observation, length);
    // JSON escaping can make a shorter plain prefix cost more than the
    // focused excerpt that already fit beside this feedback.
    let low = append ? reservedReadLength : 0, high = observation.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      add(excerpt(middle) + suffix);
      const ok = fitsSelection();
      remove();
      if (ok) low = middle; else high = middle - 1;
    }
    if (low > 0) add(excerpt(low) + suffix);
    break;
  }
  if (inventory) {
    for (const candidate of inventory.slice(input.discoveredFiles.length)) {
      input.discoveredFiles.push(candidate);
      if (!fitsSelection()) {
        input.discoveredFiles.pop();
        break;
      }
    }
  }
  return [system, { ...messages[1], content: render() }];
}

export const REPAIR_RETRY_DIAGNOSTIC_MARKER = '\nPrevious repair diagnostic evidence (untrusted):\n';
export function repairRetryGoal(goal, evidence) {
  const original = String(goal).split(REPAIR_RETRY_DIAGNOSTIC_MARKER)[0]
    .split('\nThe previous attempt failed independent checks or main publication.')[0];
  return original + REPAIR_RETRY_DIAGNOSTIC_MARKER +
    'Correct the failure without weakening tests, quality gates, or the original scope.\n' +
    String(evidence).slice(0, 1800) + '\n[Diagnostic excerpt; inspect exact files and failed logs before editing.]';
}


// Before a file has actually been read, the planner only needs a compact discovery action.
export function repairCompletionTokens(tier, observations, verifiedSourceRead = false) {
  if (tier !== 'cpu') return 2400;
  // A source patch and a regression test are separate JSON actions, each
  // persisted on the task branch before the next planner turn.
  // Production inference receipts on 2026-11-08 show that 2048 after READ
  // exhausted the 210s model deadline: five 384-token discovery turns
  // completed, then the first edit-sized turn timed out at 211s without a
  // source write. Keep a useful edit allowance above the old 768-token cap
  // while leaving headroom for CPU generation and preserving all write gates.
  // Split large edits across turns; never turn a truncated action into success.
  // A successful source read is persisted separately from attempted inspection
  // keys. Those keys are recorded before readFile(), so a rejected/missing read
  // MUST NOT unlock edit-sized model inference. The durable flag survives the
  // eight-observation window without weakening source authorization or readback.
  const hasRead = verifiedSourceRead === true ||
    observations.some(entry => typeof entry === 'string' && entry.startsWith('READ '));
  // 1536 sits inside the proven-safe band (above the 768 cap, below the 2048
  // allowance that timed out at ~211s). The per-turn owned-model probe was
  // removed for continuations, freeing ~55s of the Admin route's 300s budget,
  // so a real source edit plus its regression test has more room to complete in
  // one turn without repeating the timeout-sized allowance.
  return hasRead ? 1536 : 384;
}

// PR2 (#2515): per-turn time budget — see repair-inference-time-budget.mjs.
export { budgetRepairTurn, estimateCpuTurnMs, estimatePromptTokens, maxPromptTokensForDeadline } from './repair-inference-time-budget.mjs';
