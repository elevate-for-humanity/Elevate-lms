import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Frame recording for studio browser sessions (Dec 24, 2026).
 *
 * The browser service has always been able to CAPTURE frames — the
 * MJPEG stream (`GET /sessions/:id/stream`) screenshots the page on an
 * interval — but capture only ran while a stream viewer was attached
 * and the frames were never persisted: they were written to the
 * viewer's response and forgotten. This recorder is the persistence
 * half of that same capture path. When recording is enabled on a
 * session, the server captures frames on the recording interval
 * whether or not anyone is watching, and every frame is saved through
 * the existing owner-scoped, encrypted BrowserFileStore (the store
 * that already persists session downloads per owner), so a session's
 * frames survive the session and belong to exactly one owner.
 *
 * The manifest this class maintains is the restore manifest for the
 * store: { id, fileName, size, contentType, createdAt } per frame,
 * plus the capture order. Reading a frame back goes through
 * BrowserFileStore.restore, which verifies the encrypted bytes against
 * the manifest before releasing them.
 */

export const RECORDING_MIN_INTERVAL_MS = 250;
export const RECORDING_MAX_INTERVAL_MS = 30_000;
export const RECORDING_DEFAULT_INTERVAL_MS = 1_000;
/** Ring bound: at the default 1s interval this is 30 minutes of frames. */
export const RECORDING_MAX_FRAMES = 1_800;

export function clampRecordingIntervalMs(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return RECORDING_DEFAULT_INTERVAL_MS;
  return Math.min(RECORDING_MAX_INTERVAL_MS, Math.max(RECORDING_MIN_INTERVAL_MS, Math.floor(parsed)));
}

const boundaryInvalid = (error) =>
  error instanceof Error && error.message === 'BROWSER_FILE_BOUNDARY_INVALID';

export class BrowserFrameRecorder {
  /**
   * @param {object} input
   * @param {import('./browser-file-store.mjs').BrowserFileStore | null} input.store
   *   The owner-scoped file store. May be null (or unconfigured) when
   *   the service runs without a file directory — recording then
   *   reports itself unavailable instead of failing the session.
   * @param {string} input.ownerId Session owner the frames belong to.
   * @param {string} [input.scratchDir] Writable directory for the
   *   brief plaintext staging each frame goes through before the
   *   store encrypts it (the session's own download dir in server.mjs).
   * @param {number} [input.maxFrames] Ring bound for retained frames.
   */
  constructor({ store, ownerId, scratchDir, maxFrames } = {}) {
    this.store = store ?? null;
    this.ownerId = typeof ownerId === 'string' ? ownerId : '';
    this.scratchDir = scratchDir || os.tmpdir();
    this.maxFrames =
      Number.isSafeInteger(maxFrames) && maxFrames > 0 ? maxFrames : RECORDING_MAX_FRAMES;
    this.frames = [];
    this.framesRecorded = 0;
    this.framesDropped = 0;
    this.unavailable = !this.store || !this.ownerId;
  }

  /**
   * Persist one captured JPEG frame. Returns the manifest entry, or
   * null when the frame could not be kept (store unavailable or the
   * ring trimmed it is NOT a null case — trimming still returns the
   * entry for the frame just recorded).
   */
  async recordFrame(image, capturedAt = new Date()) {
    if (this.unavailable || !Buffer.isBuffer(image) || image.length === 0) {
      this.framesDropped += 1;
      return null;
    }
    const id = crypto.randomUUID();
    const createdAt =
      capturedAt instanceof Date && !Number.isNaN(capturedAt.getTime())
        ? capturedAt.toISOString()
        : new Date().toISOString();
    const fileName = `frame-${createdAt.replace(/[:.]/g, '-')}-${id.slice(0, 8)}.jpg`;
    const staging = path.join(this.scratchDir, `.recording-${id}.jpg`);
    try {
      await fs.writeFile(staging, image, { mode: 0o600 });
      const saved = await this.store.save(this.ownerId, {
        id,
        filePath: staging,
        fileName,
        contentType: 'image/jpeg',
        createdAt,
      });
      const entry = {
        id: saved.id,
        fileName: saved.fileName,
        size: saved.size,
        contentType: saved.contentType || 'image/jpeg',
        createdAt: saved.createdAt || createdAt,
      };
      this.frames.push(entry);
      this.framesRecorded += 1;
      // Ring bound: the oldest frames leave the manifest first. Their
      // encrypted blobs stay in the store (the store has no delete);
      // they are simply no longer part of this recording.
      while (this.frames.length > this.maxFrames) this.frames.shift();
      return entry;
    } catch (error) {
      if (boundaryInvalid(error)) this.unavailable = true;
      this.framesDropped += 1;
      return null;
    } finally {
      await fs.rm(staging, { force: true }).catch(() => undefined);
    }
  }

  /** Manifest entries in capture order (oldest first). */
  entries() {
    return this.frames.map((frame) => ({ ...frame }));
  }

  summary() {
    return {
      available: !this.unavailable,
      framesRecorded: this.framesRecorded,
      framesDropped: this.framesDropped,
      framesRetained: this.frames.length,
    };
  }

  /**
   * Read one recorded frame's bytes back through the store (which
   * verifies integrity and owner scope). Returns null for an unknown
   * frame id or an unavailable store.
   */
  async readFrame(id) {
    const entry = this.frames.find((frame) => frame.id === id);
    if (!entry || this.unavailable) return null;
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-frame-read-'));
    try {
      const restored = await this.store.restore(this.ownerId, [entry], directory);
      const item = restored.get(entry.id);
      if (!item) return null;
      const bytes = await fs.readFile(item.filePath);
      return { bytes, contentType: entry.contentType, fileName: entry.fileName, createdAt: entry.createdAt };
    } catch {
      return null;
    } finally {
      await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
