import { google, PROJECT } from './runtime-config.mjs';

export function allocation(limits) {
  const cpu = String(limits?.cpu || '');
  const memory = String(limits?.memory || '').match(/^(\d+)(Gi|Mi)$/);
  if (!/^(?:\d+|\d+m)$/.test(cpu) || !memory) throw new Error('Unrecognized resource allocation');
  return { cpu: cpu.endsWith('m') ? Number(cpu.slice(0, -1)) : Number(cpu) * 1000,
    memory: Number(memory[1]) * (memory[2] === 'Gi' ? 2 ** 30 : 2 ** 20) };
}
export const isTerminalExecution = execution => Boolean(execution.status?.completionTime ||
  ['True', 'False'].includes(execution.status?.conditions?.find(c => c.type === 'Completed')?.status));

// Completed tasks cannot run again within this immutable execution. Include
// pending tasks as well as running tasks; runningCount alone is not a safe bound.
export function executionAllocationCount(execution) {
  const total=Number(execution.spec?.taskCount ?? execution.spec?.parallelism ?? 1);
  const parallel=Number(execution.spec?.parallelism ?? total);
  const finished=['succeededCount','failedCount','cancelledCount'].map(key=>Number(execution.status?.[key]??0));
  if(!Number.isInteger(total)||total<1||!Number.isInteger(parallel)||parallel<1||
     finished.some(count=>!Number.isInteger(count)||count<0)||finished.reduce((a,b)=>a+b,0)>total)
    throw Error('Execution task allocation is unavailable');
  return Math.min(parallel,total-finished.reduce((a,b)=>a+b,0));
}

// A service template can describe an unsuccessful deployment. Only effective
// revisions and nonterminal execution specs describe the resources still used.
// This is a conservative allocation bound, not a utilization measurement.
export function requiredRegionalAllocation(services, task, revisions, executions = [], taskCount = 1) {
  // The count is the size of the requested allocation itself: a job's task
  // batch or a service envelope's maxInstances (the CPU model preflight
  // budgets its full maxInstances envelope through this parameter). It has
  // no intrinsic small ceiling — the fail-closed bound is the approved-quota
  // comparison in inspectRegionalCapacity, which rejects any envelope the
  // region cannot hold. The former hard cap of four dated from the
  // render-job era and rejected the ruled six-instance CPU service
  // envelope before quota was ever consulted.
  if (!Number.isInteger(taskCount) || taskCount < 1)
    throw new Error('Requested task allocation must be a positive integer');
  const required = { cpu: 0, memory: 0 };
  const add = (containers, count) => {
    if (!Array.isArray(containers) || !containers.length || !Number.isInteger(count) || count < 1)
      throw new Error('Workload allocation is unavailable');
    for (const container of containers) {
      const size = allocation(container.resources?.limits);
      required.cpu += size.cpu * count; required.memory += size.memory * count;
    }
  };
  add(task.containers, taskCount);
  for (const service of services) {
    if (service.metadata?.annotations?.['run.googleapis.com/scalingMode'] === 'manual')
      throw new Error('Manual service scaling requires explicit capacity review');
    const serviceMaxValue = service.metadata?.annotations?.['run.googleapis.com/maxScale'];
    const serviceMax = serviceMaxValue === undefined ? Infinity : Number(serviceMaxValue);
    if (serviceMaxValue !== undefined && (!Number.isInteger(serviceMax) || serviceMax < 1))
      throw new Error('Effective service maximum is unavailable');
    // Only revisions receiving traffic or retained by a live traffic tag can
    // scale to the configured maximum. Historical revisions can remain marked
    // Active after traffic has moved; counting all of them double-counts
    // regional capacity and blocks the course worker unnecessarily.
    const names = new Set((service.status?.traffic || [])
      .filter(t => t.percent > 0 || t.tag)
      .map(t => t.revisionName || (t.latestRevision ? service.status?.latestReadyRevisionName : null))
      .filter(Boolean));
    // A service with no effective revision (nothing serving, nothing
    // tagged) holds no allocation in the region; it cannot consume the
    // capacity this preflight budgets, so it contributes zero instead
    // of failing every unrelated deploy while it is being created.
    if (!names.size) continue;
    for (const name of names) {
      const revision = revisions.find(r => r.metadata?.name === name);
      if (!revision) throw new Error('Service effective revision is unavailable');
      const revisionMaxValue = revision.metadata?.annotations?.['autoscaling.knative.dev/maxScale'];
      const revisionMax = revisionMaxValue === undefined ? Infinity : Number(revisionMaxValue);
      if (revisionMaxValue !== undefined && (!Number.isInteger(revisionMax) || revisionMax < 1))
        throw new Error('Effective revision needs a bounded maximum');
      const max = Math.min(revisionMax, serviceMax);
      if (!Number.isInteger(max) || max < 1) throw new Error('Effective revision needs a bounded maximum');
      // Applying the service cap per revision remains conservative when multiple
      // traffic tags exist: the actual cap is shared across those revisions.
      add(revision.spec?.containers, max);
    }
  }
  for (const execution of executions.filter(e => !isTerminalExecution(e))) {
    const count=executionAllocationCount(execution);
    if(count>0)add(execution.spec?.template?.spec?.containers,count);
  }
  return required;
}

export async function inspectRegionalCapacity({ region, task, taskCount = 1, run = google, request = fetch }) {
  if (!['us-central1', 'us-east1'].includes(region)) throw new Error('Unsupported capacity region');
  const read = args => JSON.parse(run([...args, '--project=' + PROJECT, '--region=' + region, '--format=json']));
  const services = read(['run', 'services', 'list']);
  // Only serving or tagged immutable revisions contribute to this budget.
  // Avoid an unbounded project-wide history response while retaining every
  // effective revision and the fail-closed allocation checks below.
  const revisionNames = [...new Set(services.flatMap(service =>
    (service.status?.traffic || [])
      .filter(traffic => Number(traffic.percent || 0) > 0 || traffic.tag)
      .map(traffic => traffic.revisionName ||
        (traffic.latestRevision ? service.status?.latestReadyRevisionName : null))
      .filter(Boolean)))];
  const revisions = revisionNames.map(name => read(['run', 'revisions', 'describe', name]));
  const jobs = read(['run', 'jobs', 'list']);
  const executions = jobs.flatMap(job => read(['run', 'jobs', 'executions', 'list', '--job=' + job.metadata.name]));
  const required = requiredRegionalAllocation(services, task, revisions, executions, taskCount);
  const token = run(['auth', 'print-access-token']);
  const granted = {};
  for (const [key, quotaId] of [['cpu', 'CpuAllocPerProjectRegion'], ['memory', 'MemAllocPerProjectRegion']]) {
    const response = await request('https://cloudquotas.googleapis.com/v1/projects/484736877039/locations/global/services/run.googleapis.com/quotaInfos/' + quotaId,
      { headers: { authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Unable to verify approved regional quota');
    const info = await response.json();
    const value = info.dimensionsInfos?.find(x => x.dimensions?.region === region)?.details?.value;
    if (!/^(?:-1|\d+)$/.test(String(value))) throw new Error('Approved regional quota is unavailable');
    granted[key] = Number(value);
  }
  return { region, required, granted, fits: Object.keys(granted).every(k => granted[k] === -1 || required[k] <= granted[k]) };
}
