import { describe, expect, it, vi } from 'vitest';

import {
  buildPexelsLicenseRecord,
  serverLicenseEvidence,
  validateServerLicenseRecord,
} from '@/lib/studio/media-acquisition/license-record';
import { PexelsClient, PexelsError } from '@/lib/studio/media-acquisition/pexels-client';
import { matchSceneCandidates, deriveSceneQueries } from '@/lib/studio/media-acquisition/matcher';
import {
  assertLicenseEvidence,
  MediaLicenseEvidenceError,
  writeStoredLicensedEntitlement,
} from '@/lib/studio/media-acquisition/entitlement-writer';
import {
  classifyEnvatoSnapshot,
  StudioBrowserClient,
  verifyEnvatoHeldSession,
} from '@/lib/studio/media-acquisition/envato-session-client';
import {
  claimMediaAcquisitionRuns,
  processMediaAcquisitionRun,
  type MediaAcquisitionDeps,
} from '@/lib/studio/media-acquisition/worker';
import {
  hasCourseLicense,
  observedLicenseEvidence,
} from '@/lib/ultimate-course-builder/adapters/platform-media';
import {
  licensedMediaBelongsToCourse,
  recommendLicensedMediaForCourse,
  storedLicensedMediaMetadata,
} from '@/lib/media/licensed-course-media';
import { evaluateCompletedStudioTask } from '@/lib/devstudio/studio-run-reconciler';
import type { AcquiredAsset, MediaCandidate } from '@/lib/studio/media-acquisition/types';

/* ------------------------------------------------------------------ */
/* In-memory Supabase fake implementing only the chains under test.    */
/* ------------------------------------------------------------------ */

type Row = Record<string, any>;

