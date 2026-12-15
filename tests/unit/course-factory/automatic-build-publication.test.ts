import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ media: vi.fn(), contract: vi.fn(), publish: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/course-factory/media-manager', () => ({ getCourseMediaState: calls.media }));
vi.mock('@/lib/course-factory/canonical-course-gate', () => ({ evaluatePersistedCredentialCourse: calls.contract }));
vi.mock('@/lib/course-builder/persisted-publish-service', () => ({ publishPersistedCourseWithClient: calls.publish }));
import { normalizeGeneratedCourseForGovernance } from '@/lib/course-factory/post-generation-governance';
import { finalizeUnifiedCourseBuildWithClient } from '@/lib/course-builder/build-lifecycle';

function database() {
  const chain: any = {};
  for (const name of ['select', 'eq', 'order', 'update', 'neq', 'upsert']) {
    chain[name] = vi.fn(() => chain);
  }
  chain.then = (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve);
  return { from: vi.fn(() => chain) } as any;
}

describe('automatic publication at render completion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    calls.media.mockResolvedValue({ completePackage: true });
    calls.contract.mockResolvedValue({ pass: true, findings: [] });
    calls.publish.mockResolvedValue({ ok: true, state: 'published' });
  });

  it('repairs progression on the supplied database even when module numbers have gaps', async () => {
    const modules = [1, 3].map(order_index => ({ id: 'm' + order_index, order_index, course_lessons: [] }));
    const chain: any = {};
    for (const method of ['select', 'eq', 'delete', 'update']) chain[method] = () => chain;
    chain.order = () => ({ data: modules, error: null });
    chain.upsert = vi.fn().mockResolvedValue({ error: null });
    const db = { from: vi.fn(() => chain) } as any;
    const result = await normalizeGeneratedCourseForGovernance('course', db);
    expect(result.progressionRulesSynced).toBe(2);
    expect(chain.upsert.mock.calls.map(([rule]: any[]) => rule.required_previous_module_id)).toEqual([null, 'm1']);
  });

  it('publishes immediately after complete media and contract verification', async () => {
    const db = database();
    const result = await finalizeUnifiedCourseBuildWithClient({ db, courseId: 'course' });
    expect(result.state).toBe('published');
    expect(calls.publish).toHaveBeenCalledWith(expect.objectContaining({ db, courseId: 'course', actorId: null }));
    expect(calls.media).toHaveBeenCalledWith('course', { verifyUrls: true });
  });

  it('does not publish unfinished media', async () => {
    calls.media.mockResolvedValue({ completePackage: false });
    const result = await finalizeUnifiedCourseBuildWithClient({ db: database(), courseId: 'course' });
    expect(result.state).toBe('media_pending');
    expect(calls.publish).not.toHaveBeenCalled();
  });

  it('does not publish a course that fails the completed build contract', async () => {
    calls.contract.mockResolvedValue({ pass: false, findings: [{ gate: 'assessment' }] });
    const result = await finalizeUnifiedCourseBuildWithClient({ db: database(), courseId: 'course' });
    expect(result.ok).toBe(false);
    expect(calls.publish).not.toHaveBeenCalled();
  });
});
