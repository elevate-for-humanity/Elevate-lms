/**
 * Unit tests for lib/org/invites.ts — the org-invite producer.
 *
 * The load-bearing guarantees under test:
 *  - creating an invite sends its email exactly once;
 *  - re-creating the same organization + email invite while it is still
 *    pending returns the existing invite and sends nothing;
 *  - an expired pending invite is renewed in place and emailed once;
 *  - accepting claims the invite exactly once and lands the user in
 *    organization_users with the invite's role;
 *  - accepting never downgrades an existing active membership.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const sendMock = vi.fn(async () => ({ success: true as const }));

vi.mock('@/lib/email/sendOrgInviteEmail', () => ({
  sendOrgInviteEmail: (...args: unknown[]) => sendMock(...(args as [])),
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

class FakeQuery {
  private mode: 'select' | 'insert' | 'update' = 'select';
  private filters: Array<(row: Row) => boolean> = [];
  private payload: Row | null = null;

  constructor(
    private store: Map<string, Row[]>,
    private table: string,
  ) {}

  private rows(): Row[] {
    if (!this.store.has(this.table)) this.store.set(this.table, []);
    return this.store.get(this.table)!;
  }

  select() {
    return this;
  }

  eq(key: string, value: unknown) {
    this.filters.push((row) => row[key] === value);
    return this;
  }

  is(key: string, value: unknown) {
    this.filters.push((row) => (row[key] ?? null) === value);
    return this;
  }

  order() {
    return this;
  }

  limit() {
    return this;
  }

  insert(payload: Row) {
    this.mode = 'insert';
    this.payload = payload;
    return this;
  }

  update(payload: Row) {
    this.mode = 'update';
    this.payload = payload;
    return this;
  }

  private matching(): Row[] {
    return this.rows().filter((row) => this.filters.every((f) => f(row)));
  }

  private applyWrite(): Row | null {
    if (this.mode === 'insert') {
      const row: Row = {
        id: `row-${this.rows().length + 1}-${Math.random().toString(36).slice(2, 8)}`,
        created_at: new Date().toISOString(),
        invitee_name: null,
        email_sent_at: null,
        accepted_at: null,
        ...this.payload,
      };
      this.rows().push(row);
      return row;
    }
    if (this.mode === 'update') {
      const targets = this.matching();
      for (const row of targets) Object.assign(row, this.payload);
      return targets[0] ?? null;
    }
    return this.matching()[0] ?? null;
  }

  async single() {
    if (this.mode === 'select') {
      const row = this.matching()[0] ?? null;
      return row
        ? { data: row, error: null }
        : { data: null, error: { message: 'no rows' } };
    }
    const row = this.applyWrite();
    return row
      ? { data: row, error: null }
      : { data: null, error: { message: 'no rows' } };
  }

  async maybeSingle() {
    if (this.mode === 'select') {
      return { data: this.matching()[0] ?? null, error: null };
    }
    return { data: this.applyWrite(), error: null };
  }

  // Awaiting a bare chain resolves { data, error } like PostgREST:
  // selects resolve their rows; inserts/updates apply their write first.
  then(
    resolve?: (value: { data: Row[]; error: null }) => unknown,
    reject?: (reason: unknown) => unknown,
  ) {
    let result: { data: Row[]; error: null };
    if (this.mode === 'select') {
      result = { data: this.matching(), error: null };
    } else {
      const row = this.applyWrite();
      result = { data: row ? [row] : [], error: null };
    }
    return Promise.resolve(result).then(resolve, reject);
  }
}

function makeDb() {
  const store = new Map<string, Row[]>();
  store.set('organizations', [{ id: 'org-1', name: 'QA Org' }]);
  store.set('org_invites', []);
  store.set('organization_users', []);
  return {
    store,
    from(table: string) {
      return new FakeQuery(store, table);
    },
  };
}

import { createOrgInvite, acceptOrgInvite, OrgInviteError } from '@/lib/org/invites';

const baseInput = {
  organizationId: 'org-1',
  email: 'NewPerson@Example.org',
  inviteeName: 'New Person',
  role: 'instructor' as const,
  createdBy: 'staff-1',
  inviterName: 'Staff One',
};

describe('createOrgInvite', () => {
  beforeEach(() => {
    sendMock.mockClear();
  });

  it('creates the invite, mints a token URL, and sends the email exactly once', async () => {
    const db = makeDb();
    const result = await createOrgInvite(db, baseInput);

    expect(result.created).toBe(true);
    expect(result.emailSent).toBe(true);
    expect(result.invite.email).toBe('newperson@example.org');
    expect(result.inviteUrl).toContain(`/invite/${result.invite.token}`);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(db.store.get('org_invites')).toHaveLength(1);
    expect(db.store.get('org_invites')![0].email_sent_at).toBeTruthy();
  });

  it('returns the existing pending invite on re-submit and sends nothing', async () => {
    const db = makeDb();
    const first = await createOrgInvite(db, baseInput);
    const second = await createOrgInvite(db, baseInput);

    expect(second.created).toBe(false);
    expect(second.invite.id).toBe(first.invite.id);
    expect(second.invite.token).toBe(first.invite.token);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(db.store.get('org_invites')).toHaveLength(1);
  });

  it('renews an expired pending invite in place and emails it once', async () => {
    const db = makeDb();
    const first = await createOrgInvite(db, baseInput);
    const firstToken = first.invite.token;
    db.store.get('org_invites')![0].expires_at = new Date(Date.now() - 1000).toISOString();
    db.store.get('org_invites')![0].email_sent_at = null;

    const renewed = await createOrgInvite(db, baseInput);

    expect(renewed.created).toBe(true);
    expect(renewed.invite.id).toBe(first.invite.id);
    expect(renewed.invite.token).not.toBe(firstToken);
    expect(db.store.get('org_invites')).toHaveLength(1);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });
});

describe('acceptOrgInvite', () => {
  beforeEach(() => {
    sendMock.mockClear();
  });

  it('claims the invite and joins the user with the invite role', async () => {
    const db = makeDb();
    const { invite } = await createOrgInvite(db, baseInput);

    const result = await acceptOrgInvite(db, invite.token, { id: 'user-9', email: 'newperson@example.org' });

    expect(result.alreadyMember).toBe(false);
    expect(result.role).toBe('instructor');
    const members = db.store.get('organization_users')!;
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ organization_id: 'org-1', user_id: 'user-9', role: 'instructor', status: 'active' });
    expect(db.store.get('org_invites')![0].accepted_at).toBeTruthy();
  });

  it('refuses a second acceptance of the same invite', async () => {
    const db = makeDb();
    const { invite } = await createOrgInvite(db, baseInput);
    await acceptOrgInvite(db, invite.token, { id: 'user-9', email: 'newperson@example.org' });

    await expect(
      acceptOrgInvite(db, invite.token, { id: 'user-10', email: 'other@example.org' }),
    ).rejects.toMatchObject({ status: 409 });
    expect(db.store.get('organization_users')).toHaveLength(1);
  });

  it('never downgrades an existing active membership', async () => {
    const db = makeDb();
    db.store.get('organization_users')!.push({
      id: 'm-1',
      organization_id: 'org-1',
      user_id: 'user-9',
      role: 'org_owner',
      status: 'active',
    });
    const { invite } = await createOrgInvite(db, baseInput);

    const result = await acceptOrgInvite(db, invite.token, { id: 'user-9', email: 'newperson@example.org' });

    expect(result.alreadyMember).toBe(true);
    expect(result.role).toBe('org_owner');
    expect(db.store.get('organization_users')![0].role).toBe('org_owner');
  });

  it('rejects an unknown token', async () => {
    const db = makeDb();
    await expect(acceptOrgInvite(db, 'nope', { id: 'user-9' })).rejects.toBeInstanceOf(OrgInviteError);
  });
});
