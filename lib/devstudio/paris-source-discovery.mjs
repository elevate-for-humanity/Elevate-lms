import {parseFailedCheckReceipt} from './paris-failed-check-receipt.mjs';

/** Read hints only. Callers must supply an authenticated tree and retain path guards. */
export const DISCOVERABLE_REPAIR_SOURCE = /^(?:(?:lib|apps|components|workers|tests|remotion-src)\/[a-zA-Z0-9_./()[\]-]+|scripts\/gcp\/[a-zA-Z0-9_.-]+\.(?:mjs|py)|\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml)$/;
const binaryFixture = /\.(?:png|jpe?g|webp|gif|ico|mp[34]|pdf|zip|woff2?|ttf)$/i;
function discoveryTerms(value) {
  const cleaned = String(value).replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi, '')
    .replace(/\b[a-f0-9]{7,}\b/gi, '');
  return [...new Set(cleaned.toLowerCase().match(/[a-z][a-z0-9]{1,}/g) ?? [])]
    .filter(term => (term.length >= 3 || term === 'ai') &&
      !['the','and','for','job','build','repair','source','confirmed','first','preserve',
        'not','failed','error','unknown','failure','data','message','severity','step'].includes(term));
}
/**
 * Authenticated workflow failure receipts may be followed by general safety
 * instructions (e.g. "preserve billing"). Those words are not source evidence.
 * Prefer the failed check steps for ranking source paths from an authorized tree.
 * This grants no access and cannot fabricate a source path.
 */
export function failedCheckDiscoveryFocus(value) {
  const checks = parseFailedCheckReceipt(value);
  if (!checks) return null;
  const validNames = values => values.filter(value => typeof value === 'string' && value.trim().length > 0);
  const steps = [], jobNames = [];
  for (const check of checks) {
    const failedSteps = validNames(Array.isArray(check?.steps) ? check.steps : []);
    if (failedSteps.length) steps.push(...failedSteps);
    else jobNames.push(...validNames([check?.name]));
  }
  // A mixed receipt can include both step failures and job-level failures.
  // Preserve concrete steps first, then names only for jobs lacking steps.
  const focus = [...steps, ...jobNames].slice(0, 12);
  return focus.length ? focus.join(' ').slice(0, 1200) : null;
}

// Reusable workflow names carry their owning feature before the final job
// label (for example "admin / invoices-acceptance / verify"). A concrete
// failed step remains the textual focus above, but dropping this owner made
// cleanup words such as "chat" outrank the operation that actually failed.
// Keep each owner's steps together: matches from unrelated jobs must not
// accumulate into apparent relevance. Generic service and gate names cannot
// make every file beneath apps/admin or lib/paris a candidate.
const GENERIC_WORKFLOW_OWNERS = new Set([
  'admin','lms','marketing','store','paris','acceptance','test','tests','testing',
  'check','checks','verify','verification','validate','validation','build',
  'deploy','deployment','production','release','jobs','job','ci','qa',
]);
function failedCheckSourceGroups(value) {
  const checks = parseFailedCheckReceipt(value);
  if (!checks) return null;
  const groups = checks.slice(0, 12).map(check => {
    const name = typeof check?.name === 'string' ? check.name.trim().slice(0, 500) : '';
    const steps = (Array.isArray(check?.steps) ? check.steps : [])
      .filter(step => typeof step === 'string' && step.trim()).slice(0, 12)
      .map(step => step.slice(0, 1200));
    // Require the actual job-name separator. A repository filename or an
    // arbitrary unqualified label is not a reusable workflow owner.
    const owners = name.split(/\s+\/\s+/).slice(0, -1).join(' ');
    const scope = discoveryTerms(owners).filter(term => !GENERIC_WORKFLOW_OWNERS.has(term));
    return {scope, terms: discoveryTerms(steps.length ? steps.join(' ') : name)};
  });
  // Preserve ordinary failed-step discovery when no feature owner is known.
  return groups.some(group => group.scope.length) ? groups : null;
}

