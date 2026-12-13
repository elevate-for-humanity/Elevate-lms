import test from 'node:test';
import assert from 'node:assert/strict';
import {
  privateCpuDeploymentArguments,
  reviewPrivateModelPolicy,
  preflightPrivateCpuRelease,
  deployPrivateCpuCandidate,
  promotePrivateCpuRevision,
} from './deploy-owned-cpu-model.mjs';

const admin = 'elevate-admin-runtime@elegant-racer-299721.iam.gserviceaccount.com';
const modelIdentity = 'elevate-llm-runtime@elegant-racer-299721.iam.gserviceaccount.com';
const oldRevision = 'elevate-owned-cpu-llm-00003-quw';
const revisionSuffix = '00011-vbn';
const candidate = `elevate-owned-cpu-llm-${revisionSuffix}`;
const deployDigest = `sha256:${'b'.repeat(64)}`;
const deployImage = `us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@${deployDigest}`;
const deployPreflight = async () => ({adminIdentity: admin});
const noWait = {pollIntervalMs: 0, readinessTimeoutMs: 0, servingTimeoutMs: 0};

function serviceResource({
  latestReady = oldRevision,
  latestCreated = oldRevision,
  traffic = [{revisionName: oldRevision, percent: 100}],
  desiredTraffic = traffic.map(({revisionName, percent}) => ({revisionName, percent})),
} = {}) {
  return {
    status: {
      url: 'https://elevate-owned-cpu-llm-aabnh2y32a-ue.a.run.app',
      latestReadyRevisionName: latestReady,
      latestCreatedRevisionName: latestCreated,
      traffic,
    },
    spec: {
      traffic: desiredTraffic,
      template: {
        spec: {
          serviceAccountName: modelIdentity,
          containers: [{resources: {limits: {cpu: '8', memory: '16Gi'}}}],
        },
      },
    },
  };
}

function revisionResource({status = 'True', reason, image = deployImage} = {}) {
  return {
    spec: {containers: [{image}]},
    status: {conditions: [{type: 'Ready', status, ...(reason ? {reason} : {})}]},
  };
}

function releaseHarness({
  serviceExists = true,
  initial = serviceResource(),
  latestCreatedAfter = candidate,
  trafficAfterDeploy = [{revisionName: oldRevision, percent: 100}],
  readySequence = ['True'],
  readyReason,
  revisionImage = deployImage,
  promotionMovesTraffic = true,
  readyPointerFollowsTraffic = false,
  promotionError = null,
  desiredTrafficAfterDeploy = trafficAfterDeploy.map(({revisionName, percent}) => ({revisionName, percent})),
  trafficDuringRevisionRead = null,
} = {}) {
  const wasExisting = serviceExists;
  let exists = serviceExists;
  let state = initial;
  let readyReads = 0;
  const calls = [];

  const trafficPromoter = async ({revision, previousRevision, timeoutMs}) => {
    calls.push({args: ['api', 'services', 'patch'], options: {timeoutMs}});
    assert.equal(revision, candidate);
    assert.equal(previousRevision, wasExisting ? oldRevision : candidate);
    if (promotionError) throw promotionError;
    if (promotionMovesTraffic) {
      state = serviceResource({
        latestReady: readyPointerFollowsTraffic ? candidate : oldRevision,
        latestCreated: candidate,
        traffic: [{revisionName: candidate, percent: 100}],
      });
    }
    return state;
  };

  const run = (args, _input, options) => {
    calls.push({args, options});
    if (args[1] === 'services' && args[2] === 'describe') {
      if (!exists) throw Object.assign(Error('service not found'), {code: 'not_found'});
      return JSON.stringify(state);
    }
    if (args[1] === 'deploy') {
      exists = true;
      state = serviceResource({
        latestReady: oldRevision,
        latestCreated: latestCreatedAfter,
        traffic: trafficAfterDeploy,
        desiredTraffic: desiredTrafficAfterDeploy,
      });
      return '';
    }
    if (args[1] === 'revisions' && args[2] === 'describe') {
      assert.equal(args[3], candidate);
      if (trafficDuringRevisionRead) state = serviceResource({latestCreated: candidate, traffic: trafficDuringRevisionRead});
      const status = readySequence[Math.min(readyReads++, readySequence.length - 1)];
      return JSON.stringify(revisionResource({status, reason: readyReason, image: revisionImage}));
    }
    if (args[1] === 'services' && args[2] === 'get-iam-policy') {
      return JSON.stringify({
        bindings: [{
          role: 'roles/run.invoker',
          members: [
            'serviceAccount:elevate-github-deploy@elegant-racer-299721.iam.gserviceaccount.com',
            `serviceAccount:${admin}`,
          ],
        }],
      });
    }
    throw Error(`Unexpected command: ${args.join(' ')}`);
  };

  return {run, trafficPromoter, calls, readyReads: () => readyReads};
}

