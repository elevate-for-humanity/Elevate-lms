import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../../.github/workflows/deploy-google-store-runtime.yml', import.meta.url), 'utf8');
test('Store uses the explicit second-generation runtime while retaining health probes and zero-traffic deployment', () => {
  const deploy = source.slice(source.indexOf('      - name: Deploy Store with HTTP probes and idle scale-to-zero'), source.indexOf('      - name: Verify and activate the exact Store candidate'));
  assert.match(deploy, /--execution-environment=gen2/);
  // Candidate creation goes through the commit-stamping script, which only
  // PATCHes the service template and therefore cannot move traffic; the
  // retired `gcloud run services update ... --no-traffic` invocation is
  // gone, so the zero-traffic property is asserted on the stamping path
  // itself: this step must contain no traffic operation at all. Traffic
  // moves only in the activation step, after exact verification.
  assert.match(deploy, /update-candidate-image\.mjs/);
  assert.doesNotMatch(deploy, /update-traffic|--to-revisions/);
  assert.match(deploy, /--startup-probe=httpGet\.path=\/api\/ping/);
  assert.match(deploy, /--liveness-probe=httpGet\.path=\/api\/ping/);
  assert.match(deploy, /--min-instances=0/);
  assert.match(deploy, /--max-instances=1/);
});
test('Store collects the exact attempted revision after startup, activation, or live verification failure', () => {
  const diagnostics = source.indexOf('      - name: Collect exact failed Store revision logs');
  assert.ok(diagnostics > source.indexOf('      - name: Verify Store identity, dependencies, storefront and traffic'));
  const block = source.slice(diagnostics, source.indexOf('      - uses: actions/upload-artifact', diagnostics));
  assert.match(block, /failure\(\) && steps\.deploy\.outputs\.revision != ''/);
  assert.doesNotMatch(block, /steps\.deploy\.outcome == 'failure'/);
  assert.match(block, /FAILED_SERVICE: elevate-store/);
  assert.match(block, /FAILED_REVISION: \$\{\{ steps\.deploy\.outputs\.revision \}\}/);
});
test('exact Store diagnostic artifacts survive activation failures', () => {
  const artifact = source.slice(source.lastIndexOf('      - uses:', source.indexOf('name: store-revision-')));
  assert.match(artifact, /failure\(\) && steps\.deploy\.outputs\.revision != ''/);
  assert.doesNotMatch(artifact.slice(0, 140), /steps\.deploy\.outcome == 'failure'/);
});
