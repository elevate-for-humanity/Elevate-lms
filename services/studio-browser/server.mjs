import {isPrivateAddress,createBrowserEgress} from './cdp-egress.mjs';
export {isPrivateAddress} from './cdp-egress.mjs';
import { readBrowserSnapshot } from './cdp-snapshot.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import dns from 'node:dns/promises';
import net from 'node:net';
import { execFile, spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { launchBrowser } from './cdp-browser.mjs';
import { artifactDirectory, listArtifacts, readArtifact, createArtifact } from './workspace-artifacts.mjs';
import { pushWorkspaceRepository } from './repository-push.mjs';
import { commandArguments } from './command-arguments.mjs';
import { ProviderSessionStore } from './provider-session-store.mjs';
import {WorkspaceCheckpoint} from './workspace-checkpoint.mjs';
import {synchronizeWorkspaceWithCheckpoint,syncWorkspaceRepository} from './repository-sync.mjs';
import {BrowserFileStore} from './browser-file-store.mjs';
import {GcsWorkspaceObjects} from './gcs-workspace-objects.mjs';
import {BrowserWorkspaceStore} from './browser-workspace-store.mjs';
import {TerminalSessions,TerminalSessionError} from './terminal-sessions.mjs';
import { retireBrowserSession } from './session-retirement.mjs';
import { browserSessionExpired } from './session-expiration.mjs';
import { requiresHumanVerification, redactBrowserEvidence } from './provider-verification.mjs';
import { prepareCourseVideoDownload } from './course-video-download.mjs';
import { runLearnerTest, credentialMatches, learnerSetupReady } from './learner-runthrough.mjs';
import { BrowserFrameRecorder, clampRecordingIntervalMs } from './frame-recorder.mjs';

const execFileAsync = promisify(execFile);

const port = Number(process.env.PORT || 3100);
const sharedSecret = process.env.STUDIO_BROWSER_SECRET || '';
const adminOrigin =
  process.env.STUDIO_BROWSER_ADMIN_ORIGIN || 'https://admin.elevateforhumanity.org';
const sessionTtlMs = Math.min(8 * 60 * 60_000, Math.max(15 * 60_000, Number(process.env.STUDIO_BROWSER_SESSION_TTL_MS || 60 * 60_000)));
const maxSessions = Number(process.env.STUDIO_BROWSER_MAX_SESSIONS || 4);
const heartbeatIntervalMs = Math.max(
  5_000,
  Number(process.env.STUDIO_BROWSER_HEARTBEAT_INTERVAL_MS || 30_000),
);
const heartbeatTimeoutMs = Math.max(
  1_000,
  Number(process.env.STUDIO_BROWSER_HEARTBEAT_TIMEOUT_MS || 5_000),
);
const frameIntervalMs = Math.min(
  1000,
  Math.max(100, Number(process.env.STUDIO_BROWSER_FRAME_INTERVAL_MS || 160)),
);
const frameQuality = Math.min(
  80,
  Math.max(35, Number(process.env.STUDIO_BROWSER_FRAME_QUALITY || 60)),
);
// Empty = any public host. Private, loopback and metadata addresses are always
// rejected by validatePublicTarget. Set a comma list to restrict navigation.
const allowedDomains = (
  process.env.STUDIO_BROWSER_ALLOWED_DOMAINS || ''
)
  .split(',')
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);
const sessions = new Map();
const providerSessionCreations = new Map();
const providerSessions = new ProviderSessionStore({
  secret: sharedSecret,
  directory: process.env.STUDIO_BROWSER_AUTH_STATE_DIR || undefined,
});
const browserWorkspaces=new BrowserWorkspaceStore({secret:sharedSecret,directory:process.env.STUDIO_BROWSER_AUTH_STATE_DIR?path.join(process.env.STUDIO_BROWSER_AUTH_STATE_DIR,'browser-workspaces'):undefined});
const browserFiles=new BrowserFileStore({secret:sharedSecret,directory:process.env.STUDIO_BROWSER_AUTH_STATE_DIR?path.join(process.env.STUDIO_BROWSER_AUTH_STATE_DIR,'browser-files'):undefined});
async function saveBrowserWorkspace(session){
  if(session.restoring)return;
  await providerSessions.save(session.providerScope,session.context);
  if(browserFiles.directory&&/^[a-zA-Z0-9_-]{1,128}$/.test(session.ownerId||'')){
    const ready=[...(session.downloads?.values()||[])].filter(item=>item.status==='ready'||item.durablePending===true);
    if(ready.length>200)throw Error('BROWSER_FILE_LIMIT_EXCEEDED');
    session.persistedDownloads=await Promise.all(ready.map(item=>browserFiles.save(session.ownerId,item)));
  }
  await browserWorkspaces.save(session);
}
let learnerTestRunning = false;
const learnerTests = new Map();
const foundationFixtures = new Map();
const workspaceRoot = process.env.STUDIO_WORKSPACE_ROOT || '/workspace/project';
// Cloud Run requires durable object storage; local browser fixtures have no cloud credentials.
const workspaceObjects=(process.env.K_SERVICE||process.env.STUDIO_WORKSPACE_STORAGE==='gcs')?new GcsWorkspaceObjects({prefix:process.env.STUDIO_WORKSPACE_OBJECT_PREFIX||'workspaces/admin-repository-v1'}):null;
const workspaceCheckpoint=workspaceObjects?new WorkspaceCheckpoint({root:workspaceRoot,secret:sharedSecret,objects:workspaceObjects}):null;
let workspaceRecovery={ready:!workspaceCheckpoint,persistent:Boolean(workspaceCheckpoint),state:workspaceCheckpoint?'restoring':'volatile'};
async function ensureWorkspaceReady({mutation=false}={}){
  if(!workspaceRecovery.ready)throw new BrowserServiceError('workspace_recovery_unavailable',503);
  if(mutation&&workspaceCheckpoint){
    await workspaceCheckpoint.pending;
    const current=await workspaceObjects.readManifest();
    if(String(current?.generation||'0')!==workspaceCheckpoint.generation)throw new BrowserServiceError('workspace_checkpoint_conflict',503);
  }
}
async function checkpointWorkspace(){
  await ensureWorkspaceReady();
  if(!workspaceCheckpoint)return {persistent:false,changed:false};
  try{const result=await workspaceCheckpoint.checkpoint();workspaceRecovery={...workspaceRecovery,lastSavedAt:new Date().toISOString(),lastSaveError:null};return {...result,persistent:true};}
  catch(error){
    // Keep credentials, paths and provider response bodies out of logs. Preserve
    // a bounded failure category so storage faults and concurrent edits can be
    // diagnosed without treating every failure as an unavailable worker.
    const code=/^WORKSPACE_[A-Z_]+$/.test(String(error?.message||''))?error.message:
      Number.isInteger(error?.code)?'WORKSPACE_STORAGE_'+error.code:'WORKSPACE_CHECKPOINT_FAILURE';
    console.error(JSON.stringify({event:'workspace_checkpoint_failed',code}));
    workspaceRecovery={...workspaceRecovery,lastSaveError:'workspace_checkpoint_unavailable',lastSaveCode:code};
    throw new BrowserServiceError('workspace_checkpoint_unavailable',503);
  }
}

// Any installed binary may run inside the isolated workspace (bash was already
// allowed, so a name list was never a boundary). Set STUDIO_EXEC_MAX_TIMEOUT_MS
// to tune the longest command; default 30 minutes.
const execMaxTimeoutMs = Math.max(1_000, Number(process.env.STUDIO_EXEC_MAX_TIMEOUT_MS) || 30 * 60_000);
let shuttingDown = false;

function authorizedService(req) {
  const supplied = String(req.headers['x-studio-browser-secret'] || '');
  if (!sharedSecret || !supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(sharedSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeWorkspacePath(relative = '') {
  const clean = String(relative || '').replace(/^\/+/, '');
  const resolved = path.resolve(workspaceRoot, clean);
  if (resolved !== workspaceRoot && !resolved.startsWith(workspaceRoot + path.sep))
    throw new BrowserServiceError('invalid_workspace_path', 400);
  return resolved;
}

async function listWorkspace(relative = '') {
  const dir = safeWorkspacePath(relative);
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.name !== 'node_modules' && entry.name !== '.git').slice(0, 500).map(async (entry) => {
    const full = path.join(dir, entry.name);
    const stat = await fs.promises.stat(full);
    return { name: entry.name, type: entry.isDirectory() ? 'directory' : 'file', size: stat.size, modifiedAt: stat.mtime.toISOString() };
  }));
}

const terminalSessions = new TerminalSessions({
  secret:sharedSecret,cwd:workspaceRoot,
  directory:process.env.STUDIO_TERMINAL_STATE_DIR||(process.env.STUDIO_BROWSER_AUTH_STATE_DIR?path.join(process.env.STUDIO_BROWSER_AUTH_STATE_DIR,'terminals'):undefined),
});
// The Admin proxy supplies the authenticated operator; clients never choose it
// through request bodies. Legacy service callers remain in a separate namespace.
const terminalOwner=req=>String(req.headers['x-studio-operator-id']||'legacy');

function createTerminalSession(owner){
  return terminalSessions.create(owner);
}

async function ensureRepository(body = {}) {
  await ensureWorkspaceReady({mutation:true});
  const repoUrl = String(body.repoUrl || process.env.STUDIO_REPOSITORY_URL || '');
  const branch = String(body.branch || process.env.STUDIO_REPOSITORY_BRANCH || 'main');
  if (!repoUrl) throw new BrowserServiceError('repository_not_configured', 503);
  return synchronizeWorkspaceWithCheckpoint({
    checkout: () => syncWorkspaceRepository({ root: workspaceRoot, repoUrl, branch }),
    checkpoint: checkpointWorkspace,
    log: entry => console.error(JSON.stringify(entry)),
  });
}

async function executeWorkspaceCommand(body, owner = 'legacy') {
  await ensureWorkspaceReady({mutation:true});
  const command = String(body.command || '').trim();
  if (!command) throw new BrowserServiceError('command_required', 400);
  let argv;
  try { argv = Array.isArray(body.args) ? [command, ...body.args.map(String)] : commandArguments(command); }
  catch (error) { throw new BrowserServiceError(error.message, 400); }
  const [binary, ...args] = argv;
  if (!/^[\w.+-]+$/.test(binary)) throw new BrowserServiceError('command_not_allowed', 400);
  const cwd = safeWorkspacePath(String(body.cwd || ''));
  let result;
  try { result = await execFileAsync(binary, args, {
    cwd,
    timeout: Math.min(execMaxTimeoutMs, Math.max(1_000, Number(body.timeoutMs || 30_000))),
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env, HOME: '/home/studio', STUDIO_EXPORT_DIR: artifactDirectory(workspaceRoot, owner) },
  }); } catch (error) {
    // Failed commands can still write files. Save them without replaying the command.
    try { await checkpointWorkspace(); } catch {
      throw new BrowserServiceError('workspace_checkpoint_unavailable',503);
    }
    throw error;
  }
  await checkpointWorkspace();
  return { stdout: result.stdout, stderr: result.stderr, exitCode: 0 };
}

