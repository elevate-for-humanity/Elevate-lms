import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { verifyBilling } from './preflight-billing.mjs';
const project = 'elegant-racer-299721';
const active = { projectId: project, billingEnabled: true, billingAccountName: 'billingAccounts/private' };
const options = request => ({ token: () => 'test-token', request });

test('active billing passes over the exact read-only API without exposing the account', async () => {
  const result = await verifyBilling(project, options(async (url, init) => {
    assert.equal(url, `https://cloudbilling.googleapis.com/v1/projects/${project}/billingInfo`);
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, 'Bearer test-token');
    return Response.json(active);
  }));
  assert.deepEqual(result, { project, billingEnabled: true });
});

test('disabled, unlinked, malformed, and wrong-project billing fail closed', async () => {
  for (const body of [{ ...active, billingEnabled: false }, { ...active, billingAccountName: '' }]) {
    await assert.rejects(verifyBilling(project, options(async () => Response.json(body))), /BILLING_DISABLED_OR_UNLINKED/);
  }
  for (const body of [{ ...active, projectId: 'another-project' }, {}]) {
    await assert.rejects(verifyBilling(project, options(async () => Response.json(body))), /BILLING_READ_INVALID_RESPONSE/);
  }
  await assert.rejects(verifyBilling(project, options(async () => new Response('invalid'))), /BILLING_READ_INVALID_RESPONSE/);
});

test('Google ErrorInfo is classified without logging provider messages or metadata', async () => {
  for (const reason of ['PERMISSION_DENIED', 'SERVICE_DISABLED', 'PRIVATE_PROVIDER_DETAIL']) {
    const response = Response.json({ error: { status: 'PERMISSION_DENIED', message: 'private', details: [
      { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, metadata: { account: 'private' } },
    ] } }, { status: 403 });
    await assert.rejects(verifyBilling(project, options(async () => response)), {
      message: `BILLING_READ_HTTP_403:${reason === 'SERVICE_DISABLED' ? reason : 'PERMISSION_DENIED'}`,
    });
  }
  await assert.rejects(verifyBilling('$(unsafe)', { token: () => assert.fail('must not get token') }), /valid Google project/);
});

test('Google uploads require billing and identity while independent builds stay outside Google admission', () => {
  for (const [file, build, uploadName, independent = false] of [
    ['build-google-migration-images.yml', 'Build existing Dockerfile', 'Upload versioned image', true],
    ['deploy-google-marketing-trigger.yml', 'Install dependencies and validate', 'Push Marketing image'],
    ['deploy-google-course-worker.yml', 'Build existing CPU Course Builder image', 'Upload immutable worker image'],
    ['deploy-admin.yml', 'Build the Admin image', 'Upload tested Admin image', true],
    ['deploy-google-store-runtime.yml', 'Build shared commerce application for Store', 'Upload tested Store image', true],
  ]) {
    const source = readFileSync(new URL('../../.github/workflows/' + file, import.meta.url), 'utf8');
    const guard = source.indexOf('node scripts/gcp/preflight-billing.mjs');
    assert.ok(guard > 0 && guard < source.indexOf(uploadName), file);
    assert.ok(independent ? source.indexOf(build) < guard : guard < source.indexOf(build), file);
    assert.ok(source.indexOf('google-github-actions/auth@v3') < guard, file);
    const refresh = source.indexOf('Refresh Google credentials after build');
    assert.ok(refresh > source.indexOf(build) && refresh < source.indexOf(uploadName), file);
  }
  assert.match(readFileSync(new URL('../../.dockerignore', import.meta.url), 'utf8'), /^\*\*\/gha-creds-\*\.json$/m);
  const imageWorkflow=readFileSync(new URL('../../.github/workflows/build-google-migration-images.yml', import.meta.url), 'utf8');
  const imageConcurrency=imageWorkflow.slice(imageWorkflow.indexOf('concurrency:'),imageWorkflow.indexOf('jobs:'));
  assert.match(imageConcurrency, /group: google-image-/);
  assert.match(imageConcurrency, /cancel-in-progress: false/, 'new source must not cancel a built image during authenticated upload');
});
test('retired provider deletion jobs cannot run when changes reach main', () => {
  for (const file of ['purge-all-gpu-resources.yml', 'delete-stuck-gpu-volume.yml', 'delete-legacy-gpu-build-service.yml']) {
    const workflow = new URL('../../.github/workflows/' + file, import.meta.url);
    // A removed retired-provider job cannot execute. If retained for evidence,
    // it must still carry the explicit false guard.
    if (!existsSync(workflow)) continue;
    const source = readFileSync(workflow, 'utf8');
    assert.match(source, /jobs:\n  [\w-]+:\n    #[^\n]+\n    if: \$\{\{ false \}\}/, file);
  }
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['deploy:studio-browser'], 'node scripts/gcp/deploy-studio-browser.mjs');
});