function matchCondition(row: Row, condition: string): boolean {
  const andMatch = condition.match(/^and\((.*)\)$/);
  if (andMatch) return andMatch[1].split(/,(?![^()]*\))/)
    .every((part) => matchCondition(row, part.trim()));
  const parts = condition.split('.');
  const field = parts[0];
  const op = parts[1];
  const value = parts.slice(2).join('.');
  if (op === 'eq') return String(row[field] ?? '') === value;
  if (op === 'lt') return String(row[field] ?? '') < value;
  if (op === 'gt') return String(row[field] ?? '') > value;
  return false;
}

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private orderSpec: { field: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private operation: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  private payload: any = null;
  private upsertOptions: any = null;
  private selectAfterWrite = false;

  constructor(private db: FakeDb, private table: string) {}

  select() { if (this.operation !== 'select') this.selectAfterWrite = true; return this; }
  insert(payload: any) { this.operation = 'insert'; this.payload = payload; return this; }
  update(payload: any) { this.operation = 'update'; this.payload = payload; return this; }
  upsert(payload: any, options?: any) { this.operation = 'upsert'; this.payload = payload; this.upsertOptions = options; return this; }
  eq(field: string, value: unknown) { this.filters.push((row) => row[field] === value); return this; }
  like(field: string, pattern: string) {
    const regex = new RegExp(`^${pattern.replace(/%/g, '.*')}$`);
    this.filters.push((row) => regex.test(String(row[field] ?? '')));
    return this;
  }
  or(expression: string) {
    const terms = expression.split(/,(?![^()]*\))(?![^()]*\))/).map((t) => t.trim()).filter(Boolean);
    // Split top-level terms: a term is either field.op.value or and(...).
    const topTerms: string[] = [];
    let depth = 0; let current = '';
    for (const ch of expression) {
      if (ch === '(') depth += 1;
      if (ch === ')') depth -= 1;
      if (ch === ',' && depth === 0) { topTerms.push(current); current = ''; continue; }
      current += ch;
    }
    if (current) topTerms.push(current);
    void terms;
    this.filters.push((row) => topTerms.some((term) => matchCondition(row, term.trim())));
    return this;
  }
  order(field: string, options?: { ascending?: boolean }) {
    this.orderSpec = { field, ascending: options?.ascending !== false };
    return this;
  }
  limit(count: number) { this.limitCount = count; return this; }

  private rows(): Row[] {
    if (!this.db.tables.has(this.table)) this.db.tables.set(this.table, []);
    return this.db.tables.get(this.table)!;
  }

  private execute(): { data: any; error: any } {
    const now = new Date().toISOString();
    if (this.operation === 'insert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload];
      const inserted = items.map((item) => {
        const row = { id: item.id ?? this.db.nextId(), created_at: now, updated_at: now, ...item };
        this.rows().push(row);
        return row;
      });
      return { data: this.selectAfterWrite ? inserted : null, error: null };
    }
    if (this.operation === 'upsert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload];
      const conflictFields = String(this.upsertOptions?.onConflict ?? 'id').split(',');
      const written: Row[] = [];
      for (const item of items) {
        const existing = this.rows().find((row) =>
          conflictFields.every((field) => String(row[field] ?? '') === String(item[field] ?? '')));
        if (existing) {
          if (!this.upsertOptions?.ignoreDuplicates) Object.assign(existing, item, { updated_at: now });
          written.push(existing);
        } else {
          const row = { id: item.id ?? this.db.nextId(), created_at: now, updated_at: now, ...item };
          this.rows().push(row);
          written.push(row);
        }
      }
      return { data: this.selectAfterWrite ? written : null, error: null };
    }
    const matched = this.rows().filter((row) => this.filters.every((f) => f(row)));
    if (this.operation === 'update') {
      for (const row of matched) Object.assign(row, this.payload, { updated_at: this.payload?.updated_at ?? now });
      return { data: this.selectAfterWrite ? matched : null, error: null };
    }
    let result = [...matched];
    if (this.orderSpec) {
      const { field, ascending } = this.orderSpec;
      result.sort((a, b) => {
        const cmp = String(a[field] ?? '').localeCompare(String(b[field] ?? ''));
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitCount !== null) result = result.slice(0, this.limitCount);
    if (this.table === 'course_lesson_media_matches') {
      result = result.map((row) => this.db.embedMatch(row));
    }
    return { data: result, error: null };
  }

  async single() {
    const { data, error } = this.execute();
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    if (error || rows.length !== 1) return { data: null, error: error ?? new Error('not exactly one row') };
    return { data: rows[0], error: null };
  }

  async maybeSingle() {
    const { data, error } = this.execute();
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    if (error) return { data: null, error };
    return { data: rows[0] ?? null, error: null };
  }

  then(resolve: any, reject: any) {
    return Promise.resolve(this.execute()).then(resolve, reject);
  }
}

class FakeDb {
  tables = new Map<string, Row[]>();
  storageObjects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  private counter = 0;

  nextId() { this.counter += 1; return `00000000-0000-4000-8000-${String(this.counter).padStart(12, '0')}`; }

  seed(table: string, rows: Row[]) { this.tables.set(table, rows); }
  rows(table: string): Row[] { return this.tables.get(table) ?? []; }

  embedMatch(row: Row): Row {
    const lesson = this.rows('course_lessons').find((entry) => entry.id === row.lesson_id);
    const entitlement = this.rows('licensed_media_entitlements').find((entry) => entry.id === row.entitlement_id);
    return {
      ...row,
      course_lessons: lesson ? { title: lesson.title } : null,
      licensed_media_entitlements: entitlement ?? null,
    };
  }

  from(table: string) { return new FakeQuery(this, table); }

  storage = {
    from: (_bucket: string) => ({
      upload: async (path: string, bytes: Uint8Array, options?: { contentType?: string }) => {
        this.storageObjects.set(path, { bytes, contentType: options?.contentType });
        return { data: { path }, error: null };
      },
      remove: async (paths: string[]) => {
        for (const path of paths) this.storageObjects.delete(path);
        return { data: [], error: null };
      },
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const COURSE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '964dc85a-bce8-4e67-92eb-198ffafb2384';

function pexelsVideoCandidate(overrides: Partial<MediaCandidate> = {}): MediaCandidate {
  return {
    provider: 'pexels',
    providerItemId: '3195394',
    title: 'chef dicing onions on a cutting board in a commercial kitchen',
    itemUrl: 'https://www.pexels.com/video/chef-dicing-onions-3195394/',
    downloadUrl: 'https://videos.pexels.com/video-files/3195394/3195394-hd.mp4',
    mimeType: 'video/mp4',
    kind: 'video',
    durationSeconds: 24,
    creatorName: 'Jane Cook',
    creatorUrl: 'https://www.pexels.com/@jane-cook',
    ...overrides,
  };
}

function pexelsAcquired(overrides: Partial<MediaCandidate> = {}): AcquiredAsset {
  const candidate = pexelsVideoCandidate(overrides);
  return {
    candidate,
    bytes: new Uint8Array([1, 2, 3, 4]),
    mimeType: 'video/mp4',
    license: buildPexelsLicenseRecord({
      itemId: candidate.providerItemId,
      itemUrl: candidate.itemUrl,
      creatorName: candidate.creatorName,
      creatorUrl: candidate.creatorUrl,
    }) as unknown as Record<string, unknown>,
  };
}

function mediaRunContext(courseId = COURSE_ID) {
  return {
    ultimate_course_id: courseId,
    competency_id: 'comp-1',
    canonical_lesson_id: 'lesson-1',
    browser_target: 'https://app.envato.com/workspaces',
    media_gaps: [
      { sceneId: 'scene:demo-knife-skills', visualRequirement: 'chef dicing onions on a cutting board in a commercial kitchen', reason: 'missing' },
      { sceneId: 'scene:expo-ticket-graphic', visualRequirement: 'animated expo ticket price graphic with calculator overlay split screen', reason: 'missing' },
    ],
  };
}

function seedMediaRun(db: FakeDb, overrides: Row = {}): Row {
  const run: Row = {
    id: 'run-1',
    user_id: OWNER_ID,
    course_id: COURSE_ID,
    status: 'planning',
    idempotency_key: `ultimate-media:${COURSE_ID}:comp-1`,
    context: mediaRunContext(),
    result: {},
    created_at: '2026-12-24T00:00:00.000Z',
    updated_at: '2026-12-24T00:00:00.000Z',
    ...overrides,
  };
  db.seed('studio_runs', [...db.rows('studio_runs'), run]);
  return run;
}

/* ------------------------------------------------------------------ */
/* License records                                                     */
/* ------------------------------------------------------------------ */

describe('server license records', () => {
  it('builds and validates a Pexels record from the provider response fields', () => {
    const record = buildPexelsLicenseRecord({
      itemId: 3195394,
      itemUrl: 'https://www.pexels.com/video/chef-dicing-onions-3195394/',
      creatorName: 'Jane Cook',
      creatorUrl: 'https://www.pexels.com/@jane-cook',
    });
    expect(record.licenseType).toBe('Pexels License');
    expect(record.itemId).toBe('3195394');
    expect(record.attribution).toContain('Jane Cook');
    expect(validateServerLicenseRecord(record, 'pexels')).not.toBeNull();
  });

  it('rejects tampered or inconsistent records', () => {
    const record = buildPexelsLicenseRecord({
      itemId: '3195394',
      itemUrl: 'https://www.pexels.com/video/chef-dicing-onions-3195394/',
    });
    // Item ID disagreement with the entitlement row.
    expect(serverLicenseEvidence({
      provider: 'pexels', provider_item_id: '9999999', metadata: { licenseRecord: record },
    })).toBeUndefined();
    // Future capture time.
    expect(validateServerLicenseRecord(
      { ...record, capturedAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() }, 'pexels',
    )).toBeNull();
    // Non-HTTPS / off-domain item URL.
    expect(validateServerLicenseRecord(
      { ...record, itemUrl: 'http://www.pexels.com/video/x/' }, 'pexels',
    )).toBeNull();
    expect(validateServerLicenseRecord(
      { ...record, itemUrl: 'https://example.com/video/x/' }, 'pexels',
    )).toBeNull();
    // A bare terms assertion is not a record.
    expect(validateServerLicenseRecord(
      { ...record, licenseType: 'Some Other License' }, 'pexels',
    )).toBeNull();
    expect(serverLicenseEvidence({ provider: 'pexels', provider_item_id: '3195394', metadata: {} }))
      .toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* Acceptance predicates                                               */
/* ------------------------------------------------------------------ */

describe('platform-media acceptance predicates', () => {
  it('accepts a server-acquired Pexels entitlement scoped and stored for the course', () => {
    const acquired = pexelsAcquired();
    const entitlement = {
      provider: 'pexels',
      provider_item_id: acquired.candidate.providerItemId,
      item_url: acquired.candidate.itemUrl,
      metadata: {
        courseId: COURSE_ID,
        referenceCourseIds: [COURSE_ID],
        storage_bucket: 'course_videos',
        storage_path: 'licensed-library/pexels/3195394/abc.mp4',
        licenseRecord: acquired.license,
      },
    };
    expect(hasCourseLicense(entitlement as any, COURSE_ID)).toBe(true);
    expect(observedLicenseEvidence(entitlement as any)).toBe(acquired.candidate.itemUrl);
    // Same row, wrong course: scope still gates.
    expect(hasCourseLicense(entitlement as any, '22222222-2222-4222-8222-222222222222')).toBe(false);
  });

  it('refuses a Pexels entitlement with no provider record', () => {
    const entitlement = {
      provider: 'pexels',
      provider_item_id: '3195394',
      item_url: 'https://www.pexels.com/video/chef-dicing-onions-3195394/',
      metadata: {
        courseId: COURSE_ID,
        storage_bucket: 'course_videos',
        storage_path: 'licensed-library/pexels/3195394/abc.mp4',
        licenseObserved: true,
        licenseObservedAt: new Date().toISOString(),
      },
    };
    // An observed-flag assertion that suffices for the workspace flow does
    // NOT manufacture a server-side license: the provider record is required.
    expect(hasCourseLicense(entitlement as any, COURSE_ID)).toBe(false);
  });

  it('keeps Envato workspace behavior unchanged', () => {
    const entitlement = {
      provider: 'envato',
      provider_item_id: 'ABC123XYZ',
      item_url: 'https://elements.envato.com/item-ABC123XYZ',
      metadata: {
        courseId: COURSE_ID,
        licenseTermsUrl: 'https://elements.envato.com/license-terms',
        licenseObserved: true,
        licenseObservedAt: '2026-12-20T00:00:00.000Z',
        licenseVerificationStatus: 'verified_item_detail_banner',
      },
    };
    expect(hasCourseLicense(entitlement as any, COURSE_ID)).toBe(true);
    const unobserved = {
      ...entitlement,
      metadata: { courseId: COURSE_ID },
    };
    expect(hasCourseLicense(unobserved as any, COURSE_ID)).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* Matcher                                                             */
/* ------------------------------------------------------------------ */

describe('scene matcher', () => {
  const requirement = 'chef dicing onions on a cutting board in a commercial kitchen';

  it('matches on at least two shared content terms and honors distinctness', () => {
    const match = matchSceneCandidates({
      visualRequirement: requirement,
      stage: 'demonstration',
      candidates: [pexelsVideoCandidate()],
      usedItemIds: new Set(),
    });
    expect(match).not.toBeNull();
    expect(match!.reasons.length).toBeGreaterThanOrEqual(2);
    const reused = matchSceneCandidates({
      visualRequirement: requirement,
      stage: 'demonstration',
      candidates: [pexelsVideoCandidate()],
      usedItemIds: new Set(['pexels:3195394']),
    });
    expect(reused).toBeNull();
  });

  it('rejects single-term coincidences and stills for practical scenes', () => {
    const weak = matchSceneCandidates({
      visualRequirement: requirement,
      stage: 'overview',
      candidates: [pexelsVideoCandidate({ title: 'kitchen' })],
      usedItemIds: new Set(),
    });
    expect(weak).toBeNull();
    const photo = pexelsVideoCandidate({ kind: 'image', mimeType: 'image/jpeg' });
    const practical = matchSceneCandidates({
      visualRequirement: requirement,
      stage: 'guided_practice',
      candidates: [photo],
      usedItemIds: new Set(),
    });
    expect(practical).toBeNull();
    expect(deriveSceneQueries(requirement).length).toBeGreaterThan(1);
  });
});

/* ------------------------------------------------------------------ */
/* Pexels client                                                       */
/* ------------------------------------------------------------------ */

describe('pexels client', () => {
  it('normalizes video search results and picks a capped landscape MP4', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(String(url)).toContain('/v1/videos/search');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          videos: [{
            id: 3195394,
            url: 'https://www.pexels.com/video/chef-dicing-onions-3195394/',
            duration: 24,
            user: { name: 'Jane Cook', url: 'https://www.pexels.com/@jane-cook' },
            video_files: [
              { id: 1, file_type: 'video/mp4', width: 3840, height: 2160, link: 'https://videos.pexels.com/uhd.mp4' },
              { id: 2, file_type: 'video/mp4', width: 1920, height: 1080, link: 'https://videos.pexels.com/hd.mp4' },
            ],
            video_pictures: [{ picture: 'https://images.pexels.com/thumb.jpg' }],
          }],
        }),
      } as any;
    });
    const client = new PexelsClient({ apiKey: 'test-key', fetchImpl: fetchImpl as any });
    const candidates = await client.searchVideos('chef dicing onions');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].downloadUrl).toBe('https://videos.pexels.com/hd.mp4');
    expect(candidates[0].title).toContain('chef dicing onions');
    const record = client.licenseRecordFor(candidates[0]);
    expect(validateServerLicenseRecord(record, 'pexels')).not.toBeNull();
  });

  it('surfaces rate limits as coded retryable errors', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) }) as any);
    const client = new PexelsClient({ apiKey: 'test-key', fetchImpl: fetchImpl as any });
    await expect(client.searchVideos('anything')).rejects.toMatchObject({
      name: 'PexelsError', status: 429, retryable: true,
    });
    expect(PexelsError).toBeDefined();
  });
});