export class BrowserServiceError extends Error {
  constructor(code, status, options = {}) {
    super(code, options);
    this.name = 'BrowserServiceError';
    this.code = code;
    this.status = status;
  }
}

function sanitizeReason(error) {
  const text = error instanceof Error ? error.message : String(error || 'unknown failure');
  return text
    .replace(/https?:\/\/[^\s]+/gi, '[url]')
    .replace(/(token|secret|cookie|authorization)\s*[=:]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 240);
}

function isInfrastructureFailure(error) {
  const text = error instanceof Error ? error.message : String(error);
  return /browser.*(closed|disconnect|unavailable)|target.*closed|has been closed/i.test(text);
}

async function withTimeout(promise, timeoutMs, code = 'browser_unavailable') {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new BrowserServiceError(code, 503)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function createBrowserLifecycleManager({
  launch = (options) => launchBrowser(options),
  onUnavailable = async () => {},
} = {}) {
  const lifecycle = {
    state: 'cold',
    generation: 0,
    launchTimestamp: null,
    lastSuccessfulHeartbeat: null,
    lastFailureTimestamp: null,
    lastFailureReason: null,
    consecutiveFailures: 0,
    restartCount: 0,
  };
  let browser;
  let launchInFlight;
  let recycleInFlight;
  let heartbeatInFlight;
  let intentionalClose = false;
  let stopped = false;

  const connected = () => Boolean(browser?.isConnected?.());
  const fail = (error) => {
    lifecycle.state = 'failed';
    lifecycle.lastFailureTimestamp = new Date().toISOString();
    lifecycle.lastFailureReason = sanitizeReason(error);
    lifecycle.consecutiveFailures += 1;
  };
  const verify = async (candidate) => {
    const context = await candidate.newContext();
    try {
      const page = await context.newPage();
      await page.close();
    } finally {
      await context.close().catch(() => undefined);
    }
  };
  const launchBrowser = async () => {
    if (stopped || shuttingDown || lifecycle.state === 'shutting_down')
      throw new BrowserServiceError('browser_unavailable', 503);
    if (connected()) return browser;
    if (launchInFlight) return launchInFlight;
    lifecycle.state = 'starting';
    launchInFlight = (async () => {
      let candidate;
      try {
        candidate = await launch({
          // The authenticated foundation probe uses expiring synthetic fixtures,
          // never arbitrary local routes or a caller-provided proxy setting.
          egressFactory:()=>createBrowserEgress({fixtureDestination:(url,method)=>['GET','HEAD'].includes(method)?foundationFixtureDestination(url):null}),
          headless: true,
          executablePath: process.env.STUDIO_BROWSER_EXECUTABLE_PATH || '/usr/bin/chromium',
          args: [
            '--disable-background-networking',
            '--disable-component-update',
            '--disable-dev-shm-usage',
            '--disable-renderer-backgrounding',
            '--no-first-run',
            '--no-sandbox',
          ],
        });
        await withTimeout(verify(candidate), heartbeatTimeoutMs);
        if (stopped || shuttingDown) throw new BrowserServiceError('browser_unavailable', 503);
        browser = candidate;
        lifecycle.generation += 1;
        lifecycle.launchTimestamp = new Date().toISOString();
        lifecycle.lastSuccessfulHeartbeat = lifecycle.launchTimestamp;
        lifecycle.consecutiveFailures = 0;
        lifecycle.lastFailureReason = null;
        lifecycle.state = 'ready';
        candidate.on('disconnected', () => {
          if (candidate !== browser || intentionalClose || shuttingDown) return;
          fail(new Error('Chromium disconnected'));
          // recycle owns invalidation and records failures; never leave a
          // rejected automatic restart unobserved by the Node process.
          void recycleBrowser('browser_disconnected').catch(() => undefined);
        });
        return candidate;
      } catch (error) {
        await candidate?.close?.().catch(() => undefined);
        if (!stopped) fail(error);
        throw new BrowserServiceError('browser_unavailable', 503, { cause: error });
      } finally {
        launchInFlight = undefined;
      }
    })();
    return launchInFlight;
  };
  const recycleBrowser = async (reason = 'administrative_recycle') => {
    if (stopped || shuttingDown) throw new BrowserServiceError('browser_unavailable', 503);
    if (recycleInFlight) return recycleInFlight;
    lifecycle.state = 'recycling';
    recycleInFlight = (async () => {
      const old = browser;
      browser = undefined;
      try {
        await onUnavailable(reason);
      } finally {
        intentionalClose = true;
        await old?.close?.().catch(() => undefined);
        intentionalClose = false;
      }
      lifecycle.restartCount += 1;
      return launchBrowser();
    })().catch(error => {
      if (!stopped && lifecycle.state !== 'failed') fail(error);
      throw error;
    }).finally(() => {
      recycleInFlight = undefined;
    });
    return recycleInFlight;
  };
  const heartbeat = async () => {
    if (stopped || shuttingDown || heartbeatInFlight || recycleInFlight) return false;
    // A failed pre-warm must not strand the container in a permanent 503
    // state. Northflank can keep the process alive after a transient Chromium
    // launch failure, so the normal heartbeat is also the recovery loop.
    if (lifecycle.state !== 'ready') {
      heartbeatInFlight = launchBrowser()
        .then(() => true)
        .catch(() => false)
        .finally(() => {
          heartbeatInFlight = undefined;
        });
      return heartbeatInFlight;
    }
    heartbeatInFlight = (async () => {
      try {
        if (!connected()) throw new Error('Chromium disconnected');
        await withTimeout(verify(browser), heartbeatTimeoutMs);
        if (stopped || shuttingDown) return false;
        lifecycle.lastSuccessfulHeartbeat = new Date().toISOString();
        lifecycle.consecutiveFailures = 0;
        return true;
      } catch (error) {
        if (stopped || shuttingDown) return false;
        fail(error);
        await recycleBrowser('heartbeat_failed').catch(() => undefined);
        return false;
      } finally {
        heartbeatInFlight = undefined;
      }
    })();
    return heartbeatInFlight;
  };
  const health = () => ({
    browserState: lifecycle.state,
    browserConnected: connected(),
    browserGeneration: lifecycle.generation,
    browserLaunchTimestamp: lifecycle.launchTimestamp,
    lastSuccessfulHeartbeat: lifecycle.lastSuccessfulHeartbeat,
    restartCount: lifecycle.restartCount,
    consecutiveFailures: lifecycle.consecutiveFailures,
    lastFailureTimestamp: lifecycle.lastFailureTimestamp,
    lastFailureReason: lifecycle.lastFailureReason,
    recycling: Boolean(recycleInFlight),
  });
  const shutdown = async () => {
    stopped = true;
    lifecycle.state = 'shutting_down';
    intentionalClose = true;
    const old = browser;
    browser = undefined;
    await old?.close?.().catch(() => undefined);
    await Promise.allSettled([launchInFlight, recycleInFlight].filter(Boolean));
  };
  return { getBrowser: () => recycleInFlight || launchBrowser(), recycleBrowser, heartbeat, health, shutdown };
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', ...corsHeaders() });
  res.end(JSON.stringify(body));
}

function corsHeaders() {
  return {
    'access-control-allow-origin': adminOrigin,
    'access-control-allow-headers': 'authorization,content-type,x-studio-browser-secret,x-studio-file-name',
    'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64_000) throw new Error('Request body is too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}


function browserTarget(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new BrowserServiceError('invalid_target', 400);
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw new BrowserServiceError('invalid_target', 400);
  if (url.username || url.password) throw new BrowserServiceError('invalid_target', 400);
  if (url.port && !['80', '443'].includes(url.port))
    throw new BrowserServiceError('invalid_target', 400);
  return url;
}

async function validatePublicTarget(url,lookup) {
  const records = await lookup(url.hostname.toLowerCase(), { all: true });
  if (!records.length || records.some((record) => isPrivateAddress(record.address)))
    throw new BrowserServiceError('invalid_target', 400);
}

async function validateTarget(input, {lookup=dns.lookup}={}) {
  const url=browserTarget(input);
  const host = url.hostname.toLowerCase();
  if (
    allowedDomains.length &&
    !allowedDomains.some((domain) => host === domain || host.endsWith(`.${domain}`))
  ) {
    throw new BrowserServiceError('invalid_target', 400);
  }
  await validatePublicTarget(url,lookup);
  return url.toString();
}

export async function validateRestoredBrowserWorkspace(checkpoint, {lookup=dns.lookup}={}) {
  for(const url of checkpoint.tabs)if(url!=='about:blank')await validateTarget(url,{lookup});
  // Embedded frames have their own origins. CDP restores their storage in
  // isolated synthetic documents with every request intercepted locally; it
  // does not navigate the operator to these origins. Applying the top-level
  // domain allowlist here made a valid saved Envato session impossible to reopen.
  // Keep exact-origin syntax and private-network rejection for persisted state.
  for(const entry of checkpoint.storageState.origins){
    const url=browserTarget(entry.origin);
    if(url.origin!==entry.origin)throw new BrowserServiceError('invalid_target',400);
    await validatePublicTarget(url,lookup);
  }
}

function authorized(req, session, requestUrl) {
  const token =
    req.headers.authorization?.replace(/^Bearer\s+/i, '') || requestUrl.searchParams.get('token');
  if (!token) return false;
  const supplied = Buffer.from(token);
  const expected = Buffer.from(session.token);
  return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected);
}

async function destroySession(id, {force=false, canRetire=()=>true} = {}) {
  const session = sessions.get(id);
  if (!session) return;
  if(session.retirement) return force
    ? session.retirement.catch(()=>destroySession(id,{force:true})) : session.retirement;
  session.retirement = retireBrowserSession(session, {
    force,
    canRetire,
    saveState:()=>saveBrowserWorkspace(session),
    onForcedFailure:()=>console.warn('Provider checkpoint failed during forced browser shutdown'),
    retire:async()=>{
      sessions.delete(id);
      if (session.frameTimer) clearTimeout(session.frameTimer);
      if (session.recording?.timer) clearTimeout(session.recording.timer);
      for (const stream of session.streams) stream.end();
      await session.context.close().catch(() => undefined);
      await fs.promises.rm(session.downloadDir, {recursive:true,force:true}).catch(()=>undefined);
    },
  }).catch(error=>{
    if(error.message==='SESSION_CHECKPOINT_FAILED')throw new BrowserServiceError('session_checkpoint_failed',503);
    throw error;
  }).finally(()=>{delete session.retirement;});
  return session.retirement;
}

function safeFileName(value) {
  return (
    String(value || 'download.bin')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 180) || 'download.bin'
  );
}

function videoContentType(fileName) {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === '.mov' || extension === '.qt') return 'video/quicktime';
  if (extension === '.webm') return 'video/webm';
  if (extension === '.mp4' || extension === '.m4v') return 'video/mp4';
  return 'application/octet-stream';
}