const release = (probe, overrides = {}) => deployPrivateCpuCandidate({
  digest: deployDigest,
  run: probe.run,
  trafficPromoter: probe.trafficPromoter,
  preflight: deployPreflight,
  revisionSuffix,
  ...noWait,
  ...overrides,
});

test('CPU release is immutable, bounded, private, GPU-free and names its exact revision', () => {
  const args = privateCpuDeploymentArguments(`sha256:${'a'.repeat(64)}`, revisionSuffix, true);
  for (const pair of [
    ['--region', 'us-east1'], ['--cpu', '8'], ['--memory', '16Gi'],
    ['--concurrency', '2'], ['--max-instances', '3'], ['--min', '1'],
    ['--min-instances', '1'], ['--revision-suffix', revisionSuffix],
  ]) assert.equal(args[args.indexOf(pair[0]) + 1], pair[1]);
  assert.ok(!args.some(arg => /allow-unauthenticated|invoker-iam|--gpu|allUsers/.test(arg)));
  assert.ok(args.includes('--no-traffic'));
  assert.ok(args.includes('--cpu-boost'));
  assert.ok(args.includes('--no-cpu-throttling'));
  assert.ok(args.includes('--update-env-vars=LLAMA_ARG_CACHE_RAM=0,LLAMA_ARG_CTX_CHECKPOINTS=0'));
  assert.throws(() => privateCpuDeploymentArguments('latest', revisionSuffix), /IMMUTABLE_IMAGE/);
  assert.throws(() => privateCpuDeploymentArguments(deployDigest, 'bad!'), /REVISION_SUFFIX_UNVERIFIED/);
});

test('reports explicit service bindings without confusing them with effective IAM access', () => {
  const required = reviewPrivateModelPolicy({bindings: []}, admin).requiredInvokers;
  assert.equal(required.length, 2);
  assert.deepEqual(
    reviewPrivateModelPolicy({bindings: [{role: 'roles/run.invoker', members: required.map(x => `serviceAccount:${x}`)}]}, admin).principalsWithoutServiceBinding,
    [],
  );
  for (const member of ['allUsers', 'allAuthenticatedUsers']) {
    assert.throws(() => reviewPrivateModelPolicy({bindings: [{role: 'roles/run.invoker', members: [member]}]}, admin), /PUBLIC_ACCESS/);
  }
});

test('promotes the exact ready candidate and accepts a lagging latestReady pointer', async () => {
  const probe = releaseHarness({readyPointerFollowsTraffic: false});
  const report = await release(probe);
  assert.equal(report.revision, candidate);
  assert.equal(report.previousRevision, oldRevision);
  assert.equal(report.createdReadyStatus, 'True');
  assert.equal(report.promotionApplied, true);
  assert.equal(probe.calls.filter(({args}) => args[0] === 'api').length, 1);
});

test('waits for the exact candidate own Ready condition before promotion', async () => {
  const probe = releaseHarness({readySequence: ['Unknown', 'Unknown', 'True']});
  const report = await release(probe, {readinessTimeoutMs: 60000});
  assert.equal(report.promotionApplied, true);
  assert.equal(probe.readyReads(), 3);
});

test('never promotes an unready candidate', async () => {
  const probe = releaseHarness({readySequence: ['False'], readyReason: 'ContainerMissing'});
  const error = await release(probe).then(() => null, caught => caught);
  assert.match(error.message, /REVISION_NOT_SERVING/);
  assert.equal(error.promotionTrace.createdReadyReason, 'ContainerMissing');
  assert.equal(error.promotionTrace.promotionIssued, false);
  assert.equal(probe.calls.filter(({args}) => args[0] === 'api').length, 0);
});

