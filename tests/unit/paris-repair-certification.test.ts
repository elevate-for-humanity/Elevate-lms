import { describe, expect, it } from 'vitest';
import { hasCertifiedRepair } from '@/lib/ai/runtime/repair-certification.mjs';
describe('PARIS shared certification receipt', () => {
  const cases = [
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    true
  ],
  [
    {
      "status": "blocked",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": null,
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "release-sha",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": null
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "failed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "pending",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": false,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "invalid"
      }
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z"
      },
      "source_job_id": "source"
    },
    false
  ],
  [
    {
      "status": "verified",
      "release_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verification": {
        "tests": "passed",
        "deployments": "passed",
        "exactRuntimeSha": true,
        "runtimeVerifiedAt": "2026-12-01T22:00:00Z",
        "courseExecution": {
          "state": "passed"
        }
      },
      "source_job_id": "source"
    },
    true
  ]
] as const;
  cases.forEach(([row, expected], index) => {
    it('case ' + index, () => expect(Boolean(hasCertifiedRepair(row))).toBe(expected));
  });
});