async function normalizeDownloadedVideo(item) {
  if (path.extname(item.fileName).toLowerCase() !== '.zip') return item;
  const { stdout } = await execFileAsync('unzip', ['-l', item.filePath], {
    maxBuffer: 4 * 1024 * 1024,
  });
  const selected = stdout
    .split('\n')
    .map((line) => line.match(/^\s*(\d+)\s+\S+\s+\S+\s+(.+\.(?:mp4|mov|m4v|webm))\s*$/i))
    .filter(Boolean)
    .map((match) => ({ size: Number(match[1]), name: match[2] }))
    .sort((left, right) => right.size - left.size)[0];
  if (!selected) return item; // Keep document/template archives available as ordinary downloads.
  const fileName = safeFileName(path.basename(selected.name));
  const extractedPath = path.join(path.dirname(item.filePath), `${item.id}-${fileName}`);
  const unzip = spawn('unzip', ['-p', item.filePath, selected.name], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let unzipError = '';
  unzip.stderr.on('data', (chunk) => {
    unzipError += chunk.toString();
  });
  await pipeline(unzip.stdout, fs.createWriteStream(extractedPath, { flags: 'wx' }));
  const unzipExit = await new Promise((resolve) => unzip.once('close', resolve));
  if (unzipExit !== 0) throw new Error(unzipError || 'Could not extract Envato video archive');
  await fs.promises.rm(item.filePath, { force: true });
  item.fileName = fileName;
  item.filePath = extractedPath;
  item.contentType = videoContentType(fileName);
  return item;
}

function tusMetadata(values) {
  return Object.entries(values)
    .map(([key, value]) => `${key} ${Buffer.from(String(value)).toString('base64')}`)
    .join(',');
}

async function resumableSignedUpload({
  endpoint,
  filePath,
  size,
  token,
  bucketName,
  objectName,
  contentType,
  onProgress,
}) {
  const created = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(size),
      'Upload-Metadata': tusMetadata({
        bucketName,
        objectName,
        contentType,
        cacheControl: '31536000',
      }),
      'x-signature': token,
    },
  });
  if (!created.ok) throw new Error(`Supabase upload initialization failed (${created.status})`);
  const location = created.headers.get('location');
  if (!location) throw new Error('Supabase upload location was not returned');
  const uploadUrl = new URL(location, endpoint);
  const handle = await fs.promises.open(filePath, 'r');
  let offset = 0;
  const chunkSize = 6 * 1024 * 1024;
  try {
    while (offset < size) {
      const length = Math.min(chunkSize, size - offset);
      const chunk = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(chunk, 0, length, offset);
      if (!bytesRead) throw new Error('Downloaded media ended before upload completed');
      const response = await fetch(uploadUrl, {
        method: 'PATCH',
        headers: {
          'Tus-Resumable': '1.0.0',
          'Upload-Offset': String(offset),
          'Content-Type': 'application/offset+octet-stream',
          'Content-Length': String(bytesRead),
          'x-signature': token,
        },
        body: chunk.subarray(0, bytesRead),
      });
      if (!response.ok) throw new Error(`Supabase upload chunk failed (${response.status})`);
      offset = Number(response.headers.get('upload-offset') || offset + bytesRead);
      onProgress(offset, size);
    }
  } finally {
    await handle.close();
  }
}

async function batchUploadDownloadsToSignedStorage(session, body) {
  const items = Array.isArray(body.items) ? body.items.slice(0, 100) : [];
  const results = [];
  for (const item of items) {
    try {
      const result = await uploadDownloadToSignedStorage(session, item);
      results.push({ downloadId: item.downloadId, ok: true, ...result });
    } catch (error) {
      results.push({ downloadId: item.downloadId, ok: false, error: sanitizeReason(error) });
    }
  }
  return {
    ok: results.every((item) => item.ok),
    total: results.length,
    stored: results.filter((item) => item.ok).length,
    failed: results.filter((item) => !item.ok).length,
    results,
  };
}

async function uploadDownloadToSignedStorage(session, body) {
  const download = session.downloads.get(String(body.downloadId || ''));
  if (!download || download.status !== 'ready')
    throw new BrowserServiceError('download_not_ready', 409);
  const endpoint = new URL(String(body.endpoint || ''));
  if (
    endpoint.protocol !== 'https:' ||
    !endpoint.hostname.endsWith('.storage.supabase.co') ||
    endpoint.pathname !== '/storage/v1/upload/resumable'
  )
    throw new BrowserServiceError('invalid_upload_target', 400);
  const bucketName = String(body.bucket || '');
  const objectName = String(body.storagePath || '');
  const token = String(body.token || '');
  if (
    bucketName !== 'course_videos' ||
    !objectName.startsWith('licensed-library/envato/') ||
    !token ||
    token.length > 4096
  )
    throw new BrowserServiceError('invalid_upload_target', 400);
  download.status = 'uploading';
  try {
    await resumableSignedUpload({
      endpoint: endpoint.toString(),
      filePath: download.filePath,
      size: download.size,
      token,
      bucketName,
      objectName,
      contentType: download.contentType,
      onProgress(bytesUploaded, bytesTotal) {
        download.bytesUploaded = bytesUploaded;
        download.uploadProgress = bytesTotal ? Math.round((bytesUploaded / bytesTotal) * 100) : 0;
      },
    });
    download.status = 'stored';
    download.uploadProgress = 100;
    await fs.promises.rm(download.filePath, { force: true }).catch(() => undefined);
    return { ok: true, downloadId: download.id, size: download.size };
  } catch (error) {
    download.status = 'ready';
    download.error = sanitizeReason(error);
    throw new BrowserServiceError('storage_upload_failed', 502, { cause: error });
  }
}

const browserManager = createBrowserLifecycleManager({
  onUnavailable: async () => {
    await Promise.all([...sessions.keys()].map(id=>destroySession(id,{force:true})));
  },
});

export async function receiveBrowserUpload(session, request, limit = 32 * 1024 * 1024) {
  if (!session.fileChooser || (session.fileChooserPage && session.fileChooserPage !== session.page)) throw new BrowserServiceError('file_picker_not_found', 409);
  const id = crypto.randomUUID();
  const name = safeFileName(decodeURIComponent(String(request.headers['x-studio-file-name'] || 'upload')));
  const filePath = path.join(session.downloadDir, id, name);
  await fs.promises.mkdir(path.dirname(filePath), { mode: 0o700 });
  const file = await fs.promises.open(filePath, 'wx', 0o600);
  let size = 0;
  try {
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) throw new BrowserServiceError('upload_too_large', 413);
      await file.write(chunk);
    }
    if (!size) throw new BrowserServiceError('empty_upload', 400);
    session.uploads ||= new Map();
    session.uploads.set(id, filePath);
    return { id, size };
  } catch (error) {
    await fs.promises.rm(path.dirname(filePath), { recursive: true, force: true });
    throw error;
  } finally {
    await file.close();
  }
}

export function foundationFixtureDestination(input,{fixtures=foundationFixtures,fixturePort=port,now=Date.now()}={}){
  let url;try{url=new URL(input);}catch{return null;}
  const match=url.pathname.match(/^\/foundation-fixture\/([a-f0-9-]{36})\/(start|download|one|two)$/);
  const fixture=match&&fixtures.get(match[1]);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.port!==String(fixturePort)||url.username||url.password||url.search||url.hash||!fixture||fixture.expiresAt<=now)return null;
  return {url,address:'127.0.0.1',port:fixturePort};
}