/* ------------------------------------------------------------------ */
/* Entitlement writer + no-fabrication guard                           */
/* ------------------------------------------------------------------ */

describe('entitlement writer', () => {
  it('refuses to write an asset without license evidence — before any upload', async () => {
    const db = new FakeDb();
    const unlicensed: AcquiredAsset = {
      candidate: pexelsVideoCandidate(),
      bytes: new Uint8Array([9, 9]),
      mimeType: 'video/mp4',
      license: {},
    };
    expect(() => assertLicenseEvidence(unlicensed)).toThrow(MediaLicenseEvidenceError);
    await expect(writeStoredLicensedEntitlement(db as any, {
      courseId: COURSE_ID,
      scene: { key: 'k', sceneId: 'scene:demo-knife-skills', visualRequirement: 'chef dicing onions' },
      acquired: unlicensed,
      userId: OWNER_ID,
    })).rejects.toThrow(MediaLicenseEvidenceError);
    expect(db.storageObjects.size).toBe(0);
    expect(db.rows('licensed_media_entitlements')).toHaveLength(0);
  });

  it('writes a stored, course-scoped entitlement the acceptance machinery recognizes', async () => {
    const db = new FakeDb();
    const acquired = pexelsAcquired();
    const written = await writeStoredLicensedEntitlement(db as any, {
      courseId: COURSE_ID,
      scene: { key: 'k', sceneId: 'scene:demo-knife-skills', visualRequirement: 'chef dicing onions on a cutting board' },
      acquired,
      userId: OWNER_ID,
    });
    expect(db.storageObjects.has(written.storagePath)).toBe(true);
    expect(written.storagePath.startsWith('licensed-library/pexels/3195394/')).toBe(true);
    const [row] = db.rows('licensed_media_entitlements');
    expect(row.provider).toBe('pexels');
    expect(row.license_type).toBe('Pexels License');
    expect(licensedMediaBelongsToCourse(row.metadata, COURSE_ID)).toBe(true);
    expect(storedLicensedMediaMetadata(row.metadata)).not.toBeNull();
    expect(hasCourseLicense(row as any, COURSE_ID)).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* recommendLicensedMediaForCourse accepts server acquisitions         */
/* ------------------------------------------------------------------ */

describe('recommendLicensedMediaForCourse fixture', () => {
  it('suggests a server-acquired asset for its lesson', async () => {
    const db = new FakeDb();
    db.seed('course_lessons', [{
      id: 'lesson-1',
      course_id: COURSE_ID,
      title: 'Knife skills: chef dicing onions on a cutting board in a commercial kitchen',
      content: { experience: { narrationScript: 'Watch the chef dicing onions on a cutting board.' } },
      learning_objectives: ['Dice onions safely'],
    }]);
    const acquired = pexelsAcquired();
    await writeStoredLicensedEntitlement(db as any, {
      courseId: COURSE_ID,
      scene: { key: 'k', sceneId: 'scene:demo-knife-skills', visualRequirement: 'chef dicing onions on a cutting board in a commercial kitchen' },
      acquired,
      userId: OWNER_ID,
    });
    const suggestions = await recommendLicensedMediaForCourse({ db: db as any, courseId: COURSE_ID });
    expect(suggestions.length).toBeGreaterThanOrEqual(1);
    expect((suggestions[0] as any).status).toBe('suggested');
    expect(Number((suggestions[0] as any).match_score)).toBeGreaterThanOrEqual(0.15);
  });
});

/* ------------------------------------------------------------------ */
/* Envato held-session classification                                  */
/* ------------------------------------------------------------------ */

describe('envato held session', () => {
  it('classifies snapshots honestly', () => {
    const authenticated = classifyEnvatoSnapshot({
      url: 'https://app.envato.com/workspaces',
      controls: [
        { ref: 'a', name: 'Workspaces', href: 'https://app.envato.com/workspaces' },
        { ref: 'b', name: 'Account', href: 'https://app.envato.com/account' },
      ],
    });
    expect(authenticated.authenticated).toBe(true);
    const signedOut = classifyEnvatoSnapshot({
      url: 'https://app.envato.com/workspaces',
      controls: [{ ref: 'a', name: 'Sign in', href: 'https://account.envato.com/sign-in' }],
    });
    expect(signedOut.authenticated).toBe(false);
    expect(signedOut.signInCtaPresent).toBe(true);
    const redirected = classifyEnvatoSnapshot({
      url: 'https://account.envato.com/sign-in',
      controls: [],
    });
    expect(redirected.authenticated).toBe(false);
  });

  it('reports no_session when the store has nothing to restore', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: any) => {
      if (init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 's1', token: 't', restored: false, url: 'https://app.envato.com/workspaces' }) } as any;
      }
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    const client = new StudioBrowserClient({ baseUrl: 'https://browser.test', secret: 's', fetchImpl: fetchImpl as any });
    const verdict = await verifyEnvatoHeldSession(client, OWNER_ID);
    expect(verdict.state).toBe('no_session');
  });

  it('reports not_authenticated when a restored session lands on sign-in', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: any) => {
      if (init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({ id: 's1', token: 't', restored: true, url: 'https://app.envato.com/workspaces' }) } as any;
      }
      if (String(url).endsWith('/snapshot')) {
        return { ok: true, status: 200, json: async () => ({
          url: 'https://account.envato.com/sign-in',
          controls: [{ ref: 'a', name: 'Sign in' }],
        }) } as any;
      }
      return { ok: true, status: 200, json: async () => ({}) } as any;
    });
    const client = new StudioBrowserClient({ baseUrl: 'https://browser.test', secret: 's', fetchImpl: fetchImpl as any });
    const verdict = await verifyEnvatoHeldSession(client, OWNER_ID);
    expect(verdict.state).toBe('not_authenticated');
  });
});

