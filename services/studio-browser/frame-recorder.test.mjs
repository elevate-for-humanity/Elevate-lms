import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BrowserFileStore } from './browser-file-store.mjs';
import {
  BrowserFrameRecorder,
  clampRecordingIntervalMs,
  RECORDING_DEFAULT_INTERVAL_MS,
  RECORDING_MAX_INTERVAL_MS,
  RECORDING_MIN_INTERVAL_MS,
} from './frame-recorder.mjs';

async function fixture(t, { maxFrames } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-recorder-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new BrowserFileStore({
    secret: 'fixture-secret',
    directory: path.join(root, 'private'),
  });
  const recorder = new BrowserFrameRecorder({
    store,
    ownerId: 'owner-a',
    scratchDir: root,
    ...(maxFrames ? { maxFrames } : {}),
  });
  return { root, store, recorder };
}

const jpeg = (label) => Buffer.from(`jpeg-bytes-${label}`);

test('recorded frames persist encrypted, owner-scoped, and read back byte-exact', async (t) => {
  const { recorder, store } = await fixture(t);
  const first = await recorder.recordFrame(jpeg('one'), new Date('2026-12-24T22:00:00.000Z'));
  const second = await recorder.recordFrame(jpeg('two'), new Date('2026-12-24T22:00:01.000Z'));
  assert.ok(first && second);
  assert.equal(first.createdAt, '2026-12-24T22:00:00.000Z');
  assert.deepEqual(
    recorder.entries().map((frame) => frame.id),
    [first.id, second.id],
  );
  // The stored blob is encrypted at rest — the plaintext never lands.
  const raw = await fs.readFile(store.file('owner-a', first.id));
  assert.ok(!raw.includes(jpeg('one')));
  const read = await recorder.readFrame(first.id);
  assert.equal(read.bytes.toString(), 'jpeg-bytes-one');
  assert.equal(read.contentType, 'image/jpeg');
  assert.equal(recorder.summary().framesRecorded, 2);
  assert.equal(recorder.summary().framesRetained, 2);
});

test("one owner's recorder cannot read another owner's frames", async (t) => {
  const { root, store } = await fixture(t);
  const mine = new BrowserFrameRecorder({ store, ownerId: 'owner-a', scratchDir: root });
  const entry = await mine.recordFrame(jpeg('private'));
  const other = new BrowserFrameRecorder({ store, ownerId: 'owner-b', scratchDir: root });
  // The other owner's manifest is empty, so the frame id is unknown…
  assert.equal(await other.readFrame(entry.id), null);
  // …and even with the manifest entry transplanted, the store's
  // owner-bound encryption refuses the read.
  other.frames.push(entry);
  assert.equal(await other.readFrame(entry.id), null);
});

test('ring bound keeps the newest frames and counts every recorded frame', async (t) => {
  const { recorder } = await fixture(t, { maxFrames: 3 });
  const kept = [];
  for (let i = 0; i < 5; i += 1) {
    kept.push(await recorder.recordFrame(jpeg(`f${i}`), new Date(Date.UTC(2026, 11, 24, 22, 0, i))));
  }
  assert.equal(recorder.entries().length, 3);
  assert.deepEqual(
    recorder.entries().map((frame) => frame.id),
    kept.slice(2).map((frame) => frame.id),
  );
  assert.equal(recorder.summary().framesRecorded, 5);
  assert.equal(recorder.summary().framesRetained, 3);
  // A trimmed frame is no longer readable through this recorder.
  assert.equal(await recorder.readFrame(kept[0].id), null);
  const newest = await recorder.readFrame(kept[4].id);
  assert.equal(newest.bytes.toString(), 'jpeg-bytes-f4');
});

test('unavailable store degrades to a no-op recorder instead of throwing', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'frame-recorder-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  // No directory configured → BrowserFileStore.file() throws the
  // boundary error on save; the recorder must absorb it.
  const store = new BrowserFileStore({ secret: 'fixture-secret', directory: undefined });
  const recorder = new BrowserFrameRecorder({ store, ownerId: 'owner-a', scratchDir: root });
  assert.equal(await recorder.recordFrame(jpeg('lost')), null);
  assert.equal(recorder.summary().available, false);
  assert.equal(recorder.summary().framesDropped, 1);
  const noStore = new BrowserFrameRecorder({ store: null, ownerId: 'owner-a', scratchDir: root });
  assert.equal(await noStore.recordFrame(jpeg('lost')), null);
  assert.equal(noStore.summary().available, false);
});

test('empty frames are dropped, never stored', async (t) => {
  const { recorder } = await fixture(t);
  assert.equal(await recorder.recordFrame(Buffer.alloc(0)), null);
  assert.equal(recorder.summary().framesRecorded, 0);
  assert.equal(recorder.summary().framesDropped, 1);
});

test('recording interval clamps to the supported bounds', () => {
  assert.equal(clampRecordingIntervalMs(undefined), RECORDING_DEFAULT_INTERVAL_MS);
  assert.equal(clampRecordingIntervalMs('nonsense'), RECORDING_DEFAULT_INTERVAL_MS);
  assert.equal(clampRecordingIntervalMs(1), RECORDING_MIN_INTERVAL_MS);
  assert.equal(clampRecordingIntervalMs(60_000), RECORDING_MAX_INTERVAL_MS);
  assert.equal(clampRecordingIntervalMs(1500), 1500);
});
