import assert from 'node:assert/strict';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { prepareLmsDevFlight } from './prepare-lms-dev-flight.mjs';

const appRequire = createRequire(new URL('../apps/lms/package.json', import.meta.url));

test('the installed Next dev encoder round-trips an error with an empty stack', async t => {
  const packageFile = appRequire.resolve('next/package.json');
  const installed = dirname(packageFile);
  const relativeRuntime = 'dist/compiled/next-server/app-page.runtime.dev.js';
  const fixture = await mkdtemp(join(tmpdir(), 'lms-flight-'));
  t.after(() => rm(fixture, { force: true, recursive: true }));

  const fixturePackage = join(fixture, 'package.json');
  const runtime = join(fixture, relativeRuntime);
  const storeFile = join(fixture, 'immutable-store-entry');
  await mkdir(dirname(runtime), { recursive: true });
  await copyFile(packageFile, fixturePackage);
  await copyFile(join(installed, relativeRuntime), storeFile);
  const original = await readFile(storeFile);
  await link(storeFile, runtime);
  await symlink(dirname(installed), join(fixture, 'node_modules'), 'junction');

  await Promise.all([prepareLmsDevFlight(fixturePackage), prepareLmsDevFlight(fixturePackage)]);
  assert.deepEqual(await readFile(storeFile), original, 'the store hardlink retains its original bytes');
  const prepared = await stat(runtime);
  await prepareLmsDevFlight(fixturePackage);
  assert.equal((await stat(runtime)).ino, prepared.ino, 'a second startup must reuse the prepared file');

  const { vendored } = appRequire(runtime);
  const { React, ReactServerDOMWebpackServer } = vendored['react-rsc'];
  const { ReactServerDOMWebpackClient } = vendored['react-ssr'];
  const capture = new Error('react-stack-top-frame');
  capture.stack = 'Error: react-stack-top-frame';
  function Editor() {
    return React.createElement('h1', null, 'Saved resume');
  }
  const serverStream = ReactServerDOMWebpackServer.renderToReadableStream(React.createElement(Editor, { capture }), {});
  const page = await ReactServerDOMWebpackClient.createFromReadableStream(serverStream, {
    serverConsumerManifest: { moduleMap: null, serverModuleMap: null, moduleLoading: null },
  });
  assert.equal(page.type, 'h1');
  assert.equal(page.props.children, 'Saved resume');
});

test('the backport ignores other versions and rejects a modified pinned runtime', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'lms-flight-version-'));
  t.after(() => rm(fixture, { force: true, recursive: true }));
  const pkg = join(fixture, 'package.json');
  await writeFile(pkg, '{"version":"16.0.0"}');
  await prepareLmsDevFlight(pkg);
  await writeFile(pkg, '{"version":"15.5.29"}');
  const runtime = join(fixture, 'dist/compiled/next-server/app-page.runtime.dev.js');
  await mkdir(dirname(runtime), { recursive: true });
  await writeFile(runtime, 'different content');
  await assert.rejects(prepareLmsDevFlight(pkg), /Unrecognized Next 15\.5\.29/);
  assert.equal(await readFile(runtime, 'utf8'), 'different content');
});