/* ------------------------------------------------------------------ */
/* Worker: claim path, happy path, fallback honesty                    */
/* ------------------------------------------------------------------ */

function baseDeps(db: FakeDb, overrides: Partial<MediaAcquisitionDeps> = {}): MediaAcquisitionDeps {
  return {
    pexels: {
      configured: async () => true,
      searchVideos: async () => [],
      searchPhotos: async () => [],
      download: async () => ({ bytes: new Uint8Array([1]), mimeType: 'video/mp4' }),
      licenseRecordFor: (candidate: MediaCandidate) => buildPexelsLicenseRecord({
        itemId: candidate.providerItemId, itemUrl: candidate.itemUrl,
        creatorName: candidate.creatorName, creatorUrl: candidate.creatorUrl,
      }),
    },
    browserClient: new StudioBrowserClient({ baseUrl: 'https://browser.test', secret: 's' }),
    envato: { acquireScene: async () => { throw new Error('not used'); } },
    verifyEnvato: async () => ({ state: 'not_authenticated', evidence: {} }),
    writeEntitlement: writeStoredLicensedEntitlement,
    reconcile: async (dbArg: any, task: any) => {
      const stepStatus = task.status === 'completed' ? 'verified' : task.status === 'blocked' ? 'blocked' : null;
      if (!stepStatus) return;
      await dbArg.from('studio_run_steps').update({ status: stepStatus }).eq('id', task.studio_run_step_id);
    },
    recommend: async () => [],
    acquire: async () => ({ attached: 0, pending: 0 }),
    resume: async () => [],
    now: () => new Date(),
    ...overrides,
  } as MediaAcquisitionDeps;
}