test('fails when promotion returns but traffic remains on the old revision', async () => {
  const probe = releaseHarness({promotionMovesTraffic: false});
  const error = await release(probe).then(() => null, caught => caught);
  assert.match(error.message, /REVISION_NOT_SERVING/);
  assert.equal(error.promotionTrace.promotionIssued, true);
  assert.equal(error.promotionTrace.servingRevision, oldRevision);
});

test('rejects a service pointer that does not name the release-owned revision', async () => {
  const probe = releaseHarness({latestCreatedAfter: 'elevate-owned-cpu-llm-foreign-release'});
  await assert.rejects(release(probe), /CREATED_REVISION_MISMATCH/);
  assert.equal(probe.calls.filter(({args}) => args[0] === 'api').length, 0);
});

test('rejects a ready revision whose image is not the requested immutable digest', async () => {
  const wrongImage = `us-central1-docker.pkg.dev/elegant-racer-299721/elevate/owned-cpu-llm@sha256:${'c'.repeat(64)}`;
  const probe = releaseHarness({revisionImage: wrongImage});
  await assert.rejects(release(probe), /REVISION_IMAGE_MISMATCH/);
  assert.equal(probe.calls.filter(({args}) => args[0] === 'api').length, 0);
});

test('blocks existing split traffic before deploy', async () => {
  const split = serviceResource({traffic: [
    {revisionName: oldRevision, percent: 90},
    {revisionName: 'elevate-owned-cpu-llm-other', percent: 10},
  ]});
  const probe = releaseHarness({initial: split});
  await assert.rejects(release(probe), /PREVIOUS_TRAFFIC_UNVERIFIED/);
  assert.equal(probe.calls.filter(({args}) => args[1] === 'deploy').length, 0);
});

test('rejects an existing LATEST route before deploy and stages pinned services without traffic', async () => {
  const latest = serviceResource({desiredTraffic: [{latestRevision: true, percent: 100}]});
  const blocked = releaseHarness({initial: latest});
  await assert.rejects(release(blocked), /PREVIOUS_TRAFFIC_UNPINNED/);
  assert.equal(blocked.calls.filter(({args}) => args[1] === 'deploy').length, 0);

  const latestTag = serviceResource({desiredTraffic: [
    {revisionName: oldRevision, percent: 100},
    {latestRevision: true, tag: 'preview'},
  ]});
  await assert.rejects(release(releaseHarness({initial: latestTag})), /PREVIOUS_TRAFFIC_UNPINNED/);

  const pinned = releaseHarness();
  await release(pinned);
  const deployCall = pinned.calls.find(({args}) => args[1] === 'deploy');
  assert.ok(deployCall.args.includes('--no-traffic'));
});

test('does not overwrite traffic that changes while the candidate deploys', async () => {
  const probe = releaseHarness({trafficAfterDeploy: [
    {revisionName: oldRevision, percent: 90},
    {revisionName: candidate, percent: 10},
  ]});
  await assert.rejects(release(probe), /TRAFFIC_CHANGED_DURING_DEPLOY/);
  assert.equal(probe.calls.filter(({args}) => args[0] === 'api').length, 0);
});

test('propagates service read errors before any mutation', async () => {
  const failure = Object.assign(Error('service read denied'), {code: 'permission_denied'});
  const calls = [];
  const run = (args, _input, options) => {
    calls.push({args, options});
    if (args[1] === 'services' && args[2] === 'describe') throw failure;
    throw Error('Unexpected mutation');
  };
  await assert.rejects(release({run, trafficPromoter: async () => { throw Error('Unexpected promotion'); }}), error => error === failure);
  assert.equal(calls.filter(({args}) => args[1] === 'deploy').length, 0);
});

test('confirmed absence permits a first deployment when the exact candidate already serves', async () => {
  const probe = releaseHarness({
    serviceExists: false,
    trafficAfterDeploy: [{revisionName: candidate, percent: 100}],
    readyPointerFollowsTraffic: false,
  });
  const report = await release(probe);
  assert.equal(report.previousRevision, null);
  assert.equal(report.revision, candidate);
  assert.equal(report.promotionApplied, true);
  const deployCall = probe.calls.find(({args}) => args[1] === 'deploy');
  assert.ok(!deployCall.args.includes('--no-traffic'));
  assert.equal(report.promotionTrace.lastCommandFailure, null);
});