async function runBrowserFoundationTest() {
  // A fresh context in the existing worker: no learner/provider account is used.
  const testOwner = `foundation-${crypto.randomUUID()}`;
  const session = await createSession('about:blank', { width: 390, height: 780 }, [], testOwner);
  const checks = [];
  const check = async (name, action) => {
    try { await action(); checks.push({ name, passed: true }); }
    catch (error) { checks.push({ name, passed: false, reason: `${sanitizeReason(error)} ${session.events.filter(event => event.type === 'pageerror' || (event.type === 'console' && event.level === 'error')).slice(-3).map(event => event.text).join('; ')}`.slice(0, 2000) }); }
  };
  const fixture = `<html><body style="height:2200px"><label>Text<input id="text" ondblclick="this.dataset.doubleclicked='true'"></label><iframe srcdoc="<input placeholder='Embedded lesson form'>"></iframe><button id="popup" onclick="window.open('about:blank')">Open tab</button><input id="file" type="file"><button id="confirm" onclick="document.body.dataset.confirmed=String(confirm('Confirm test'))">Confirm</button><a id="download" href="download" download="acceptance.txt">Download</a><button id="blob-download" onclick="const a=document.createElement('a');a.href=window.URL.createObjectURL(new Blob(['browser acceptance'],{type:'text/plain'}));a.download='acceptance-blob.txt';document.body.appendChild(a);a.click()">Download blob</button></body></html>`;
  const fixtureNonce = crypto.randomUUID();
  foundationFixtures.set(fixtureNonce, {html: fixture, expiresAt: Date.now() + 120000});
  const assert = (condition, reason) => { if (!condition) throw new Error(reason); };
  try {
    const page = session.page;
    // Real HTTP responses exercise the native download pipeline. DevTools
    // route.fulfill fixtures do not model a streaming attachment transfer.
    await page.goto(`http://127.0.0.1:${port}/foundation-fixture/${fixtureNonce}/start`);
    await check('durable_provider_checkpoint', async () => {
      assert(providerSessions.directory && providerSessions.key, 'provider_checkpoint_not_configured');
      const scope = providerSessions.scope(testOwner, 'https://app.envato.com');
      const cookie = {name: 'studio_foundation_probe', value: crypto.randomUUID(), domain: '.envato.com', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax'};
      try {
        await providerSessions.save(scope, {storageState: async () => ({cookies: [cookie], origins: []})});
        const restored = await new ProviderSessionStore({secret: sharedSecret, directory: providerSessions.directory}).load(scope);
        assert(restored.cookies.length === 1 && restored.cookies[0].value === cookie.value, 'durable_provider_restore_mismatch');
      } finally {
        providerSessions.states.delete(scope);
        await fs.promises.rm(providerSessions.file(scope), {force: true});
      }
    });
    await check('session_identity', async () => {
      const url = `http://127.0.0.1:${port}/sessions/${session.id}/identity`;
      const response = await fetch(url, {headers: {Authorization: `Bearer ${session.token}`}});
      assert(response.ok && (await response.json()).ownerId === testOwner, 'session_owner_mismatch');
      const denied = await fetch(url, {headers: {Authorization: 'Bearer invalid'}});
      assert(denied.status === 401, 'invalid_session_credential_accepted');
    });
    await check('keyboard_and_pointer', async () => {
      const box = await page.locator('#text').boundingBox();
      await runActions(session, { actions: [{ type: 'pointer_click', clickCount: 1, x: box.x + 4, y: box.y + 4 }, { type: 'type', text: 'connected browser' }] });
      assert(await page.locator('#text').inputValue() === 'connected browser', 'keyboard_value_mismatch');
      await runActions(session, { actions: [{ type: 'keypress', key: 'ControlOrMeta+A' }, { type: 'type', text: 'training@example.com' }] });
      assert(await page.locator('#text').inputValue() === 'training@example.com', 'email_symbol_or_replacement_failed');
    });
    await check('double_click', async () => {
      const box = await page.locator('#text').boundingBox();
      await runActions(session, { actions: [{ type: 'pointer_click', clickCount: 1, x: box.x + 4, y: box.y + 4 }, { type: 'pointer_click', clickCount: 2, x: box.x + 4, y: box.y + 4 }] });
      assert(await page.locator('#text').getAttribute('data-doubleclicked') === 'true', 'double_click_missing');
    });
    await check('embedded_frame_controls', async () => {
      await page.frameLocator('iframe').locator('input').waitFor({ state: 'visible' });
      const snapshot = await snapshotPage(session);
      const control = snapshot.controls.find(control => control.placeholder === 'Embedded lesson form');
      assert(control, 'embedded_control_missing');
      await runActions(session, { actions: [{ type: 'fill_ref', ref: control.ref, text: 'embedded input works' }, { type: 'press_ref', ref: control.ref, key: 'Enter' }] });
      assert(await page.frameLocator('iframe').locator('input').inputValue() === 'embedded input works', 'embedded_input_mismatch');
    });
    await check('mobile_viewport_and_screenshot', async () => {
      assert(page.viewportSize().width === 390, 'mobile_viewport_mismatch');
      assert((await page.screenshot({ type: 'jpeg' })).length > 1000, 'screenshot_empty');
    });
    await check('popup_and_tab_switch', async () => {
      const opener = session.activeTabId;
      const popupEvent = page.waitForEvent('popup', { timeout: 10000 });
      await page.locator('#popup').click();
      const popup = await popupEvent;
      assert(session.page === popup && session.pages.size === 2, 'popup_not_connected');
      await runActions(session, { type: 'switch_tab', tabId: opener });
      assert(session.page === page, 'tab_switch_failed');
      await popup.close();
    });
    await check('file_picker_and_upload', async () => {
      const chooserEvent = page.waitForEvent('filechooser', { timeout: 10000 });
      await page.locator('#file').click();
      await chooserEvent;
      const content = Buffer.from('browser acceptance');
      const request = { headers: { 'x-studio-file-name': 'acceptance.txt' }, async *[Symbol.asyncIterator]() { yield content; } };
      const uploaded = await receiveBrowserUpload(session, request);
      await runActions(session, { type: 'choose_files', fileIds: [uploaded.id] });
      assert(await page.locator('#file').evaluate(element => element.files.length) === 1, 'file_not_selected');
    });
    await check('browser_dialog_response', async () => {
      const dialogEvent = page.waitForEvent('dialog', { timeout: 10000 });
      const clicked = page.locator('#confirm').click();
      await dialogEvent;
      await runActions(session, { type: 'dialog', accept: true });
      await clicked;
      assert(await page.locator('body').getAttribute('data-confirmed') === 'true', 'dialog_response_missing');
    });
    await check('download_bytes', async () => {
      const downloadEvent = page.waitForEvent('download', { timeout: 10000 });
      await page.locator('#download').click();
      await downloadEvent;
      const deadline = Date.now() + 10000;
      while (![...session.downloads.values()].some(item => item.status === 'ready') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      const downloaded = [...session.downloads.values()].find(item => item.fileName === 'acceptance.txt' && item.status === 'ready');
      assert(downloaded && await fs.promises.readFile(downloaded.filePath, 'utf8') === 'browser acceptance', `download_bytes_mismatch:${[...session.downloads.values()].map(item => `${item.status}:${item.error || ''}`).join(',')}`);
    });
    await check('blob_download_bytes', async () => {
      const downloadEvent = page.waitForEvent('download', { timeout: 10000 });
      await page.locator('#blob-download').click();
      await downloadEvent;
      const deadline = Date.now() + 10000;
      while (![...session.downloads.values()].some(item => item.fileName === 'acceptance-blob.txt' && item.status === 'ready') && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      const downloaded = [...session.downloads.values()].find(item => item.fileName === 'acceptance-blob.txt' && item.status === 'ready');
      assert(downloaded && await fs.promises.readFile(downloaded.filePath, 'utf8') === 'browser acceptance', `blob_download_bytes_mismatch:${[...session.downloads.values()].map(item => `${item.status}:${item.error || ''}`).join(',')}`);
    });
    await check('scroll', async () => {
      await runActions(session, { type: 'scroll', deltaY: 600 });
      await page.waitForFunction(() => window.scrollY > 0, null, { timeout: 10000 });
    });
    await check('navigation_and_history', async () => {
      // Synthetic local pages exercise real navigation without depending on public DNS.
      // Public action URL validation remains unchanged and rejects private targets.
      await page.goto(`http://127.0.0.1:${port}/foundation-fixture/${fixtureNonce}/one`);
      await page.goto(`http://127.0.0.1:${port}/foundation-fixture/${fixtureNonce}/two`);
      await runActions(session, { type: 'back' });
      assert(page.url().endsWith('/one'), 'history_back_failed');
      await runActions(session, { type: 'forward' });
      assert(page.url().endsWith('/two'), 'history_forward_failed');
    });
    await check('durable_browser_viewport_restore', async () => {
      const owner=testOwner+'-viewport';let restored;
      try{
        const first=await createSession('about:blank',{width:390,height:780},[],owner);
        await destroySession(first.id);
        restored=await createSession('about:blank',{width:1440,height:900},[],owner);
        assert(restored.restored===true,'browser_checkpoint_not_restored');
        assert(restored.viewport.width===390&&restored.viewport.height===780,'saved_browser_viewport_not_restored');
        assert(restored.page.viewportSize().width===390,'restored_context_viewport_mismatch');
      }finally{
        if(restored)await destroySession(restored.id);
        if(browserWorkspaces.directory)await fs.promises.rm(browserWorkspaces.file(owner),{force:true});
      }
    });
    await check('viewport_switch_and_popup_geometry', async () => {
      await runActions(session, { type: 'viewport', width: 1280, height: 900 });
      assert(session.page.viewportSize().width === 1280, 'desktop_viewport_mismatch');
      const popup = await session.context.newPage();
      assert(popup.viewportSize().width === 1280, 'popup_geometry_mismatch');
      await popup.close();
      await runActions(session, { type: 'viewport', width: 390, height: 780 });
      assert(session.page.viewportSize().width === 390, 'mobile_viewport_restore_failed');
    });
  } finally { foundationFixtures.delete(fixtureNonce); await destroySession(session.id); }
  const evidence = { contract: 'studio-browser-foundation-v1', commit: process.env.GIT_SHA || process.env.COMMIT_SHA || process.env.GIT_COMMIT || '', testedAt: new Date().toISOString(), passed: checks.every(check => check.passed), checks };
  return { ...evidence, signature: crypto.createHmac('sha256', sharedSecret).update(JSON.stringify(evidence)).digest('hex') };
}

export function attachBrowserTabs(session, attachPage, saveState = async () => {}) {
  session.pages = new Map();
  session.activeTabId = '';
  let checkpointRequested = false;
  let checkpoint;
  const requestCheckpoint = () => {
    checkpointRequested = true;
    if (!checkpoint) {
      checkpoint = (async () => {
        while (checkpointRequested) {
          checkpointRequested = false;
          try { await saveState(); }
          catch { session.events.push({ type: 'checkpoint_failed', at: new Date().toISOString() }); }
        }
      })().finally(() => { checkpoint = undefined; });
    }
    return checkpoint;
  };
  session.checkpointProviderState = requestCheckpoint;
  const attach = (page) => {
    const viewport = session.viewport || session.page?.viewportSize?.();
    if (viewport) void page.setViewportSize?.(viewport)?.catch(() => undefined);
    if ([...session.pages.values()].includes(page)) return;
    const id = crypto.randomUUID();
    session.pages.set(id, page);
    session.page = page;
    session.activeTabId = id;
    attachPage(page);
    // OAuth cookies may arrive after the input action has returned. Persist the
    // completed document state, using the existing encrypted provider store.
    page.on('domcontentloaded', () => {
      void requestCheckpoint();
    });
    page.on('close', () => {
      session.pages.delete(id);
      if (session.activeTabId === id) {
        const fallback = [...session.pages.entries()].at(-1);
        session.activeTabId = fallback?.[0] || '';
        session.page = fallback?.[1];
      }
    });
  };
  attach(session.page);
  session.context.on('page', attach);
}

export async function restoreBrowserWorkspaceTabs(session,checkpoint){
  for(const target of checkpoint.tabs.slice(1)){
    const tab=await session.context.newPage();
    await tab.goto(target,{waitUntil:'commit',timeout:30000});
  }
  const selected=[...session.pages.entries()][checkpoint.activeTabIndex];
  if(selected){session.activeTabId=selected[0];session.page=selected[1];await session.page.bringToFront();}
}

export function createSessionCapacityGuard(limit, activeCount) {
  let pending = 0;
  return async (create) => {
    if (activeCount() + pending >= limit)
      throw new BrowserServiceError('session_capacity_reached', 429);
    pending += 1;
    try { return await create(); }
    finally { pending -= 1; }
  };
}
const admitSession = createSessionCapacityGuard(maxSessions, () => sessions.size);

async function createSession(target, viewport, authCookies = [], ownerId, disposableQa = false) {
  // Studio and acquisition share the verified owner's saved Envato connection,
  // even when the browser is first opened at the Elevate homepage.
  const providerScope = providerSessions.scope(ownerId, 'https://app.envato.com/');
  const persistentOwner=typeof ownerId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(ownerId)?ownerId:null;
  // Reuse the live worker session, including its workspace and downloads.
  const shared =
    [...sessions.values()].find(s=>(persistentOwner&&s.ownerId===persistentOwner)||(providerScope&&s.providerScope===providerScope));
  if (shared) {
    shared.lastSeen = Date.now();
    shared.viewport = viewport;
    await Promise.all([...(shared.pages?.values() || [shared.page])].map(page => page.setViewportSize(viewport)));
    // Reattaching a view must preserve an in-progress OAuth flow and workspace.
    // Deliberate navigation is performed by the existing navigate action.
    return shared;
  }
  if (shuttingDown) throw new BrowserServiceError('browser_unavailable', 503);
  const state = browserManager.health().browserState;
  if (state === 'recycling') throw new BrowserServiceError('browser_recycling', 503);
  // Cancelled acceptance jobs cannot run client-side DELETE cleanup. Reclaim
  // only verified disposable fixtures that have disconnected and become idle.
  await cleanupExpiredBrowserSessions();
  return admitSession(async () => {
  let restored;
  try{
    restored=await browserWorkspaces.load(persistentOwner);
    if(restored){
      viewport={...restored.viewport};
      await validateRestoredBrowserWorkspace(restored);
    }
  }catch{throw new BrowserServiceError('session_restore_failed',503);}
  const initialTarget=restored?.tabs[0]||target;
  const targetUrl = new URL(target);
  const safeAuthCookies = Array.isArray(authCookies)
    ? authCookies
        .filter(
          (cookie) =>
            cookie &&
            typeof cookie.name === 'string' &&
            typeof cookie.value === 'string' &&
            cookie.name.startsWith('sb-') &&
            (cookie.name.endsWith('-auth-token') || /-auth-token\.\d+$/.test(cookie.name)) &&
            cookie.name.length <= 200 &&
            cookie.value.length <= 12_000,
        )
        .slice(0, 12)
        .map((cookie) => ({
          name: cookie.name,
          value: cookie.value,
          domain: '.elevateforhumanity.org',
          path: '/',
          httpOnly: true,
          secure: true,
          sameSite: 'Lax',
        }))
    : [];
  let attempt = 0;
  while (attempt < 2) {
    let context;
    let page;
    try {
      const browser = await browserManager.getBrowser();
      context = await browser.newContext({
        viewport,
        ignoreHTTPSErrors: false,
        acceptDownloads: true,
        storageState: await providerSessions.restoreWorkspace(providerScope, restored?.storageState),
      });
      if (
        safeAuthCookies.length &&
        (targetUrl.hostname === 'elevateforhumanity.org' ||
          targetUrl.hostname.endsWith('.elevateforhumanity.org'))
      )
        await context.addCookies(safeAuthCookies);
      page = await context.newPage();
      // A usable live browser needs a committed document, not completion of a
      // third-party login page's scripts. Stream the real page while it loads.
      await page.goto(initialTarget, { waitUntil: 'commit', timeout: 30_000 });
      const id = crypto.randomUUID();
      const token = crypto.randomBytes(32).toString('base64url');
      const downloadDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'studio-browser-'));
      let restoredDownloads;
      try{restoredDownloads=restored?.downloads?.length?await browserFiles.restore(persistentOwner,restored.downloads,downloadDir):new Map();}
      catch(cause){await fs.promises.rm(downloadDir,{recursive:true,force:true});throw Error('BROWSER_FILE_RESTORE_FAILED',{cause});}
      const session = {
        id,
        token,
        context,
        page,
        target,
        providerScope,
        ownerId: String(ownerId || ''),
        disposableQa: disposableQa === true,
        restored:Boolean(restored),
        restoring:true,
        viewport,
        createdAt: Date.now(),
        lastSeen: Date.now(),
        streams: new Set(),
        frameTimer: undefined,
        frameInFlight: false,
        framesSent: 0,
        framesDropped: 0,
        recording: null,
        events: [],
        downloads: restoredDownloads,
        downloadDir,
      };
      const record = (type, data) => {
        const evidence = { ...data };
        for (const key of ['url', 'text', 'error']) {
          if (typeof evidence[key] === 'string') evidence[key] = redactBrowserEvidence(evidence[key]);
        }
        session.events.push({ type, at: new Date().toISOString(), ...evidence });
        if (session.events.length > 500) session.events.shift();
      };
      const attachPage = (page) => {
        page.on('filechooser', chooser => { session.fileChooser = chooser; session.fileChooserPage = page; });
        page.on('dialog', dialog => { session.dialog = dialog; session.dialogPage = page; });
        page.on('console', (message) =>
          record('console', { level: message.type(), text: message.text().slice(0, 2000) }),
        );
        page.on('pageerror', (error) =>
          record('pageerror', { text: error.message.slice(0, 2000) }),
        );
        page.on('requestfailed', (request) =>
          record('requestfailed', {
            url: request.url(),
            error: request.failure()?.errorText || 'failed',
          }),
        );
        page.on('response', (response) => {
          if (response.status() >= 400)
            record('response', { url: response.url(), status: response.status() });
        });
        page.on('download', (download) => {
          const id = crypto.randomUUID();
          const fileName = safeFileName(download.suggestedFilename());
          const filePath = path.join(downloadDir, `${id}-${fileName}`);
          const item = {
            id,
            fileName,
            filePath,
            contentType: videoContentType(fileName),
            size: 0,
            status: 'downloading',
            uploadProgress: 0,
            createdAt: new Date().toISOString(),
            sourceUrl: page.url(),
          };
          session.downloads.set(id, item);
          record('download', { downloadId: id, fileName, status: 'downloading' });
          void download
            .saveAs(filePath)
            .then(async () => {
              await normalizeDownloadedVideo(item);
              item.status = 'normalizing';
              record('download', {
                downloadId: id,
                fileName: item.fileName,
                status: 'normalizing',
              });
              await prepareCourseVideoDownload(item);
              const stat = await fs.promises.stat(item.filePath);
              item.size = stat.size;
              item.durablePending = true;
              await session.checkpointProviderState?.();
              await saveBrowserWorkspace(session);
              delete item.durablePending;
              item.status = 'ready';
              record('download', { downloadId: id, fileName, size: stat.size, status: 'ready' });
            })
            .catch((error) => {
              delete item.durablePending;
              item.status = 'failed';
              item.error = sanitizeReason(error);
              record('download', { downloadId: id, fileName, status: 'failed', error: item.error });
            });
        });
      };
      attachBrowserTabs(session, attachPage, () => saveBrowserWorkspace(session));
      if(restored)await restoreBrowserWorkspaceTabs(session,restored);
      session.restoring=false;
      await session.checkpointProviderState?.();
      await saveBrowserWorkspace(session);
      sessions.set(id, session);
      return session;
    } catch (error) {
      await page?.close?.().catch(() => undefined);
      await context?.close?.().catch(() => undefined);
      if (attempt === 0 && isInfrastructureFailure(error)) {
        attempt += 1;
        await browserManager.recycleBrowser('session_creation_failed');
        continue;
      }
      if (error?.name === 'TimeoutError')
        throw new BrowserServiceError('navigation_timeout', 504, { cause: error });
      if (error instanceof BrowserServiceError) throw error;
      throw new BrowserServiceError('browser_unavailable', 503, { cause: error });
    }
  }
  });
}

async function runAction(session, action) {
  session.lastSeen = Date.now();
  const page = session.page;
  const controlPage = (ref) => {
    if (session.controlFrames?.has(ref) && session.controlPage !== page) throw new BrowserServiceError('stale_control', 409);
    return session.controlFrames?.get(ref) || page;
  };
  if (action.type === 'viewport') {
    const width = Number(action.width), height = Number(action.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 320 || width > 1920 || height < 480 || height > 1080) throw new BrowserServiceError('invalid_viewport', 400);
    session.viewport = {width: Math.round(width), height: Math.round(height)};
    await Promise.all([...(session.pages?.values() || [page])].map(page => page.setViewportSize(session.viewport)));
  } else if (action.type === 'pointer_click') {
    const options = {button: ['left', 'right', 'middle'].includes(action.button) ? action.button : 'left', clickCount: Math.min(2, Math.max(1, Number(action.clickCount) || 1))};
    await page.mouse.move(Number(action.x), Number(action.y));
    await page.mouse.down(options);
    await page.mouse.up(options);
  } else if (action.type === 'switch_tab') {
    const selected = session.pages?.get(String(action.tabId || ''));
    if (!selected || selected.isClosed()) throw new BrowserServiceError('tab_not_found', 404);
    session.page = selected;
    session.activeTabId = String(action.tabId);
    await selected.bringToFront();
  } else if (action.type === 'close_tab') {
    if (!session.pages || session.pages.size < 2) throw new BrowserServiceError('last_tab', 409);
    const selected = session.pages.get(String(action.tabId || session.activeTabId));
    if (!selected) throw new BrowserServiceError('tab_not_found', 404);
    await selected.close();
  } else if (action.type === 'new_tab') {
    const target = await validateTarget(String(action.url || session.target));
    const opened = await session.context.newPage();
    await opened.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  } else if (action.type === 'dialog') {
    if (!session.dialog || (session.dialogPage && session.dialogPage !== session.page)) throw new BrowserServiceError('dialog_not_found', 409);
    const dialog = session.dialog;
    if (action.accept === true) await dialog.accept(String(action.text || '').slice(0, 4000));
    else await dialog.dismiss();
    session.dialog = undefined;
  } else if (action.type === 'choose_files') {
    if (!session.fileChooser || (session.fileChooserPage && session.fileChooserPage !== session.page)) throw new BrowserServiceError('file_picker_not_found', 409);
    const ids = Array.isArray(action.fileIds) ? action.fileIds : [];
    if (!ids.length || ids.length > 10 || ids.some(id => !session.uploads?.has(id))) throw new BrowserServiceError('invalid_upload_selection', 400);
    if (ids.length > 1 && !session.fileChooser.isMultiple()) throw new BrowserServiceError('single_file_required', 400);
    await session.fileChooser.setFiles(ids.map(id => session.uploads.get(id)));
    session.fileChooser = undefined;
  } else if (action.type === 'back') {
    await page.goBack({ waitUntil: 'domcontentloaded', timeout: 30_000 });
  } else if (action.type === 'forward') {
    await page.goForward({ waitUntil: 'domcontentloaded', timeout: 30_000 });
  } else if (action.type === 'click_ref') {
    const ref = String(action.ref || '').slice(0, 80);
    if (!/^e\d+$/.test(ref)) throw new Error('Invalid browser control reference');
    await controlPage(ref).locator(`[data-studio-ref="${ref}"]`).first().click({ timeout: 10_000 });
  } else if (action.type === 'fill_ref') {
    const ref = String(action.ref || '').slice(0, 80);
    if (!/^e\d+$/.test(ref)) throw new Error('Invalid browser control reference');
    await controlPage(ref)
      .locator(`[data-studio-ref="${ref}"]`)
      .first()
      .fill(String(action.text || '').slice(0, 4000), { timeout: 10_000 });
  } else if (action.type === 'select_ref') {
    const ref = String(action.ref || '').slice(0, 80);
    if (!/^e\d+$/.test(ref)) throw new Error('Invalid browser control reference');
    await controlPage(ref)
      .locator(`[data-studio-ref="${ref}"]`)
      .first()
      .selectOption(String(action.value || '').slice(0, 1000), { timeout: 10_000 });
  } else if (action.type === 'press_ref') {
    const ref = String(action.ref || '').slice(0, 80);
    const key = String(action.key || '').slice(0, 80);
    if (!key) throw new Error('Browser key is required');
    if (ref) {
      if (!/^e\d+$/.test(ref)) throw new Error('Invalid browser control reference');
      await controlPage(ref).locator(`[data-studio-ref="${ref}"]`).first().press(key, { timeout: 10_000 });
    } else await page.keyboard.press(key);
  } else if (action.type === 'click' || action.type === 'double_click')
    await page.mouse.click(Number(action.x), Number(action.y), {
      button: action.button || 'left',
      clickCount: action.type === 'double_click' || action.clickCount === 2 ? 2 : 1,
    });
  else if (action.type === 'type')
    await page.keyboard.insertText(String(action.text || '').slice(0, 4000));
  else if (action.type === 'keypress')
    await page.keyboard.press(
      (Array.isArray(action.keys) ? action.keys : [action.key])
        .filter(Boolean)
        .join('+')
        .slice(0, 120),
    );
  else if (action.type === 'scroll') {
    if (action.x != null && action.y != null)
      await page.mouse.move(Number(action.x), Number(action.y));
    await page.mouse.wheel(
      Number(action.deltaX || action.scroll_x || 0),
      Number(action.deltaY || action.scroll_y || 0),
    );
  } else if (action.type === 'move') await page.mouse.move(Number(action.x), Number(action.y));
  else if (action.type === 'drag') {
    const path = Array.isArray(action.path) ? action.path : [];
    if (path.length) {
      await page.mouse.move(Number(path[0].x), Number(path[0].y));
      await page.mouse.down();
      for (const point of path.slice(1)) await page.mouse.move(Number(point.x), Number(point.y));
      await page.mouse.up();
    }
  } else if (action.type === 'wait')
    await page.waitForTimeout(Math.min(10_000, Math.max(250, Number(action.ms || 1000))));
  else if (action.type === 'screenshot') return;
  else if (action.type === 'navigate')
    ((session.target = await validateTarget(String(action.url || ''))),
      await page.goto(session.target, { waitUntil: 'domcontentloaded', timeout: 30_000 }));
  else if (action.type === 'reload')
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
  else throw new Error('Unsupported browser action');
}

function isEnvatoHost(value) {
  try {
    const hostname = new URL(String(value || '')).hostname.toLowerCase();
    return hostname === 'envato.com' || hostname.endsWith('.envato.com');
  } catch {
    return false;
  }
}

/**
 * Envato's signed-out application shell can remain mounted while its token
 * refresh endpoint returns 401. The planner may therefore see ordinary page
 * controls instead of an explicit sign-in screen. Keep authentication state a
 * deterministic worker signal rather than requiring the model to infer it.
 */
export function sessionRequiresAuthentication(session, now = Date.now()) {
  const currentUrl = session?.page?.url?.() || '';
  if (!isEnvatoHost(currentUrl) && !isEnvatoHost(session?.target)) return false;
  const cutoff = now - 15_000;
  return (Array.isArray(session?.events) ? session.events : []).some((event) => {
    if (event?.type !== 'response' || Number(event.status) !== 401) return false;
    const occurredAt = Date.parse(String(event.at || ''));
    return Number.isFinite(occurredAt) && occurredAt >= cutoff && isEnvatoHost(event.url);
  });
}

export function runActions(session, payload) {
  session.activeActions = (session.activeActions || 0) + 1;
  if (payload?.actor === 'human') {
    session.manualControl = true;
    session.controlRevision = (session.controlRevision || 0) + 1;
  }
  // Serialize whole batches across all dashboard/worker HTTP connections.
  const queued = (session.actionQueue || Promise.resolve()).catch(() => undefined)
    .then(() => executeActions(session, payload))
    .finally(() => {
      session.activeActions -= 1;
      session.lastSeen = Date.now();
    });
  session.actionQueue = queued;
  return queued;
}

async function executeActions(session, payload) {
  if (payload?.type === 'resume_automation') {
    session.manualControl = false;
    return { count: 0, durationMs: 0 };
  }
  if (payload?.actor === 'automation' && session.manualControl) throw new BrowserServiceError('manual_control_active', 409);
  const revision = session.controlRevision || 0;
  const actions = Array.isArray(payload?.actions) ? payload.actions.slice(0, 50) : [payload];
  const startedAt = Date.now();
  try {
    for (const action of actions) {
      if (payload?.actor === 'automation' && (session.manualControl || revision !== (session.controlRevision || 0))) throw new BrowserServiceError('manual_control_active', 409);
      await runAction(session, action);
    }
  } catch (error) {
    if (sessionRequiresAuthentication(session)) {
      throw new BrowserServiceError('authentication_required', 409, { cause: error });
    }
    throw error;
  }
  return { count: actions.length, durationMs: Date.now() - startedAt };
}

export async function auditPage(session) {
  session.lastSeen = Date.now();
  await session.page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  const documentAudit = await session.page.evaluate(() => {
    const visible = (element) => {
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        rect.width > 0 &&
        rect.height > 0
      );
    };
    const accessibleName = (element) =>
      element.getAttribute('aria-label')?.trim() ||
      element.getAttribute('title')?.trim() ||
      element.textContent?.trim() ||
      '';
    const images = [...document.images];
    const controls = [
      ...document.querySelectorAll('button, a[href], input, select, textarea'),
    ].filter(visible);
    const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter(visible)
      .map((element) => ({
        level: Number(element.tagName.slice(1)),
        text: element.textContent?.trim().slice(0, 160) || '',
      }));
    const unlabeledControls = controls
      .filter((element) => !accessibleName(element))
      .slice(0, 30)
      .map((element) => element.outerHTML.slice(0, 240));
    const missingAlt = images
      .filter((image) => visible(image) && !image.hasAttribute('alt'))
      .slice(0, 30)
      .map((image) => image.currentSrc || image.src);
    const emptyLinks = [...document.querySelectorAll('a[href]')]
      .filter((link) => visible(link) && !accessibleName(link))
      .slice(0, 30)
      .map((link) => link.getAttribute('href'));
    const headingSkips = headings
      .map((heading, index) => ({
        previous: headings[index - 1]?.level,
        current: heading.level,
        text: heading.text,
      }))
      .filter((item) => item.previous && item.current > item.previous + 1);
    return {
      title: document.title,
      url: window.location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      document: {
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      },
      horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      counts: {
        headings: headings.length,
        links: document.links.length,
        controls: controls.length,
        images: images.length,
        forms: document.forms.length,
      },
      accessibilityHeuristics: { missingAlt, unlabeledControls, emptyLinks, headingSkips },
    };
  });
  return {
    ...documentAudit,
    browserEvents: session.events.filter(
      (event) =>
        event.type === 'pageerror' ||
        event.type === 'requestfailed' ||
        event.type === 'response' ||
        (event.type === 'console' && ['error', 'warning'].includes(event.level)),
    ),
    evidenceCapturedAt: new Date().toISOString(),
  };
}

