/**
 * tests/unit/own-engine-opt-in.test.ts
 *
 * OwnEngine has been REMOVED (2026-11-25): the opt-in module
 * (lib/devstudio/own-engine-opt-in.ts) is deleted and the owned internal
 * engine is the only repair engine. Engine selection no longer exists:
 * parisRepairEngine resolves every candidate to 'internal', and the
 * legacy PARIS_REPAIR_ENGINE environment variable is inert — setting it
 * to 'openhands' cannot re-enable OwnEngine.
 */
import { describe, expect, it } from 'vitest';
import { parisRepairEngine } from '@/lib/devstudio/paris-own-engine-repair.mjs';

describe('parisRepairEngine after the OwnEngine removal', () => {
  it('selects the internal engine for new repairs', () => {
    expect(parisRepairEngine(null)).toBe('internal');
    expect(parisRepairEngine(undefined)).toBe('internal');
    expect(parisRepairEngine({ kind: 'planner-checkpoint', checkpoint: { writes: 2 } })).toBe('internal');
  });

  it('restages even a historical OwnEngine checkpoint on the internal engine', () => {
    expect(parisRepairEngine({ kind: 'openhands-checkpoint' })).toBe('internal');
  });

  it('ignores the legacy PARIS_REPAIR_ENGINE value entirely', () => {
    expect(
      parisRepairEngine({ kind: 'openhands-checkpoint' }, { PARIS_REPAIR_ENGINE: 'openhands' }),
    ).toBe('internal');
    expect(parisRepairEngine(null, { PARIS_REPAIR_ENGINE: 'openhands' })).toBe('internal');
    expect(parisRepairEngine(null, { PARIS_REPAIR_ENGINE: ' OwnEngine ' })).toBe('internal');
    expect(
      parisRepairEngine({ kind: 'planner-checkpoint' }, { PARIS_REPAIR_ENGINE: 'openhands' }),
    ).toBe('internal');
  });
});