test('fresh final read rejects traffic that changes while candidate readiness is checked', async () => {
  const probe = releaseHarness({
    trafficAfterDeploy: [{revisionName: candidate, percent: 100}],
    desiredTrafficAfterDeploy: [{revisionName: candidate, percent: 100}],
    trafficDuringRevisionRead: [{revisionName: oldRevision, percent: 100}],
  });
  await assert.rejects(release(probe), /REVISION_NOT_SERVING/);
});

test('promotion timeout reconciles an accepted traffic mutation without retrying the write', async () => {
  let state = {
    name: 'projects/elegant-racer-299721/locations/us-east1/services/elevate-owned-cpu-llm',
    generation: '50',
    observedGeneration: '50',
    reconciling: false,
    etag: 'etag-50',
    traffic: [{type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: oldRevision, percent: 100}],
    trafficStatuses: [{revision: oldRevision, percent: 100}],
  };
  let patchCalls = 0;
  const request = async (url, options = {}) => {
    if (options.method === 'PATCH') {
      patchCalls += 1;
      state = {
        ...state,
        generation: '51',
        observedGeneration: '51',
        etag: 'etag-51',
        traffic: [{type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: candidate, percent: 100}],
        trafficStatuses: [{revision: candidate, percent: 100}],
      };
      throw Object.assign(Error('local deadline'), {code: 'timeout'});
    }
    return state;
  };
  const result = await promotePrivateCpuRevision({
    revision: candidate,
    previousRevision: oldRevision,
    request,
    reconciliationTimeoutMs: 0,
    pollIntervalMs: 0,
  });
  assert.equal(result.trafficStatuses[0].revision, candidate);
  assert.equal(patchCalls, 1);
});

test('conditional traffic promotion rejects a pending desired split before the write', async () => {
  const requests = [];
  const request = async (url, options) => {
    requests.push({url, options});
    return {
      name: 'projects/elegant-racer-299721/locations/us-east1/services/elevate-owned-cpu-llm',
      generation: '42',
      observedGeneration: '42',
      reconciling: false,
      etag: 'etag-42',
      traffic: [
        {revision: oldRevision, percent: 90},
        {revision: 'elevate-owned-cpu-llm-operator', percent: 10},
      ],
      trafficStatuses: [{revision: oldRevision, percent: 100}],
    };
  };
  await assert.rejects(
    promotePrivateCpuRevision({revision: candidate, previousRevision: oldRevision, request}),
    /TRAFFIC_CHANGED_DURING_DEPLOY/,
  );
  assert.equal(requests.length, 1);
});