describe('worker claim path', () => {
  it('claims only media runs, creates steps, and never double-claims', async () => {
    const db = new FakeDb();
    seedMediaRun(db);
    seedMediaRun(db, {
      id: 'run-other',
      idempotency_key: 'some-other-run',
      context: { note: 'not a media run' },
    });
    const claimed = await claimMediaAcquisitionRuns(db as any, { limit: 3 });
    expect(claimed).toHaveLength(1);
    expect(claimed[0].run.id).toBe('run-1');
    expect(claimed[0].scenes).toHaveLength(2);
    expect(db.rows('studio_runs').find((row) => row.id === 'run-1')?.status).toBe('executing');
    const second = await claimMediaAcquisitionRuns(db as any, { limit: 3 });
    expect(second).toHaveLength(0);
  });
});

describe('worker fallback honesty', () => {
  it('parks unmatchable scenes as browser_channel_required with reasons, writing nothing', async () => {
    const db = new FakeDb();
    const run = seedMediaRun(db, { status: 'executing' });
    const deps = baseDeps(db);
    const { sceneMediaIntake } = await import('@/lib/ultimate-course-builder/worker/scene-media-intake');
    const scenes = sceneMediaIntake(run.context);
    const summary = await processMediaAcquisitionRun(db as any, run as any, scenes, deps);
    expect(summary.acquired).toBe(0);
    expect(summary.browserChannelRequired).toBe(2);
    expect(db.rows('licensed_media_entitlements')).toHaveLength(0);
    const tasks = db.rows('ai_tasks');
    expect(tasks).toHaveLength(2);
    for (const task of tasks) {
      expect(task.status).toBe('blocked');
      expect(String(task.error_message)).toContain('browser_channel_required');
      expect(String(task.error_message)).toContain('ENVATO_SESSION_NOT_AUTHENTICATED');
    }
    const storedRun = db.rows('studio_runs')[0];
    expect(storedRun.status).toBe('blocked');
    expect(String(storedRun.failure.message)).toContain('browser channel');
    const dispositions = storedRun.context.server_acquisition.scenes;
    expect(Object.values(dispositions).every((d: any) => d.status === 'browser_channel_required' && d.reason)).toBe(true);
    const steps = db.rows('studio_run_steps');
    expect(steps).toHaveLength(2);
    expect(steps.every((step) => step.status === 'blocked')).toBe(true);
  });
});

