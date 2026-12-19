/**
 * Application identity capture + automatic approval (owner rules, Dec 7 2026):
 *
 * - The APPLICATION collects everything identity needs (legal name, DOB, full
 *   address, SSN via the secure identity record, ID type/issuing
 *   state/expiration, ID front + back + selfie uploads) on every program and
 *   both surfaces.
 * - Identity approval is AUTOMATIC once the packet verifies — no manual or
 *   person review step, no admin click, no review-queue item.
 * - The SSN is transmitted only into the secure pattern (hash + last4 in
 *   secure_identity). It must never appear in plaintext anywhere else.
 *
 * These tests drive the shared assembler in lib/identity/application-identity
 * against an in-memory Supabase fake. On the pre-fix code the module does not
 * exist and approval never assembled identity at all, so the suite fails;
 * with the fix it passes.
 */
import { beforeEach, describe, expect, it } from 'vitest';

process.env.SSN_SALT = process.env.SSN_SALT || 'application-identity-test-salt';

import {
  assembleApplicationIdentity,
  captureApplicationIdentity,
  evaluateIdentityPacket,
} from '@/lib/identity/application-identity';

// ── In-memory Supabase fake ─────────────────────────────────────────────────

type Row = Record<string, any>;

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  private payload: any = null;
  private onConflict: string | null = null;
  private limitCount: number | null = null;

  constructor(
    private db: FakeDb,
    private table: string,
  ) {}

  select() {
    return this;
  }
  insert(payload: Row | Row[]) {
    this.mode = 'insert';
    this.payload = payload;
    return this;
  }
  update(patch: Row) {
    this.mode = 'update';
    this.payload = patch;
    return this;
  }
  upsert(payload: Row, options?: { onConflict?: string }) {
    this.mode = 'upsert';
    this.payload = payload;
    this.onConflict = options?.onConflict ?? null;
    return this;
  }
  eq(column: string, value: any) {
    this.filters.push((row) => row[column] === value);
    return this;
  }
  in(column: string, values: any[]) {
    this.filters.push((row) => values.includes(row[column]));
    return this;
  }
  is(column: string, value: any) {
    this.filters.push((row) => row[column] === value || (value === null && row[column] == null));
    return this;
  }
  order() {
    return this;
  }
  limit(count: number) {
    this.limitCount = count;
    return this;
  }

  private matching(): Row[] {
    return this.db.rows(this.table).filter((row) => this.filters.every((f) => f(row)));
  }

  private execute(): { data: any; error: null } {
    const table = this.db.rows(this.table);
    if (this.mode === 'insert') {
      const rows = Array.isArray(this.payload) ? this.payload : [this.payload];
      const inserted = rows.map((row) => ({ id: row.id ?? `row-${++this.db.seq}`, ...row }));
      table.push(...inserted);
      return { data: inserted, error: null };
    }
    if (this.mode === 'upsert') {
      const key = this.onConflict ?? 'id';
      const existing = table.find((row) => row[key] === this.payload[key]);
      if (existing) Object.assign(existing, this.payload);
      else table.push({ id: this.payload.id ?? `row-${++this.db.seq}`, ...this.payload });
      return { data: null, error: null };
    }
    if (this.mode === 'update') {
      const matched = this.matching();
      for (const row of matched) Object.assign(row, this.payload);
      return { data: matched, error: null };
    }
    let matched = this.matching();
    if (this.limitCount != null) matched = matched.slice(0, this.limitCount);
    return { data: matched, error: null };
  }

  maybeSingle() {
    const { data } = this.execute();
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    return Promise.resolve({ data: rows[0] ?? null, error: null });
  }
  single() {
    const { data } = this.execute();
    const rows = Array.isArray(data) ? data : data ? [data] : [];
    return Promise.resolve({ data: rows[0] ?? null, error: null });
  }
  then(resolve: (value: { data: any; error: null }) => unknown) {
    return Promise.resolve(this.execute()).then(resolve);
  }
}