export async function snapshotPage(session) {
  // Read-only callers share one in-flight inspection. Concurrent requests must
  // not clear or interleave the session's control-reference map.
  if (session.snapshotInFlight) return session.snapshotInFlight;
  const inspection = inspectSnapshotPage(session);
  session.snapshotInFlight = inspection;
  try { return await inspection; }
  finally { if (session.snapshotInFlight === inspection) delete session.snapshotInFlight; }
}

async function inspectSnapshotPage(session) {
  session.lastSeen = Date.now();
  if ((session.dialog && session.dialogPage === session.page) || (session.fileChooser && session.fileChooserPage === session.page)) throw new BrowserServiceError('interaction_required', 409);
  if (sessionRequiresAuthentication(session)) {
    throw new BrowserServiceError('authentication_required', 409);
  }
  await session.page
    .waitForLoadState('domcontentloaded', { timeout: 10_000 })
    .catch(() => undefined);
  const readFrame = (frame, offset, timeout) => frame.evaluate(readBrowserSnapshot, offset, {timeout});
  const deadline = Date.now() + 15000;
  const frames = session.page.frames?.() || [session.page];
  session.controlFrames = new Map();
  session.controlPage = session.page;
  let result;
  const frameErrors = [];
  for (const frame of frames.slice(0, 15)) {
    let snapshot;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {frameErrors.push('snapshot_frame_budget_exhausted');break;}
    try { snapshot = await readFrame(frame, session.controlFrames.size, Math.min(5000, remaining)); }
    catch (error) {
      if (!result) throw error;
      frameErrors.push(sanitizeReason(error));
      continue;
    }
    for (const control of snapshot.controls) session.controlFrames.set(control.ref, frame);
    if (!result) result = snapshot;
    else {
      result.controls.push(...snapshot.controls);
      result.headings.push(...snapshot.headings);
      result.visibleText = `${result.visibleText}\nFrame: ${snapshot.title}\n${snapshot.visibleText}`.slice(0, 12000);
    }
  }
  if (requiresHumanVerification(result)) {
    throw new BrowserServiceError('human_verification_required', 409);
  }
  return { ...result, ...(frameErrors.length ? { frameErrors, partial: true } : {}) };
}

