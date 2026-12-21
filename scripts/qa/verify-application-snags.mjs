import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const roles = ['learner', 'apprentice', 'host shop', 'program holder'];

export function verifyApplicationSnags(report) {
  const results = new Map();
  function visit(suite) {
    for (const child of suite.suites ?? []) visit(child);
    for (const spec of suite.specs ?? []) {
      const role = spec.title.split(':')[0];
      if (!roles.includes(role)) throw Error('Unexpected synthetic test ' + role);
      if (results.has(role)) throw Error('Duplicate synthetic role ' + role);
      const [test] = spec.tests;
      const passed = spec.tests.length === 1 && test.projectName === 'desktop-chrome' &&
        test.expectedStatus === 'passed' && test.status === 'expected' &&
        test.results.length === 1 && test.results[0].status === 'passed';
      results.set(role, passed ? 'passed' : 'failed or skipped');
    }
  }
  visit(report);
  const summary = roles.map(role => role + ' — ' + (results.get(role) ?? 'missing')).join(', ');
  const stats = report.stats;
  if (report.errors?.length || stats?.expected !== roles.length || stats.skipped !== 0 ||
      stats.unexpected !== 0 || stats.flaky !== 0 || roles.some(role => results.get(role) !== 'passed')) {
    throw Error('Incomplete synthetic acceptance. ' + summary);
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(verifyApplicationSnags(JSON.parse(readFileSync('application-snags-synthetic.json', 'utf8'))));
}
