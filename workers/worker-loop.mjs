/** Continuous polling or one bounded Cloud Run Job task. */
export async function runWorkerLoop({ processJob, delay, isStopping, once = false, onResult = () => {} }) {
  while (!isStopping()) {
    let result;
    try {
      result = await processJob();
    } catch (error) {
      // A finite job must fail visibly; continuous workers retain their retry loop.
      if (once) throw error;
      await delay();
      continue;
    }
    onResult(result);
    if (once) {
      // A fenced producer handoff completes orchestration, not lesson QA.
      // Only the server-confirmed handoff receipt can take this path.
      if (result.claimed && result.completed === false && result.continuing === true &&
          result.repairHandoffPersisted === true &&
          /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result.producerJobId ?? '')) return result;
      // A persisted dependency/prerequisite wait is a terminal task outcome
      // recorded in the database, not a failed lesson: the job row itself
      // carries the findings and the wake-up state. It must exit normally
      // even when the (omitted-from-return or attached) result still lists
      // the findings that caused the wait, or every prerequisite wait is
      // misreported as a NonZeroExitCode task failure.
      if (result.claimed && result.completed === false && result.awaitingDependency === true) return result;
      // A durable cursor can advance after a failed lesson. That continuation
      // must not turn a failed instructional run into a successful Cloud task.
      if (result.result?.findings?.some(finding => finding.severity === 'error')) {
        throw new Error('ULTIMATE_TASK_REPAIR_REQUIRED');
      }
      // An explicitly persisted external dependency is a terminal task outcome,
      // not a render success. The database remains blocked until its wake-up RPC.
      if (result.claimed && !result.completed && !result.continuing && !result.awaitingDependency && !result.previewReady) {
        throw new Error('ULTIMATE_TASK_INCOMPLETE');
      }
      return result;
    }
    if (!result.claimed) await delay();
  }
}