function scheduleFrame(session, delay = frameIntervalMs) {
  if (session.frameTimer || !session.streams.size || !sessions.has(session.id)) return;
  session.frameTimer = setTimeout(() => {
    session.frameTimer = undefined;
    void broadcastFrame(session);
  }, delay);
  session.frameTimer.unref();
}

export function writeBrowserFrame(stream, image) {
  // Slow readers receive the newest complete frame after draining, not a backlog.
  if (stream.destroyed || stream.writableNeedDrain || stream.writableLength > 0) return false;
  const header = Buffer.from(`--studioframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${image.length}\r\n\r\n`);
  stream.write(Buffer.concat([header, image, Buffer.from('\r\n')]));
  return true;
}

async function captureSessionFrame(session) {
  return session.page.screenshot({
    type: 'jpeg',
    quality: frameQuality,
    animations: 'allow',
  });
}

async function broadcastFrame(session) {
  if (session.frameInFlight || !session.streams.size || !sessions.has(session.id)) return;
  session.frameInFlight = true;
  const startedAt = Date.now();
  try {
    const image = await captureSessionFrame(session);
    for (const stream of [...session.streams]) {
      if (stream.destroyed) { session.streams.delete(stream); continue; }
      if (!writeBrowserFrame(stream, image)) session.framesDropped += 1;
    }
    session.framesSent += 1;
  } catch {
    /* session may be navigating or closing */
  } finally {
    session.frameInFlight = false;
    scheduleFrame(session, Math.max(0, frameIntervalMs - (Date.now() - startedAt)));
  }
}

// ─── Frame recording ────────────────────────────────────────────────
// The stream above only captures while a viewer is attached, and the
// frames it sends are gone the moment they are written. Recording is
// the persistent form of the same capture: when enabled on a session,
// frames are captured on the recording interval whether or not anyone
// is watching, and each one is saved through the owner-scoped
// BrowserFileStore (frame-recorder.mjs), so the session's owner can
// replay the session after it ends. Recording never blocks or fails
// the session: a capture or store failure only drops that frame.

function scheduleRecordingFrame(session, delay) {
  const recording = session.recording;
  if (!recording || recording.timer || !sessions.has(session.id)) return;
  recording.timer = setTimeout(() => {
    recording.timer = undefined;
    void recordSessionFrame(session);
  }, delay);
  recording.timer.unref();
}

async function recordSessionFrame(session) {
  const recording = session.recording;
  if (!recording || recording.inFlight || !sessions.has(session.id)) return;
  recording.inFlight = true;
  const startedAt = Date.now();
  try {
    const image = await captureSessionFrame(session);
    await recording.recorder.recordFrame(image);
  } catch {
    recording.recorder.framesDropped += 1;
  } finally {
    recording.inFlight = false;
    scheduleRecordingFrame(
      session,
      Math.max(0, recording.intervalMs - (Date.now() - startedAt)),
    );
  }
}

