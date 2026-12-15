// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getProgramHolderOnboardingStatus } from '@/lib/program-holder/onboarding-status';

const boundary = vi.hoisted(() => ({
  db: null as unknown,
  userId: '11111111-1111-4111-8111-111111111111',
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(async () => boundary.db) }));
vi.mock('@/lib/auth/resolve-session', () => ({
  getVerifiedUser: vi.fn(async () => ({ user: { id: boundary.userId } })),
}));

const holderId = '22222222-2222-4222-8222-222222222222';
const otherUserId = '33333333-3333-4333-8333-333333333333';
const otherHolderId = '44444444-4444-4444-8444-444444444444';
const signedAt = '2026-12-01T12:00:00Z';
type Row = Record<string, unknown>;
type Filter = { column: string; values: unknown[] };
type Read = { table: string; columns?: string[]; filters: Filter[] };
type QueryResult = { data: Row | Row[] | null; error: { message: string } | null };
type Query = {
  select(columns: string): Query;
  eq(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  order(): Query;
  limit(value: number): Query;
  maybeSingle(): Promise<QueryResult>;
  then(resolve: (value: QueryResult) => unknown, reject: (reason: unknown) => unknown): Promise<unknown>;
};

const approvedDocument = (document_type: string): Row => ({
  user_id: boundary.userId, document_type, status: 'approved', approved: true,
});
// Explicit approved records: deriving these from the requirements resolver
// would silently satisfy any new duplicate-syllabus requirement under test.
const coreDocuments = () => [
  approvedDocument('government_id'), approvedDocument('business_registration'),
  approvedDocument('insurance'), approvedDocument('w9'), approvedDocument('training_plan'),
];
const hvacDocuments = () => [
  approvedDocument('government_id'), approvedDocument('business_registration'),
  approvedDocument('insurance'), approvedDocument('epa_608'), approvedDocument('w9'),
  approvedDocument('hvac_training_plan'), approvedDocument('profile_photo'),
];

function fixture({
  documents = coreDocuments(), features = {}, assignments = [], errors = {},
}: {
  documents?: Row[]; features?: Record<string, unknown>; assignments?: Row[];
  errors?: Record<string, { message: string }>;
} = {}) {
  const tables: Record<string, Row[]> = {
    profiles: [{ id: boundary.userId, role: 'program_holder', program_holder_id: holderId }],
    program_holders: [{
      id: holderId, user_id: boundary.userId, status: 'approved', approved_at: signedAt,
      mou_type: 'barber', mou_status: 'signed', mou_holder_signed_at: signedAt, features,
    }],
    program_holder_acknowledgements: [
      { id: 'handbook', user_id: boundary.userId, document_type: 'handbook_signature_v1', acknowledged_at: signedAt },
      { id: 'rights', user_id: boundary.userId, document_type: 'rights', acknowledged_at: signedAt },
    ],
    program_holder_documents: documents,
    program_holder_programs: assignments,
  };
  const reads: Read[] = [];
  boundary.db = {
    from(table: string) {
      if (!Object.hasOwn(tables, table)) throw new Error('Unexpected table: ' + table);
      const read: Read = { table, filters: [] };
      reads.push(read);
      let maximum = Infinity;
      const result = (single = false): QueryResult => {
        const rows = tables[table].filter(row =>
          read.filters.every(filter => filter.values.includes(row[filter.column])),
        ).slice(0, maximum);
        // Retain partial data on an error to prove the resolver rejects the
        // error instead of accepting an apparently complete document list.
        return { data: single ? rows[0] ?? null : rows, error: errors[table] ?? null };
      };
      const query: Query = {
        select(columns: string) { read.columns = columns.split(',').map(column => column.trim()).sort(); return query; },
        eq(column: string, value: unknown) { read.filters.push({ column, values: [value] }); return query; },
        in(column: string, values: unknown[]) { read.filters.push({ column, values }); return query; },
        order() { return query; },
        limit(value: number) { maximum = value; return query; },
        maybeSingle: async () => result(true),
        then(resolve: (value: QueryResult) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(result()).then(resolve, reject);
        },
      };
      return query;
    },
  };
  return { reads, tables };
}

beforeEach(() => {
  vi.clearAllMocks();
  fixture();
});

describe('Program holder syllabus ownership and canonical onboarding documents', () => {
  it('completes onboarding with the approved canonical plan without an extra syllabus upload', async () => {
    const { reads, tables } = fixture();
    const before = structuredClone(tables);
    const status = await getProgramHolderOnboardingStatus();

    expect(status).toMatchObject({
      isAuthenticated: true, userId: boundary.userId, isProgramHolder: true, isApproved: true,
      mouSigned: true, handbookAcknowledged: true, rightsAcknowledged: true,
      requiredDocsComplete: true, requiredDocsList: [], onboardingComplete: true,
      nextStepRoute: null, completedSteps: 5, progressPercentage: 100,
    });
    expect(tables.program_holder_documents.map(row => row.document_type)).not.toContain('syllabus');
    expect(reads.find(read => read.table === 'program_holder_documents')).toEqual({
      table: 'program_holder_documents', columns: ['approved', 'document_type', 'status'],
      filters: expect.arrayContaining([{ column: 'user_id', values: [boundary.userId] }]),
    });
    expect(reads.find(read => read.table === 'program_holder_programs')).toEqual({
      table: 'program_holder_programs', columns: ['programs(slug)'],
      filters: expect.arrayContaining([{ column: 'program_holder_id', values: [holderId] }, { column: 'status', values: ['active'] }]),
    });
    expect(tables).toEqual(before);
  });

  it.each([
    ['government_id', 'Government-issued photo ID'],
    ['business_registration', 'Business registration for the contracting entity'],
    ['insurance', 'Current general liability insurance certificate'],
    ['w9', 'Completed IRS Form W-9'],
    ['training_plan', 'Approved program syllabus and training plan'],
  ])('still blocks onboarding when the required %s record is missing', async (type, label) => {
    fixture({ documents: coreDocuments().filter(row => row.document_type !== type) });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      requiredDocsComplete: false, requiredDocsList: [label], onboardingComplete: false,
      nextStepRoute: '/program-holder/documents?required=true', completedSteps: 4,
    });
  });

  it.each(['pending', 'rejected'])('does not accept a %s plan despite its stale legacy approval flag', async status => {
    fixture({ documents: coreDocuments().map(row => row.document_type === 'training_plan' ? { ...row, status } : row) });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['Approved program syllabus and training plan'],
    });
  });

  it('does not replace an owned canonical registration with a legacy license or another user’s approval', async () => {
    fixture({ documents: [
      ...coreDocuments().filter(row => row.document_type !== 'business_registration'),
      approvedDocument('business_license'),
      { ...approvedDocument('business_registration'), user_id: otherUserId },
    ] });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['Business registration for the contracting entity'],
    });
  });

  it('honors only this holder’s explicit insurance exemption', async () => {
    fixture({ features: { insurance_required: false }, documents: coreDocuments().filter(row => row.document_type !== 'insurance') });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({ onboardingComplete: true, requiredDocsList: [] });
  });

  it.each([true, 'false'])('keeps insurance required when its feature value is %s', async insurance_required => {
    fixture({ features: { insurance_required }, documents: coreDocuments().filter(row => row.document_type !== 'insurance') });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['Current general liability insurance certificate'],
    });
  });

  it('does not let an insurance exemption waive other required documents', async () => {
    fixture({ features: { insurance_required: false }, documents: coreDocuments().filter(row => !['insurance', 'w9'].includes(String(row.document_type))) });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['Completed IRS Form W-9'],
    });
  });

  it('accepts the approved HVAC plan and credentials without a generic or duplicate syllabus', async () => {
    fixture({ documents: hvacDocuments(), assignments: [
      { program_holder_id: holderId, status: 'active', programs: { slug: 'hvac-technician' } },
    ] });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({ onboardingComplete: true, requiredDocsList: [] });
  });

  it('still requires HVAC credentials for an active owned HVAC assignment', async () => {
    fixture({ documents: hvacDocuments().filter(row => row.document_type !== 'epa_608'), assignments: [
      { program_holder_id: holderId, status: 'active', programs: { slug: 'hvac-technician' } },
    ] });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['EPA Section 608 technician certification'],
    });
  });

  it('does not use another holder’s HVAC assignment or an inactive assignment', async () => {
    fixture({ assignments: [
      { program_holder_id: otherHolderId, status: 'active', programs: { slug: 'hvac-technician' } },
      { program_holder_id: holderId, status: 'inactive', programs: { slug: 'hvac-technician' } },
    ] });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({ onboardingComplete: true, requiredDocsList: [] });
  });

  it('preserves explicitly required student media instead of treating plan approval as complete onboarding', async () => {
    fixture({ features: { student_media_required: true } });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({
      onboardingComplete: false, requiredDocsList: ['Student training photo', 'Student training video'],
    });
    fixture({ features: { student_media_required: true }, documents: [
      ...coreDocuments(), approvedDocument('student_photo'), approvedDocument('student_video'),
    ] });
    expect(await getProgramHolderOnboardingStatus()).toMatchObject({ onboardingComplete: true, requiredDocsList: [] });
  });

  it.each(['program_holder_documents', 'program_holder_programs'])('rejects an unverified %s query even with apparently complete data', async table => {
    fixture({ errors: { [table]: { message: 'Synthetic read failure' } } });
    await expect(getProgramHolderOnboardingStatus()).rejects.toThrow('Program Holder onboarding documents could not be verified.');
  });
});