function failedCheckSourceScores(groups, parts) {
  return groups.map(({scope, terms}) => {
    const ownerMatches = scope.filter(term => parts.has(term)).length;
    if (scope.length && !ownerMatches) return 0;
    return ownerMatches * 12 + terms.filter(term => parts.has(term)).length * 4;
  });
}

/** Map diagnostic filenames, not arbitrary absolute paths, to repository-relative hints. */
export function workflowLogPathReferences(value, exact = false) {
  const input = String(value ?? '').replace(/\\/g, '/');
  const paths = [];
  // Known GitHub-hosted, job-container, Docker action workspace and self-hosted Marketing runner roots; other absolute
  // or traversal paths are not repository-relative evidence. Route groups and
  // dynamic Next.js segments are part of the filename, not delimiters.
  // Explicit protected root files are diagnostic hints only: caller tree
  // filtering and the durable source allowlist still prohibit their edits.
  const pattern = /(?:^|[\s'"`(=])(?:##\[error\])?(?:\.\/|(?:file:\/\/(?:\/(?=[A-Za-z]:\/a\/))?)?(?:(?:\/home\/runner\/work\/|\/__w\/|[A-Za-z]:\/a\/|\/opt\/elevate-marketing-runner\/_work\/)Elevate-lms\/Elevate-lms\/|\/github\/workspace\/))?((?:lib|apps|components|workers|tests|remotion-src|scripts|\.github\/workflows)\/[A-Za-z0-9_./()[\]-]+\.[A-Za-z0-9]+|package(?:-lock)?\.json|pnpm-(?:lock|workspace)\.yaml|Dockerfile(?:\.[A-Za-z0-9_-]+)?|tsconfig[A-Za-z0-9_.-]*\.json|(?:vitest|eslint)\.config\.[A-Za-z0-9_-]+|\.npmrc|AGENTS\.md)(?=$|[:\s'"`),]|\(\d+,\d+\):)/g;
  for (const match of input.matchAll(pattern)) {
    if (exact && (match.index !== 0 || match[0] !== input)) continue;
    const path = match[1];
    if (path.length <= 256 && !path.includes('..') && !path.includes('/.') && !binaryFixture.test(path)) paths.push(path);
  }
  return [...new Set(paths)];
}

/** Exact references in untrusted logs are hints only. The caller must filter
 * the authenticated branch tree with its unchanged path authorization guard. */
function workflowLogFailurePaths(log) {
  // Passing-suite paths and other context can precede real failures.
  // Prioritize explicit test and compiler failure paths before incidental context,
  // without discarding other exact references from the authenticated tree.
  const failed = [];
  let lintPath;
  let tapDiagnostic = 0;
  for (const line of String(log ?? '').split(/\r?\n/)) {
    // ESLint stylish output places the filename on its own line, followed
    // by one or more line:column warning/error rows. Only an error in the
    // same contiguous block makes that authenticated file a priority hint.
    const body = line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+/, '').trim();
    // Raw Actions annotations expose the failed file in a command property,
    // not necessarily in the message. Prioritize only a complete file value.
    const annotation = /^::error[ \t]+(.+?)::/i.exec(body);
    if (annotation) {
      const fileProperties = annotation[1].split(',').filter(property => /^file=/i.test(property));
      if (fileProperties.length === 1)
        failed.push(...workflowLogPathReferences(fileProperties[0].slice(5), true));
    }
    // Node TAP names are often prose; the failed test's actual filename is
    // in its bounded YAML diagnostic block, not the "not ok" label.
    if (/^not ok\s+\d+\s+-\s+/.test(body)) tapDiagnostic = 1;
    else if (tapDiagnostic === 1) tapDiagnostic = body === '---' ? 2 : 0;
    else if (tapDiagnostic >= 2) {
      const location = /^location:\s*(['"])(.+):\d+:\d+\1$/.exec(body);
      if (location) {
        failed.push(...workflowLogPathReferences(location[2], true));
        tapDiagnostic = 0;
      } else if (tapDiagnostic >= 8 || !/^(?:duration_ms|type|failureType):\s/.test(body)) {
        tapDiagnostic = 0;
      } else tapDiagnostic++;
    }
    const lintRow = /^(?:##\[error\]\s*)?\d+:\d+\s+(error|warning)\s+/.exec(body);
    if (lintRow) {
      if (lintPath && lintRow[1] === 'error') failed.push(lintPath);
    } else {
      lintPath = /^\S+\.[A-Za-z0-9]+$/.test(body) ? workflowLogPathReferences(body)[0] : undefined;
    }
    const header = /^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*(?:FAIL\s+|not ok\s+\d+\s+-\s+)(\S+)/.exec(line);
    if (header) failed.push(...workflowLogPathReferences(header[1]));
    // Compiler diagnostics are explicit failures too, not incidental paths.
    // Match only a filename at the start of a diagnostic (after Actions metadata).
    const diagnostic = /^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\s*(?:##\[error\]\s*)?(\S+?)(?::\d+:\d+\s+-\s+error TS\d+:|\(\d+,\d+\):\s+error TS\d+:)/.exec(line);
    if (diagnostic) failed.push(...workflowLogPathReferences(diagnostic[1]));
  }
  return [...new Set(failed)];
}

export function workflowLogSourcePaths(log, tree = []) {
  const blobs = new Set(tree.filter(entry => entry.type === 'blob').map(entry => entry.path));
  return [...new Set([...workflowLogFailurePaths(log), ...workflowLogPathReferences(log)])]
    .filter(path => blobs.has(path)).slice(0, 12);
}

/** Generic mount names and file extensions do not identify a shipped asset.
 * Keep its package, filename and compound terms for fuzzy discovery. Exact
 * repo-relative evidence is matched against the original path separately. */
export function discoveryPathTerms(path) {
  const mount = /^apps\/[^/]+\/public(?:\/|$)/.exec(path);
  const meaningful = mount ? path.slice(mount[0].length).replace(/\.[a-z0-9]+$/i, '') : path;
  return new Set([
    ...meaningful.toLowerCase().split(/[^a-z0-9]+/),
    ...meaningful.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase().split(/[^a-z0-9]+/),
  ]);
}

function failedStepSurfaces(query) {
  // A release can mix independent features. Matching the union of all words
  // ranked HVAC workbook files above both the public film and the bookkeeping
  // editor. Identify the owning surfaces per step before fuzzy discovery.
  // These hints only score files already present in the filtered branch tree.
  const surfaces = new Set();
  const checks = parseFailedCheckReceipt(query);
  if (checks) {
    for (const check of checks.slice(0, 12)) {
      if (!Array.isArray(check?.steps)) continue;
      for (const step of check.steps.slice(0, 12)) {
        if (typeof step !== 'string') continue;
        if (/\bpublic HVAC film\b/i.test(step)) {
          surfaces.add('components/programs/HvacTrainingShowcase.tsx');
          surfaces.add('components/programs/HvacVideoAssistanceDock.tsx');
        }
        if (/\bsaved workbook answer\b/i.test(step)) {
          surfaces.add('components/lms/DigitalWorkbook.tsx');
        }
      }
    }
  }
  return surfaces;
}

// A checkpoint saved before surface ranking can contain only loosely related
// files. Refresh from the authenticated tree before spending another read.
export function needsSurfaceDiscovery(task, inventory, history) {
  const known = new Set(inventory);
  const inspected = new Set(history);
  return [...failedStepSurfaces(task)].some(path => !known.has(path) && !inspected.has('read:' + path));
}

export function rankSourcePaths(query, tree = [], task = '') {
  const focused = failedCheckDiscoveryFocus(query);
  const failureGroups = focused ? failedCheckSourceGroups(query) : null;
  const surfaces = failedStepSurfaces(query);
  const terms = discoveryTerms(focused ?? query);
  const context = focused ? [] : discoveryTerms(task);
  const evidence = focused ?? (String(query) + ' ' + String(task));
  // Current diagnostic references must survive the ranking cap even when the
  // broader task includes many older exact source hints.
  const queryExact = new Set(workflowLogPathReferences(focused ?? query));
  const namedFiles = new Set(Array.from(String(focused ?? query).matchAll(/(?:^|[\s"'(])([A-Za-z0-9_-][A-Za-z0-9_.-]*\.[A-Za-z0-9]{1,8})(?=$|[\s"'),:])/g), match => match[1]));
  // Search ranking must retain the same explicit failure precedence as direct
  // workflow discovery, instead of sorting passing-file hints ahead by length.
  const queryFailures = new Map(workflowLogFailurePaths(focused ?? query).map((path, index) => [path, index]));
  const contextExact = new Set(focused ? [] : workflowLogPathReferences(task));
  const producers = /REPAIR_PRODUCER_UNCHANGED/.test(evidence) ? [
    'lib/ultimate-course-builder/core/production-handlers.ts',
    'lib/ultimate-course-builder/core/build-runner.ts',
    'lib/ultimate-course-builder/core/repair-router.ts',
  ] : [];
  const ranked = tree.filter(entry => entry.type === 'blob' && !binaryFixture.test(entry.path)).map(({path}) => {
    // Keep compound tokens, but also match natural-language diagnostics against
    // PascalCase/camelCase source filenames (including acronym boundaries).
    const parts = discoveryPathTerms(path);
    const priority = producers.indexOf(path);
    // The current diagnostic query must outweigh generic goal words such as
    // lesson, quality and tests. Exact paths remain hints from this tree only.
    const groupScores = failureGroups ? failedCheckSourceScores(failureGroups, parts) : null;
    const sourceScore = groupScores ? Math.max(0, ...groupScores) :
      terms.filter(term => parts.has(term)).length * 4 +
      context.filter(term => parts.has(term)).length / 4;
    // Application producer code beats generic legacy tests unless a specific
    // test was named by trusted diagnostic evidence.
    const score = queryFailures.has(path) ? 400 : queryExact.has(path) ? 300 : namedFiles.has(path.split('/').pop()) ? 250 : contextExact.has(path) ? 200 : priority >= 0 ? 100-priority :
      surfaces.has(path) ? 90 : sourceScore - (path.startsWith('tests/') ? 6 : 0);
    const directEvidence = queryFailures.has(path) || queryExact.has(path) ||
      namedFiles.has(path.split('/').pop()) || contextExact.has(path) || priority >= 0 || surfaces.has(path);
    return {path,score,groupScores,directEvidence};
  }).filter(entry => entry.score > 0)
    .sort((a,b) => b.score-a.score ||
      (a.score === 400 ? queryFailures.get(a.path)-queryFailures.get(b.path) : 0) ||
      a.path.length-b.path.length || a.path.localeCompare(b.path));
  // Preserve at least one discoverable source for each independently failed
  // feature before the twelve-path cap. Exact diagnostic files still lead.
  // Ineligible docs/infra paths cannot consume a feature's reserved hint and
  // then disappear when the caller persists its authorized source inventory.
  const owners = (failureGroups ?? []).flatMap((group, index) => {
    if (!group.scope.length) return [];
    const first = ranked.find(entry => entry.groupScores[index] > 0 &&
      rememberSourcePaths([], [entry.path]).length > 0);
    return first ? [first] : [];
  });
  return [...new Set([
    ...(owners.length ? ranked.filter(entry => entry.directEvidence) : []),
    ...owners,
    ...ranked,
  ].map(entry => entry.path))].slice(0,12);
}

/** Keep a bounded inventory independently of the rolling inference observations. */
export function rememberSourcePaths(previous = [], paths = []) {
  return [...new Set([...paths, ...previous].filter(path => typeof path === 'string' &&
    path.length <= 256 && DISCOVERABLE_REPAIR_SOURCE.test(path) &&
    !path.includes('..') && !path.includes('/.') && !binaryFixture.test(path)))].slice(0,64);
}

// Shrink excerpt slices at UTF-16 surrogate boundaries. Never expand a slice:
// the caller's read budget is measured in code units.
function excerptSlice(content, start, end) {
  const splitsPair = index => content.charCodeAt(index - 1) >= 0xD800 &&
    content.charCodeAt(index - 1) <= 0xDBFF &&
    content.charCodeAt(index) >= 0xDC00 && content.charCodeAt(index) <= 0xDFFF;
  if (splitsPair(start)) start += 1;
  if (splitsPair(end)) end -= 1;
  return content.slice(start, Math.max(start, end));
}

/** Expose a relevant middle section without exceeding the source read budget. */
export function focusedSourceExcerpt(content, task = '', limit = 16000) {
  if (content.length <= limit) return content;
  const symbols = [...new Set(String(task).match(/\b[A-Z][A-Z0-9_]{5,}\b/g) ?? [])];
  const stages = ['synchronization','natural_narration','lesson_film_render'].filter(stage => task.includes(stage));
  // TypeScript diagnostics often name a lower/camel-case identifier. Preserve
  // that exact identifier as a read hint when retry evidence contains it,
  // rather than discarding the failing block in the middle of a large file.
  const compilerSymbols = new Set();
  for (const match of String(task).matchAll(
    /\bTS(?:2304|2552):\s+Cannot find name '([A-Za-z_$][A-Za-z0-9_$]*)'|\bTS(?:2339|2551):\s+Property '([A-Za-z_$][A-Za-z0-9_$]*)' does not exist|\bTS(?:2305|2614|2724):\s+Module [^\r\n]+? has no exported member '([A-Za-z_$][A-Za-z0-9_$]*)'|\bTS2724:\s+'[^\r\n]+?' has no exported member named '([A-Za-z_$][A-Za-z0-9_$]*)'|\bTS2459:\s+Module [^\r\n]+? declares '([A-Za-z_$][A-Za-z0-9_$]*)' locally, but it is not exported/g
  )) {
    compilerSymbols.add(match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]);
    if (compilerSymbols.size >= 16) break;
  }
  const marker = '\n…[source excerpt omitted]…\n';
  const headEnd = Math.floor(limit/2)-marker.length;
  const tailStart = content.length-Math.floor(limit/2);
  // Search only for hints not already completely visible in the compact
  // excerpt. A declaration in the head must not hide a later diagnostic use.
  let anchor;
  for (const term of compilerSymbols) {
    const pattern = new RegExp('(?<![A-Za-z0-9_$])' + term.replace(/\$/g, '\\$') + '(?![A-Za-z0-9_$])', 'g');
    pattern.lastIndex = Math.max(0, headEnd-term.length+1);
    const match = pattern.exec(content);
    if (match && match.index < tailStart) {
      anchor = {index: match.index, length: term.length};
      break;
    }
  }
  if (!anchor) {
    for (const term of [...symbols, ...stages]) {
      const index = content.indexOf(term, Math.max(0, headEnd-term.length+1));
      if (index >= 0 && index < tailStart) {
        anchor = {index, length: term.length};
        break;
      }
    }
  }
  if (!anchor)
    return excerptSlice(content, 0, headEnd) + marker +
      excerptSlice(content, tailStart, content.length);
  const header = Math.min(512, Math.floor(limit/8)), tail = Math.floor(limit/8);
  const window = limit-header-tail-marker.length*2;
  // Keep the focused window disjoint from the trailing excerpt.
  const start = Math.min(content.length-tail-window,
    Math.max(header, anchor.index-Math.min(512, Math.floor(window/3))));
  return excerptSlice(content, 0, header) + marker + excerptSlice(content, start, start+window) + marker +
    excerptSlice(content, content.length-tail, content.length);
}