function startFrameRecording(session, { intervalMs } = {}) {
  if (session.recording) {
    session.recording.intervalMs = clampRecordingIntervalMs(intervalMs ?? session.recording.intervalMs);
    return session.recording;
  }
  const recording = {
    recorder: new BrowserFrameRecorder({
      store: browserFiles,
      ownerId: session.ownerId,
      scratchDir: session.downloadDir,
    }),
    intervalMs: clampRecordingIntervalMs(intervalMs),
    timer: undefined,
    inFlight: false,
    startedAt: new Date().toISOString(),
  };
  session.recording = recording;
  void recordSessionFrame(session);
  return recording;
}

function stopFrameRecording(session) {
  const recording = session.recording;
  if (recording?.timer) clearTimeout(recording.timer);
  session.recording = null;
  return recording;
}

function recordingSummary(session, { withFrames = false } = {}) {
  const recording = session.recording;
  if (!recording) return { recording: false, frames: [] };
  const summary = recording.recorder.summary();
  return {
    recording: true,
    startedAt: recording.startedAt,
    intervalMs: recording.intervalMs,
    available: summary.available,
    framesRecorded: summary.framesRecorded,
    framesDropped: summary.framesDropped,
    frames: withFrames ? recording.recorder.entries() : [],
    framesRetained: summary.framesRetained,
  };
}

export function browserReadiness(lifecycle, providerAuthStorage, activeSessions, sessionLimit) {
  const ready = providerAuthStorage.ready && lifecycle.browserState === 'ready' && lifecycle.browserConnected;
  return { ready, admissionAvailable: activeSessions < sessionLimit };
}

function streamFrames(req, res, session) {
  session.lastSeen = Date.now();
  res.writeHead(200, {
    ...corsHeaders(),
    'content-type': 'multipart/x-mixed-replace; boundary=studioframe',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
    connection: 'keep-alive',
  });
  session.streams.add(res);
  req.on('close', () => {
    session.streams.delete(res);
    if (!session.streams.size && session.frameTimer) {
      clearTimeout(session.frameTimer);
      session.frameTimer = undefined;
    }
  });
  void broadcastFrame(session);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return json(res, 204, {});
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const fixtureMatch = url.pathname.match(/^\/foundation-fixture\/([a-f0-9-]{36})\/(start|download|one|two)$/);
    if (req.method === 'GET' && fixtureMatch) {
      const fixture = foundationFixtures.get(fixtureMatch[1]);
      if (!fixture || fixture.expiresAt < Date.now()) return json(res, 404, {error: 'fixture_expired'});
      // Ephemeral synthetic bytes only; this path never exposes user files.
      if (fixtureMatch[2] === 'download') { res.writeHead(200, {'content-type': 'text/plain', 'content-disposition': 'attachment; filename="acceptance.txt"', 'content-length': Buffer.byteLength('browser acceptance'), 'cache-control': 'no-store'}); return res.end('browser acceptance'); }
      res.writeHead(200, {'content-type': 'text/html', 'cache-control': 'no-store'});
      return res.end(fixture.html);
    }
    if (req.method === 'GET' && url.pathname === '/learner/health') {
      const credential = process.env.ULTIMATE_LEARNER_RUNTHROUGH_SECRET;
      if (!credentialMatches(req.headers.authorization?.replace(/^Bearer /, ''), credential)) return json(res, 401, { error: 'unauthorized' });
      const probe = await fetch(`${process.env.STUDIO_LEARNER_LMS_URL || 'https://app.elevateforhumanity.org'}/api/learner-testing/runs`, {
        method: 'POST', headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
        body: JSON.stringify({ lessonBuildId: '00000000-0000-0000-0000-000000000000' }), signal: AbortSignal.timeout(15000) });
      const probeBody = await probe.json().catch(() => null);
      const ready = learnerSetupReady(probe.status, probeBody);
      return json(res, ready ? 200 : 503, { ready, lmsSetupStatus: probe.status, commit: process.env.GIT_SHA });
    }
    if (req.method === 'POST' && url.pathname === '/learner/runthrough') {
      const credential = process.env.ULTIMATE_LEARNER_RUNTHROUGH_SECRET;
      if (!credentialMatches(req.headers.authorization?.replace(/^Bearer /, ''), credential)) return json(res, 401, { error: 'unauthorized' });
      if (learnerTestRunning) return json(res, 429, { error: 'learner_test_capacity_reached' });
      const input = await readBody(req), id = crypto.randomUUID();
      learnerTestRunning = true;
      learnerTests.set(id, { state: 'running', createdAt: Date.now() });
      void (async () => {
        try {
          const result = await runLearnerTest(input, { browser: await browserManager.getBrowser(), secret: credential,
            lmsUrl: process.env.STUDIO_LEARNER_LMS_URL || 'https://app.elevateforhumanity.org' });
          learnerTests.set(id, { state: 'finished', result, createdAt: Date.now() });
        } catch (error) {
          learnerTests.set(id, { state: 'failed', error: String(error.message).slice(0,1000), createdAt: Date.now() });
        } finally { learnerTestRunning = false; }
      })();
      return json(res, 202, { testTicket: id });
    }
    const learnerMatch = url.pathname.match(/^\/learner\/runthrough\/([a-f0-9-]{36})$/);
    if (req.method === 'GET' && learnerMatch) {
      if (!credentialMatches(req.headers.authorization?.replace(/^Bearer /, ''), process.env.ULTIMATE_LEARNER_RUNTHROUGH_SECRET)) return json(res, 401, { error: 'unauthorized' });
      const test = learnerTests.get(learnerMatch[1]);
      if (!test) return json(res, 404, { error: 'test_ticket_expired' });
      if (test.state === 'running') return json(res, 202, { state: 'running' });
      if (test.state === 'failed') return json(res, 422, { error: test.error });
      return json(res, 200, test.result);
    }
    // Storage outages fail readiness without discarding live user sessions.
    if (req.method === 'GET' && url.pathname === '/live') return json(res, shuttingDown ? 503 : 200, {alive:!shuttingDown});
    if (req.method === 'GET' && url.pathname === '/health') {
      const lifecycle = browserManager.health();
      const providerAuthStorage = await providerSessions.checkReadiness();
      // Capacity is enforced by session admission, not browser liveness.
      // A full service must still let an owner reattach their existing session.
      const { ready:browserReady, admissionAvailable } = browserReadiness(lifecycle, providerAuthStorage, sessions.size, maxSessions);
      const terminalRecovery=await terminalSessions.readiness();
      const browserWorkspaceRecovery=await browserWorkspaces.checkReadiness();
      const workspaceStorage=workspaceObjects?await workspaceObjects.checkReadiness():{ready:true,persistent:false};
      const ready=browserReady&&terminalRecovery.ready&&browserWorkspaceRecovery.ready&&workspaceRecovery.ready&&!workspaceRecovery.lastSaveError&&workspaceStorage.ready;
      return json(res, ready ? 200 : 503, {
        ok: ready,
        service: 'studio-browser',
        engine: 'direct-cdp-chromium',
        providerAuthStorage,
        terminalRecovery,
        browserWorkspaceRecovery,
        workspaceRecovery:{...workspaceRecovery,storage:workspaceStorage},
        commit: process.env.GIT_SHA || 'MISSING',
        ...lifecycle,
        activeSessions: sessions.size,
        maxSessions,
        admissionAvailable,
        ready,
      });
    }
    if (url.pathname === '/workspace/repository/push' && req.method === 'POST') {
      if (!authorizedService(req)) return json(res, 401, {error:'unauthorized'});
      await ensureWorkspaceReady({mutation:true});
      const body=await readBody(req);
      try {
        const result=await pushWorkspaceRepository({root:workspaceRoot,branch:body.branch,expectedSha:body.expectedSha,token:body.githubToken});
        await checkpointWorkspace();
        return json(res,200,result);
      } catch { return json(res,409,{error:'Repository push was not verified. Check the branch, GitHub permissions and remote revision before retrying.'}); }
    }
    if (url.pathname === '/workspace/artifacts' && req.method === 'POST') {
      if (!authorizedService(req)) return json(res,401,{error:'unauthorized'});
      await ensureWorkspaceReady({mutation:true});
      const input=await readBody(req);
      try {
        const artifact=await createArtifact(workspaceRoot,terminalOwner(req),input,(destination,spec)=>new Promise((resolve,reject)=>{
          const child=execFile('python3',['/app/create-artifact.py',destination],{timeout:30000,maxBuffer:1024*1024},error=>error?reject(Error('artifact_render_failed')):resolve());
          child.stdin.end(spec);
        }));
        await checkpointWorkspace();
        return json(res,201,{ok:true,...artifact});
      }catch{return json(res,422,{error:'File creation failed. Check the content and document toolchain.'});}
    }
    if (url.pathname === '/workspace/artifacts' && req.method === 'GET') {
      if (!authorizedService(req)) return json(res,401,{error:'unauthorized'});
      await ensureWorkspaceReady();
      const owner=terminalOwner(req), name=url.searchParams.get('name');
      try {
        if(!name)return json(res,200,{files:await listArtifacts(workspaceRoot,owner)});
        const artifact=await readArtifact(workspaceRoot,owner,name);
        res.writeHead(200,{'Content-Type':artifact.contentType,'Content-Length':artifact.bytes.length,'Content-Disposition':'attachment; filename="'+artifact.name+'"','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"sandbox; default-src 'none'"});
        return res.end(artifact.bytes);
      }catch{return json(res,404,{error:'Artifact not available'});}
    }
    if (url.pathname === '/workspace/repository/sync' && req.method === 'POST') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      const result = await ensureRepository(await readBody(req));
      return json(res, result.status, result.payload);
    }
    if (url.pathname === '/workspace/terminal' && req.method === 'POST') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      await ensureWorkspaceReady({mutation:true});
      return json(res,201,await createTerminalSession(terminalOwner(req)));
    }
    const terminalMatch = url.pathname.match(/^\/workspace\/terminal\/([^/]+)(?:\/(input|output|resume))?$/);
    if (terminalMatch) {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      await ensureWorkspaceReady({mutation:req.method==='POST'});
      const owner=terminalOwner(req),id=terminalMatch[1];
      if (req.method === 'POST' && terminalMatch[2] === 'input') {
        const body = await readBody(req);
        return json(res,200,await terminalSessions.input(owner,id,body.data||''));
      }
      if (req.method === 'POST' && terminalMatch[2] === 'resume')
        return json(res,200,await terminalSessions.resume(owner,id));
      if (req.method === 'GET' && terminalMatch[2] === 'output')
        return json(res,200,await terminalSessions.output(owner,id,Number(url.searchParams.get('after')||0)));
      if (req.method === 'DELETE' && !terminalMatch[2])
        return json(res,200,await terminalSessions.stop(owner,id));
    }
    if (url.pathname === '/workspace/checkpoint' && req.method === 'POST') {
      if(!authorizedService(req))return json(res,401,{error:'unauthorized'});
      return json(res,200,await checkpointWorkspace());
    }
    if (url.pathname === '/workspace/files' && req.method === 'GET') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      await ensureWorkspaceReady();
      return json(res, 200, { root: workspaceRoot, entries: await listWorkspace(url.searchParams.get('path') || '') });
    }
    if (url.pathname === '/workspace/file' && req.method === 'GET') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      await ensureWorkspaceReady();
      const filePath = safeWorkspacePath(url.searchParams.get('path') || '');
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size > 10 * 1024 * 1024) throw new BrowserServiceError('invalid_workspace_file', 400);
      return json(res, 200, { content: await fs.promises.readFile(filePath, 'utf8'), size: stat.size });
    }
    if (url.pathname === '/workspace/file' && req.method === 'PUT') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      const body = await readBody(req);
      const filePath = safeWorkspacePath(body.path || '');
      const content = String(body.content ?? '');
      if (Buffer.byteLength(content) > 10 * 1024 * 1024) throw new BrowserServiceError('workspace_file_too_large', 413);
      await ensureWorkspaceReady({mutation:true});
      await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
      await fs.promises.writeFile(filePath, content, 'utf8');
      await checkpointWorkspace();
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/workspace/exec' && req.method === 'POST') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      try {
        return json(res, 200, await executeWorkspaceCommand(await readBody(req),terminalOwner(req)));
      } catch (error) {
        if (error instanceof BrowserServiceError) throw error;
        return json(res, 200, { stdout: error?.stdout || '', stderr: error?.stderr || sanitizeReason(error), exitCode: Number(error?.code) || 1 });
      }
    }
    if (req.method === 'POST' && url.pathname === '/admin/recycle') {
      if (!sharedSecret || req.headers['x-studio-browser-secret'] !== sharedSecret)
        return json(res, 401, { error: 'unauthorized' });
      const before = browserManager.health();
      if (before.recycling)
        return json(res, 202, { status: 'running', browserGeneration: before.browserGeneration });
      const body = await readBody(req);
      const correlationId = String(body.correlationId || crypto.randomUUID()).slice(0, 100);
      void browserManager.recycleBrowser(
        String(body.reason || 'administrative_recycle').slice(0, 120),
      ).catch(() => { /* Lifecycle health records failure; heartbeat retries startup. */ });
      return json(res, 202, {
        status: 'queued',
        correlationId,
        browserGeneration: before.browserGeneration,
      });
    }
    if (req.method === 'POST' && url.pathname === '/foundation-test') {
      if (!authorizedService(req)) return json(res, 401, { error: 'unauthorized' });
      const evidence = await runBrowserFoundationTest();
      return json(res, evidence.passed ? 200 : 422, evidence);
    }
    if (req.method === 'POST' && url.pathname === '/sessions') {
      if (!sharedSecret || req.headers['x-studio-browser-secret'] !== sharedSecret)
        return json(res, 401, { error: 'unauthorized' });
      const body = await readBody(req);
      const target = await validateTarget(String(body.url || 'https://www.elevateforhumanity.org'));
      const width = Math.min(1920, Math.max(320, Number(body.width || 1440)));
      const height = Math.min(1080, Math.max(480, Number(body.height || 900)));
      const scope = typeof body.ownerId==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(body.ownerId)?'browser:'+body.ownerId:providerSessions.scope(body.ownerId,target);
      let creation = scope && providerSessionCreations.get(scope);
      if (!creation) {
        creation = createSession(target, { width, height }, body.authCookies, body.ownerId, body.disposableQa === true);
        if (scope) providerSessionCreations.set(scope, creation);
      }
      let session;
      try { session = await creation; }
      finally { if (scope && providerSessionCreations.get(scope) === creation) providerSessionCreations.delete(scope); }
      if (body.recordFrames === true)
        startFrameRecording(session, { intervalMs: body.recordingIntervalMs });
      return json(res, 201, {
        engine: 'direct-cdp-chromium',
        id: session.id,
        token: session.token,
        url: session.page.url(),
        restored:Boolean(session.restored),
        recording: Boolean(session.recording),
        viewport: {...session.viewport},
        expiresAt: new Date(Date.now() + sessionTtlMs).toISOString(),
      });
    }
    const match = url.pathname.match(
      /^\/sessions\/([^/]+)(?:\/(stream|screenshot|snapshot|actions|events|audit|downloads|imports|batch-imports|uploads|file|identity|cdp|recording))?$/,
    );
    if (!match) return json(res, 404, { error: 'Not found' });
    const session = sessions.get(match[1]);
    if (!session) return json(res, 410, { error: 'session_expired' });
    if (!authorized(req, session, url)) return json(res, 401, { error: 'unauthorized' });
    if (req.method === 'GET' && match[2] === 'cdp') {
      await session.page.send('Page.getFrameTree');
      return json(res, 200, { connected: true, engine: 'direct-cdp-chromium', transport: 'private-pipe', tabId: session.activeTabId });
    }
    if (req.method === 'GET' && match[2] === 'identity') return json(res, 200, { ownerId: session.ownerId });
    if (req.method === 'GET' && match[2] === 'file') {
      const download = session.downloads.get(url.searchParams.get('id'));
      if (!download || download.status !== 'ready') throw new BrowserServiceError('download_not_ready', 409);
      res.writeHead(200, { ...corsHeaders(), 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${safeFileName(download.fileName)}"`, 'content-length': download.size });
      await pipeline(fs.createReadStream(download.filePath), res);
      return;
    }
    if (req.method === 'GET' && match[2] === 'recording') {
      const frameId = url.searchParams.get('frame');
      if (frameId) {
        const frame = session.recording
          ? await session.recording.recorder.readFrame(frameId)
          : null;
        if (!frame) return json(res, 404, { error: 'BROWSER_FRAME_NOT_FOUND' });
        session.lastSeen = Date.now();
        res.writeHead(200, {
          ...corsHeaders(),
          'content-type': frame.contentType,
          'content-length': frame.bytes.length,
          'cache-control': 'private, no-store',
        });
        return res.end(frame.bytes);
      }
      return json(res, 200, recordingSummary(session, { withFrames: true }));
    }
    if (req.method === 'POST' && match[2] === 'recording') {
      const body = await bodyJson(req);
      if (body.enabled === true)
        startFrameRecording(session, { intervalMs: body.intervalMs });
      else if (body.enabled === false) stopFrameRecording(session);
      return json(res, 200, recordingSummary(session));
    }
    if (req.method === 'GET' && match[2] === 'stream') return streamFrames(req, res, session);
    if (req.method === 'GET' && match[2] === 'screenshot') {
      const quality = Math.min(80, Math.max(35, Number(url.searchParams.get('quality') || 65)));
      const image = await session.page.screenshot({
        type: 'jpeg',
        quality,
        animations: 'disabled',
      });
      res.writeHead(200, {
        ...corsHeaders(),
        'content-type': 'image/jpeg',
        'content-length': image.length,
      });
      return res.end(image);
    }
    if (req.method === 'GET' && match[2] === 'events')
      return json(res, 200, { events: session.events, url: session.page?.url() || '', viewport: session.page?.viewportSize(), filePicker: Boolean(session.fileChooser && session.fileChooserPage === session.page), dialog: session.dialog && session.dialogPage === session.page ? { type: session.dialog.type(), message: session.dialog.message().slice(0, 2000) } : null, activeTabId: session.activeTabId, tabs: [...(session.pages || new Map()).entries()].map(([id, page]) => ({ id, url: page.url() })) });
    if (req.method === 'GET' && match[2] === 'downloads')
      return json(res, 200, {
        downloads: [...session.downloads.values()].map(({ filePath, ...download }) => download),
      });
    if (req.method === 'GET' && match[2] === 'snapshot')
      return json(res, 200, await snapshotPage(session));
    if (req.method === 'GET' && match[2] === 'audit')
      return json(res, 200, await auditPage(session));
    if (req.method === 'POST' && match[2] === 'uploads')
      return json(res, 200, await receiveBrowserUpload(session, req));
    if (req.method === 'POST' && match[2] === 'actions') {
      const metrics = await runActions(session, await readBody(req));
      // Persist through the same coalesced OAuth checkpoint queue without blocking input.
      void session.checkpointProviderState?.();
      return json(res, 200, { ok: true, url: session.page.url(), viewport: session.page.viewportSize(), ...metrics });
    }
    if (req.method === 'POST' && match[2] === 'imports')
      return json(res, 200, await uploadDownloadToSignedStorage(session, await readBody(req)));
    if (req.method === 'POST' && match[2] === 'batch-imports')
      return json(res, 200, await batchUploadDownloadsToSignedStorage(session, await readBody(req)));
    if (req.method === 'DELETE' && !match[2]) {
      await destroySession(session.id);
      return json(res, 200, { ok: true });
    }
    return json(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    const status = error instanceof BrowserServiceError || error instanceof TerminalSessionError ? error.status : 500;
    const code = error instanceof BrowserServiceError || error instanceof TerminalSessionError ? error.code : 'worker_failure';
    json(res, status, { error: code, retryable: status === 429 || status === 503 });
  }
});