test('conditional traffic promotion preserves tags and surfaces an etag conflict', async () => {
  const requests = [];
  const conflict = Object.assign(Error('precondition failed'), {code: 'version_conflict', httpStatus: 412});
  const request = async (url, options) => {
    requests.push({url, options});
    if (requests.length === 1) {
      return {
        name: 'projects/elegant-racer-299721/locations/us-east1/services/elevate-owned-cpu-llm',
        generation: '43',
        observedGeneration: '43',
        reconciling: false,
        etag: 'etag-43',
        traffic: [
          {type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: oldRevision, percent: 100},
          {type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: oldRevision, tag: 'memory'},
        ],
        trafficStatuses: [{revision: oldRevision, percent: 100}],
      };
    }
    throw conflict;
  };
  await assert.rejects(
    promotePrivateCpuRevision({revision: candidate, previousRevision: oldRevision, request}),
    error => error === conflict,
  );
  assert.equal(requests.length, 2);
  assert.match(requests[1].url, /updateMask=traffic/);
  assert.equal(requests[1].options.body.etag, 'etag-43');
  assert.deepEqual(requests[1].options.body.traffic, [
    {type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: candidate, percent: 100},
    {type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_REVISION', revision: oldRevision, tag: 'memory'},
  ]);
});

test('promotion traces keep structured diagnostics, discard raw stderr and bound gcloud calls', async () => {
  const failure = Object.assign(Error('Google operation failed'), {
    code: 'quota_exceeded',
    processFailure: 'timeout',
    quotaIds: ['CpuAllocPerProjectRegion'],
    stderrTail: 'secret-token-material',
  });
  const probe = releaseHarness({promotionError: failure});
  const error = await release(probe, {commandTimeoutMs: 1234, deployCommandTimeoutMs: 5678}).then(() => null, caught => caught);
  assert.equal(error, failure);
  assert.deepEqual(error.promotionTrace.lastCommandFailure, {
    command: 'run.googleapis.com services patch',
    code: 'quota_exceeded',
    httpStatus: null,
    processFailure: 'timeout',
    quotaIds: ['CpuAllocPerProjectRegion'],
  });
  assert.ok(!JSON.stringify(error.promotionTrace).includes('secret-token-material'));
  assert.ok(!JSON.stringify(error.promotionTrace).includes('stderrTail'));
  const deployCall = probe.calls.find(({args}) => args[1] === 'deploy');
  const readCalls = probe.calls.filter(({args}) => args[1] === 'services' || args[1] === 'revisions');
  assert.equal(deployCall.options.timeoutMs, 5678);
  assert.ok(readCalls.every(({options}) => options.timeoutMs === 1234));
});

test('missing model identity blocks before compute, configuration or IAM mutations', async () => {
  const calls = [];
  const run = args => {
    calls.push(args);
    if (args.includes('elevate-admin-runtime-config')) {
      return JSON.stringify({version: 1, component: 'admin', runtimeEnvironment: {ELEVATE_LLM_SECRET: 'a'.repeat(32)}, volumes: [], runtimeFiles: {}});
    }
    throw Object.assign(Error('blocked'), {code: 'not_found'});
  };
  await assert.rejects(preflightPrivateCpuRelease({run}));
  assert.ok(calls.every(args => !args.some(x => ['deploy', 'update', 'add', 'create', 'add-iam-policy-binding'].includes(x))));
});

test('preflight budgets the complete new model envelope without dropping the old serving bound', async () => {
  const fixture = 'a'.repeat(32);
  const calls = [];
  const run = args => {
    calls.push(args);
    if (args.includes('elevate-admin-runtime-config')) return JSON.stringify({version: 1, component: 'admin', runtimeEnvironment: {ELEVATE_LLM_SECRET: fixture}, volumes: [], runtimeFiles: {}});
    if (args[0] === 'iam') return modelIdentity;
    if (args[0] === 'secrets' && args[1] === 'get-iam-policy') return JSON.stringify({bindings: [{role: 'roles/secretmanager.secretAccessor', members: [`serviceAccount:${modelIdentity}`, `serviceAccount:${admin}`]}]});
    if (args[0] === 'run' && args[1] === 'services') return JSON.stringify({spec: {template: {spec: {serviceAccountName: admin}}}});
    if (args[0] === 'secrets' && args[1] === 'versions') return fixture;
    throw Error('Unexpected command');
  };
  const capacity = ({region, task, taskCount}) => {
    assert.equal(region, 'us-east1');
    assert.equal(taskCount, 3);
    assert.deepEqual(task.containers, [{resources: {limits: {cpu: '8', memory: '16Gi'}}}]);
    const required = {cpu: 8000 + 8000 * taskCount, memory: (16 + 16 * taskCount) * 2 ** 30};
    const granted = {cpu: 20000, memory: 40 * 2 ** 30};
    return {required, granted, fits: required.cpu <= granted.cpu && required.memory <= granted.memory};
  };
  await assert.rejects(preflightPrivateCpuRelease({run, capacity}), /REGIONAL_CAPACITY_REQUIRED/);
  const accepted = await preflightPrivateCpuRelease({
    run,
    capacity: args => ({...capacity(args), granted: {cpu: 32000, memory: 64 * 2 ** 30}, fits: true}),
  });
  assert.equal(accepted.capacity.required.cpu, 32000);
  assert.equal(accepted.capacity.required.memory, 64 * 2 ** 30);
  assert.ok(calls.every(args => !args.some(x => ['deploy', 'update', 'add', 'create', 'add-iam-policy-binding'].includes(x))));
});

function generationGuardSnapshot(revision, generation, observedGeneration = generation) {
  return {
    generation, observedGeneration, reconciling: false, etag: 'fixture-etag',
    traffic: [{revision, percent: 100}],
    trafficStatuses: [{revision, percent: 100}],
  };
}

async function generationGuardRun(first, last, {previousRevision=oldRevision, allowLatestCurrent=false}={}) {
  let writes = 0;
  const request = async (_url, options) => {
    if (options.method === 'PATCH') { writes += 1; return {}; }
    return writes ? last : first;
  };
  const outcome = await promotePrivateCpuRevision({
    revision: candidate, previousRevision, allowLatestCurrent, request,
    reconciliationTimeoutMs: 0, pollIntervalMs: 0,
  }).then(() => 'ok', error => error.message);
  return {outcome, writes};
}

const invalidGenerationPairs = [
  ['missing', undefined, undefined], ['null', null, null],
  ['zero string', '0', '0'], ['zero number', 0, 0],
  ['negative', '-1', '-1'], ['boolean', true, true],
  ['fraction', 1.5, 1.5], ['leading zero', '01', '01'],
  ['outside int64', '9223372036854775808', '9223372036854775808'],
  ['unsafe number', 9007199254740992, 9007199254740992],
  ['mismatch', '50', '51'],
];
for (const [label, generation, observedGeneration] of invalidGenerationPairs) {
  test('rejects ' + label + ' generation before any traffic write', async () => {
    const first = {...generationGuardSnapshot(oldRevision, generation), observedGeneration};
    const last = generationGuardSnapshot(candidate, '51');
    assert.deepEqual(await generationGuardRun(first, last),
      {outcome: 'PRIVATE_CPU_RELEASE_TRAFFIC_STATE_UNRECONCILED', writes: 0});
  });
  test('rejects ' + label + ' generation in traffic readback without retrying PATCH', async () => {
    const first = generationGuardSnapshot(oldRevision, '50');
    const last = {...generationGuardSnapshot(candidate, generation), observedGeneration};
    assert.deepEqual(await generationGuardRun(first, last),
      {outcome: 'PRIVATE_CPU_RELEASE_TRAFFIC_PROMOTION_UNRESOLVED', writes: 1});
  });
}

test('rejects unchanged generation after changing the traffic revision', async () => {
  assert.deepEqual(await generationGuardRun(
    generationGuardSnapshot(oldRevision, '50'), generationGuardSnapshot(candidate, '50')),
  {outcome: 'PRIVATE_CPU_RELEASE_TRAFFIC_PROMOTION_UNRESOLVED', writes: 1});
});

for (const [after, outcome] of [
  ['50', 'PRIVATE_CPU_RELEASE_TRAFFIC_PROMOTION_UNRESOLVED'],
  ['51', 'ok'],
]) {
  test('LATEST pin requires a newer generation: ' + after, async () => {
    const first = {
      ...generationGuardSnapshot(candidate, '50'),
      traffic: [{type: 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST', percent: 100}],
    };
    assert.deepEqual(await generationGuardRun(first, generationGuardSnapshot(candidate, after),
      {previousRevision: candidate, allowLatestCurrent: true}),
    {outcome, writes: 1});
  });
}

test('rejects a regressed generation in traffic readback', async () => {
  assert.deepEqual(await generationGuardRun(
    generationGuardSnapshot(oldRevision, '50'), generationGuardSnapshot(candidate, '49')),
  {outcome: 'PRIVATE_CPU_RELEASE_TRAFFIC_PROMOTION_UNRESOLVED', writes: 1});
});
for (const etag of [' ', 42]) {
  test('rejects invalid etag ' + JSON.stringify(etag) + ' before traffic write', async () => {
    assert.deepEqual(await generationGuardRun(
      {...generationGuardSnapshot(oldRevision, '50'), etag}, generationGuardSnapshot(candidate, '51')),
    {outcome: 'PRIVATE_CPU_RELEASE_TRAFFIC_STATE_UNRECONCILED', writes: 0});
  });
}
for (const [label, before, after] of [
  ['canonical strings', '50', '51'], ['safe numeric values', 50, 51],
  ['int64 strings', '9223372036854775806', '9223372036854775807'],
]) {
  test('accepts reconciled positive generation as ' + label, async () => {
    assert.deepEqual(await generationGuardRun(
      generationGuardSnapshot(oldRevision, before), generationGuardSnapshot(candidate, after)),
    {outcome: 'ok', writes: 1});
  });
}