class FakeDb {
  seq = 0;
  private tables = new Map<string, Row[]>();
  rows(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }
  seed(table: string, rows: Row[]) {
    this.tables.set(table, rows.map((row) => ({ ...row })));
  }
  from(table: string) {
    return new FakeQuery(this, table);
  }
  /** Serialize every stored row — used to prove no plaintext SSN is stored. */
  dump(): string {
    return JSON.stringify([...this.tables.values()]);
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const USER_ID = 'user-kimberly';
const APPLICATION_ID = 'app-kimberly';
const SSN = '123-45-6789';

function completePacketDocuments() {
  return [
    {
      id: 'doc-front',
      user_id: null,
      application_id: null,
      document_type: 'photo_id',
      status: 'pending_review',
      verification_status: 'pending',
      verified: false,
      metadata: {
        identity_part: 'front',
        id_type: 'drivers_license',
        issuing_state: 'IN',
        expiration_date: '2030-01-01',
        normalized_email: 'kimberly@example.com',
        program_slug: 'bookkeeping',
        staged: true,
      },
    },
    {
      id: 'doc-back',
      user_id: null,
      application_id: null,
      document_type: 'photo_id',
      status: 'pending_review',
      verification_status: 'pending',
      verified: false,
      metadata: {
        identity_part: 'back',
        id_type: 'drivers_license',
        issuing_state: 'IN',
        expiration_date: '2030-01-01',
        normalized_email: 'kimberly@example.com',
        program_slug: 'bookkeeping',
        staged: true,
      },
    },
    {
      id: 'doc-selfie',
      user_id: null,
      application_id: null,
      document_type: 'photo_id',
      status: 'pending_review',
      verification_status: 'pending',
      verified: false,
      metadata: {
        identity_part: 'selfie',
        id_type: 'drivers_license',
        issuing_state: 'IN',
        expiration_date: '2030-01-01',
        normalized_email: 'kimberly@example.com',
        program_slug: 'bookkeeping',
        staged: true,
      },
    },
  ];
}

function applicationRow(overrides: Row = {}) {
  return {
    id: APPLICATION_ID,
    email: 'kimberly@example.com',
    first_name: 'Kimberly',
    last_name: 'Pritchett',
    program_slug: 'bookkeeping',
    date_of_birth: '1979-10-26',
    address: '4009 Meadows Way Apt 203',
    city: 'Indianapolis',
    state: 'Indiana',
    zip: '46205',
    ...overrides,
  };
}

describe('application identity packet evaluation', () => {
  it('requires SSN on file plus front, back and selfie', () => {
    const docs = completePacketDocuments();
    expect(evaluateIdentityPacket({ documents: docs, ssnOnFile: true }).complete).toBe(true);
    expect(evaluateIdentityPacket({ documents: docs, ssnOnFile: false }).complete).toBe(false);
    expect(
      evaluateIdentityPacket({
        documents: docs.filter((d) => d.metadata.identity_part !== 'selfie'),
        ssnOnFile: true,
      }).complete,
    ).toBe(false);
  });

  it('accepts a passport without an ID back', () => {
    const docs = completePacketDocuments()
      .filter((d) => d.metadata.identity_part !== 'back')
      .map((d) => ({ ...d, metadata: { ...d.metadata, id_type: 'passport' } }));
    expect(evaluateIdentityPacket({ documents: docs, ssnOnFile: true }).complete).toBe(true);
  });
});

describe('captureApplicationIdentity (submission time)', () => {
  let db: FakeDb;
  beforeEach(() => {
    db = new FakeDb();
    db.seed('documents', completePacketDocuments());
    db.seed('profiles', [{ id: USER_ID, date_of_birth: null, address: null, verified: false }]);
  });

  it('stores only the SSN hash + last4 and links staged documents unverified', async () => {
    const result = await captureApplicationIdentity(db as any, {
      userId: USER_ID,
      applicationId: APPLICATION_ID,
      email: 'kimberly@example.com',
      programSlug: 'bookkeeping',
      packet: {
        ssn: SSN,
        idType: 'drivers_license',
        idState: 'IN',
        idExpiration: '2030-01-01',
        documentIds: ['doc-front', 'doc-back', 'doc-selfie'],
      },
    });

    expect(result.ssnStored).toBe(true);
    const secure = db.rows('secure_identity');
    expect(secure).toHaveLength(1);
    expect(secure[0].user_id).toBe(USER_ID);
    expect(secure[0].ssn_last4).toBe('6789');
    expect(typeof secure[0].ssn_hash).toBe('string');
    expect(secure[0].ssn_hash.length).toBeGreaterThan(16);
    // The full SSN must not appear anywhere in stored state.
    expect(db.dump()).not.toContain('123-45-6789');
    expect(db.dump()).not.toContain('123456789');

    const docs = db.rows('documents');
    expect(docs.every((d) => d.user_id === USER_ID)).toBe(true);
    expect(docs.every((d) => d.application_id === APPLICATION_ID)).toBe(true);
    // Uploads are created unverified; approval happens at assembly time.
    expect(docs.every((d) => d.verified === false)).toBe(true);
    expect(result.linkedDocumentIds.sort()).toEqual(['doc-back', 'doc-front', 'doc-selfie']);
  });

  it('links staged documents by email + program when no document ids are passed', async () => {
    const result = await captureApplicationIdentity(db as any, {
      userId: USER_ID,
      applicationId: APPLICATION_ID,
      email: 'kimberly@example.com',
      programSlug: 'bookkeeping',
      packet: { ssn: SSN },
    });
    expect(result.linkedDocumentIds.sort()).toEqual(['doc-back', 'doc-front', 'doc-selfie']);
  });

  it('accepts an ITIN and stores it typed as an ITIN, never as an SSN (Dec 18, 2026)', async () => {
    const result = await captureApplicationIdentity(db as any, {
      userId: USER_ID,
      applicationId: APPLICATION_ID,
      email: 'michelle@example.com',
      programSlug: 'cosmetology-apprenticeship',
      packet: { ssn: '900-50-0001', taxIdType: 'itin' },
    });
    expect(result.ssnStored).toBe(true);
    const secure = db.rows('secure_identity');
    expect(secure).toHaveLength(1);
    expect(secure[0].tax_id_type).toBe('itin');
    expect(secure[0].ssn_last4).toBe('0001');
    expect(db.dump()).not.toContain('900500001');
    expect(db.dump()).not.toContain('900-50-0001');
  });

  it('stores a real SSN typed as an SSN', async () => {
    const result = await captureApplicationIdentity(db as any, {
      userId: USER_ID,
      applicationId: APPLICATION_ID,
      packet: { ssn: SSN, taxIdType: 'ssn' },
    });
    expect(result.ssnStored).toBe(true);
    expect(db.rows('secure_identity')[0].tax_id_type).toBe('ssn');
  });

  it('never throws on an invalid SSN — the packet simply stays incomplete', async () => {
    const result = await captureApplicationIdentity(db as any, {
      userId: USER_ID,
      applicationId: APPLICATION_ID,
      packet: { ssn: '000-00-0000' },
    });
    expect(result.ssnStored).toBe(false);
    expect(db.rows('secure_identity')).toHaveLength(0);
  });
});

describe('assembleApplicationIdentity (approval time)', () => {
  let db: FakeDb;
  beforeEach(() => {
    db = new FakeDb();
    db.seed('profiles', [
      { id: USER_ID, date_of_birth: null, address: null, city: null, state: null, zip: null, verified: false },
    ]);
    db.seed(
      'documents',
      completePacketDocuments().map((d) => ({ ...d, user_id: USER_ID, application_id: APPLICATION_ID })),
    );
    db.seed('secure_identity', [{ user_id: USER_ID, ssn_last4: '6789', ssn_hash: 'hash' }]);
  });

  it('fills the profile from the application and approves identity automatically', async () => {
    const result = await assembleApplicationIdentity(db as any, {
      userId: USER_ID,
      application: applicationRow(),
    });

    expect(result.packetComplete).toBe(true);
    expect(result.approved).toBe(true);

    const profile = db.rows('profiles')[0];
    expect(profile.date_of_birth).toBe('1979-10-26');
    expect(profile.address).toBe('4009 Meadows Way Apt 203');
    expect(profile.city).toBe('Indianapolis');
    expect(profile.state).toBe('Indiana');
    expect(profile.zip).toBe('46205');
    expect(profile.verified).toBe(true);

    const docs = db.rows('documents');
    expect(docs.every((d) => d.status === 'approved' && d.verification_status === 'approved' && d.verified === true)).toBe(true);

    const verifications = db.rows('id_verifications');
    expect(verifications).toHaveLength(1);
    expect(verifications[0].user_id).toBe(USER_ID);
    expect(verifications[0].status).toBe('approved');
    // Automatic approval — never the manual-review provider, no review queue.
    expect(verifications[0].provider).toBe('application_auto');
    expect(db.rows('review_queue')).toHaveLength(0);
  });

  it('is idempotent — a second assembly does not duplicate the verification', async () => {
    await assembleApplicationIdentity(db as any, { userId: USER_ID, application: applicationRow() });
    const second = await assembleApplicationIdentity(db as any, {
      userId: USER_ID,
      application: applicationRow(),
    });
    expect(second.approved).toBe(true);
    expect(db.rows('id_verifications')).toHaveLength(1);
  });

  it('fills the profile but does NOT auto-approve an incomplete packet', async () => {
    db.seed(
      'documents',
      completePacketDocuments()
        .filter((d) => d.metadata.identity_part !== 'selfie')
        .map((d) => ({ ...d, user_id: USER_ID, application_id: APPLICATION_ID })),
    );
    const result = await assembleApplicationIdentity(db as any, {
      userId: USER_ID,
      application: applicationRow(),
    });
    expect(result.packetComplete).toBe(false);
    expect(result.approved).toBe(false);
    expect(result.missing).toContain('selfie');
    expect(db.rows('profiles')[0].date_of_birth).toBe('1979-10-26');
    expect(db.rows('profiles')[0].verified).toBe(false);
    expect(db.rows('id_verifications')).toHaveLength(0);
    expect(db.rows('documents').every((d) => d.verified === false)).toBe(true);
  });

  it('never overwrites profile values that are already present', async () => {
    db.seed('profiles', [
      {
        id: USER_ID,
        date_of_birth: '1980-01-01',
        address: '1 Existing Way',
        city: null,
        state: null,
        zip: null,
        verified: false,
      },
    ]);
    await assembleApplicationIdentity(db as any, { userId: USER_ID, application: applicationRow() });
    const profile = db.rows('profiles')[0];
    expect(profile.date_of_birth).toBe('1980-01-01');
    expect(profile.address).toBe('1 Existing Way');
    expect(profile.city).toBe('Indianapolis');
  });

  it('assembles from staged documents even when capture never linked them', async () => {
    db.seed('documents', completePacketDocuments());
    const result = await assembleApplicationIdentity(db as any, {
      userId: USER_ID,
      application: applicationRow(),
    });
    expect(result.approved).toBe(true);
    expect(db.rows('documents').every((d) => d.user_id === USER_ID)).toBe(true);
  });
});