async function cleanupExpiredBrowserSessions() {
  const pending = [];
  for (const [id, session] of sessions)
    if (browserSessionExpired(session, { ttlMs: sessionTtlMs }))
      pending.push(destroySession(id, {
        // A reconnect or action during the durable checkpoint cancels expiry.
        canRetire: () => browserSessionExpired(session, { ttlMs: sessionTtlMs }),
      }).catch(()=>console.warn('Idle browser session retained because checkpoint failed')));
  await Promise.all(pending);
}

const cleanupTimer = setInterval(() => {
  void cleanupExpiredBrowserSessions();
  for (const [id, test] of learnerTests) if (test.state !== 'running' && test.createdAt < Date.now() - 2 * 60 * 60_000) learnerTests.delete(id);
}, 30_000).unref();

const heartbeatTimer = setInterval(() => {
  void browserManager.heartbeat();
}, heartbeatIntervalMs);
heartbeatTimer.unref();

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(cleanupTimer);
  clearInterval(heartbeatTimer);
  clearInterval(workspaceCheckpointTimer);
  await withTimeout(
    Promise.all([terminalSessions.shutdown().then(()=>workspaceCheckpoint?.checkpoint()),Promise.all([...sessions.keys()].map(id=>destroySession(id,{force:true}))).then(() => browserManager.shutdown())]),
    10_000,
  ).catch(() => undefined);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
const workspaceCheckpointTimer=setInterval(()=>{
  if(workspaceCheckpoint&&workspaceRecovery.ready&&!shuttingDown)void checkpointWorkspace().catch(()=>{});
},60000).unref();
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(port, '0.0.0.0', () => {
    console.info(`Studio browser listening on ${port}`);
    void (async()=>{
      try{if(workspaceCheckpoint)await workspaceCheckpoint.initialize();else await fs.promises.mkdir(workspaceRoot,{recursive:true});workspaceRecovery={...workspaceRecovery,ready:true,state:'ready'};}
      catch{workspaceRecovery={...workspaceRecovery,ready:false,state:'restore_failed'};console.error('Studio workspace recovery failed; existing files were preserved');}
    })();
    void providerSessions.checkReadiness().then(status => {
      if (!status.ready) console.error('Studio provider persistence not ready', status.error);
    });
    void browserManager
      .getBrowser()
      .catch((error) =>
        console.error(
          'Studio browser pre-warm failed',
          error instanceof Error ? error.message : error,
        ),
      );
  });
}

