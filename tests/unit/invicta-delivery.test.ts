import { describe, expect, it } from 'vitest';
import {
  invictaDeliveryBranchUrl,
  invictaDeliveryCommitUrl,
  parseInvictaDelivery,
} from '@/lib/invicta/delivery';

// The staged record of the first customer-path general job proven
// end-to-end (Dec 27, 2026): the shape the executor actually writes.
const PROVEN_RESULT = {
  runId: '3569864e-13df-4e6e-ad4c-abd17ba0d0e3',
  repo: 'elevateforhumanity/invicta-workspace',
  projectRef: 'hyqskuumboffkyqlzxsx',
  branch: 'invicta/job-3569864e-13df-4e6e-ad4c-abd17ba0d0e3',
  commit: '4437b944d2075d819b0da7b60d0054efd16075fb',
  baseSha: 'ac461a4dbaf6924557349a5df64065ea95fbc4db',
  files: [
    { path: 'src/home.html', blobSha: '52a4cef167a163f95a833a750665e18e8a010a9e' },
    { path: 'src/about.html', blobSha: '5ff06ff010b796106e493a7ec6cddc3288e2f0a5' },
    { path: 'src/contact.html', blobSha: '55fe6a7c284001a3a3863d8130b5fd6a10b9abcf' },
    { path: 'src/styles.css', blobSha: 'dc5c23fbace61776fcf657c6746b916692589663' },
  ],
  provider: 'elevate',
  model: 'elevate-admin-runtime',
  creditReceiptId: '95470b42-4176-4f72-9151-a438b182179c',
  status: 'general_staged',
  testsVerified: false,
  deploymentVerified: false,
  readyToMerge: false,
};

describe('parseInvictaDelivery', () => {
  it('parses a real staged delivery, carrying the unverified flags verbatim', () => {
    const delivery = parseInvictaDelivery(PROVEN_RESULT);
    expect(delivery).not.toBeNull();
    expect(delivery?.repo).toBe('elevateforhumanity/invicta-workspace');
    expect(delivery?.branch).toBe('invicta/job-3569864e-13df-4e6e-ad4c-abd17ba0d0e3');
    expect(delivery?.commit).toBe('4437b944d2075d819b0da7b60d0054efd16075fb');
    expect(delivery?.files).toHaveLength(4);
    expect(delivery?.testsVerified).toBe(false);
    expect(delivery?.deploymentVerified).toBe(false);
    expect(delivery?.readyToMerge).toBe(false);
  });

  it('builds the customer-repo branch and commit URLs', () => {
    const delivery = parseInvictaDelivery(PROVEN_RESULT);
    expect(delivery && invictaDeliveryBranchUrl(delivery)).toBe(
      'https://github.com/elevateforhumanity/invicta-workspace/tree/invicta/job-3569864e-13df-4e6e-ad4c-abd17ba0d0e3',
    );
    expect(delivery && invictaDeliveryCommitUrl(delivery)).toBe(
      'https://github.com/elevateforhumanity/invicta-workspace/commit/4437b944d2075d819b0da7b60d0054efd16075fb',
    );
  });

  it.each([
    ['null', null],
    ['a workspace-verification proof', { source: 'customer_provider_readback', commit: 'a'.repeat(40) }],
    ['a non-staged status', { ...PROVEN_RESULT, status: 'general_failed' }],
    ['a short commit sha', { ...PROVEN_RESULT, commit: '4437b944' }],
    ['a repo without an owner', { ...PROVEN_RESULT, repo: 'invicta-workspace' }],
    ['an empty file list', { ...PROVEN_RESULT, files: [] }],
    ['a file without a blob sha', { ...PROVEN_RESULT, files: [{ path: 'src/x.html' }] }],
    ['a branch with whitespace', { ...PROVEN_RESULT, branch: 'invicta/job x' }],
  ])('rejects %s', (_label, value) => {
    expect(parseInvictaDelivery(value)).toBeNull();
  });
});