describe('worker happy path', () => {
  it('acquires, writes the entitlement, and completes a task the evaluator PASSes', async () => {
    const db = new FakeDb();
    const run = seedMediaRun(db, {
      status: 'executing',
      context: {
        ...mediaRunContext(),
        media_gaps: [mediaRunContext().media_gaps[0]],
      },
    });
    const candidate = pexelsVideoCandidate();
    const deps = baseDeps(db, {
      pexels: {
        configured: async () => true,
        searchVideos: async () => [candidate],
        searchPhotos: async () => [],
        download: async () => ({ bytes: new Uint8Array([5, 6, 7]), mimeType: 'video/mp4' }),
        licenseRecordFor: (c: MediaCandidate) => buildPexelsLicenseRecord({
          itemId: c.providerItemId, itemUrl: c.itemUrl, creatorName: c.creatorName, creatorUrl: c.creatorUrl,
        }),
      },
      acquire: async () => ({ attached: 1, pending: 0 }),
    });
    const { sceneMediaIntake } = await import('@/lib/ultimate-course-builder/worker/scene-media-intake');
    const scenes = sceneMediaIntake(run.context);
    const summary = await processMediaAcquisitionRun(db as any, run as any, scenes, deps);
    expect(summary.acquired).toBe(1);
    expect(summary.attached).toBe(1);
    expect(summary.browserChannelRequired).toBe(0);
    const [task] = db.rows('ai_tasks');
    expect(task.status).toBe('completed');
    expect(task.tool_name).toBe('studio.media.acquire');
    expect(evaluateCompletedStudioTask(task).status).toBe('PASS');
    const [entitlement] = db.rows('licensed_media_entitlements');
    expect(entitlement.provider).toBe('pexels');
    expect(hasCourseLicense(entitlement as any, COURSE_ID)).toBe(true);
    const [step] = db.rows('studio_run_steps');
    expect(step.status).toBe('verified');
  });
});
