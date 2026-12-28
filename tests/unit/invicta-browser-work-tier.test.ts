import { describe, expect, it } from 'vitest';

import {
  decideInvictaBrowserTier,
  permissionAction,
  resolveInvictaPermissionMode,
} from '@/lib/invicta/permissions';
import {
  findSignInControls,
  paymentConfirmationFromTurn,
} from '@/lib/invicta/customer-browser-executor';
import type { BrowserSnapshot } from '@/lib/devstudio/browser-planner';

/**
 * The transacting browser tier's gates (Dec 27, 2026). The matrix
 * that matters: deny / ask / allow across the browse door, the
 * transact door, and the vault door — and the purchase step, which
 * no permission in the catalog can pre-authorize: its gate is the
 * executor's payment parse, tested here at its strictest.
 */
describe('invicta browser tier permissions', () => {
  it('catalog defaults: browse allows, transact asks, vault asks', () => {
    expect(resolveInvictaPermissionMode({}, 'jobs.browser')).toBe('allow');
    expect(resolveInvictaPermissionMode({}, 'jobs.browser.transact')).toBe('ask');
    expect(resolveInvictaPermissionMode({}, 'vault.use')).toBe('ask');
    expect(permissionAction('jobs.browser.transact').defaultMode).toBe('ask');
  });

  const gate = (over: Partial<Parameters<typeof decideInvictaBrowserTier>[0]>) =>
    decideInvictaBrowserTier({
      tier: 'browse',
      browserMode: 'allow',
      transactMode: 'ask',
      vaultMode: 'ask',
      hasVaultItem: false,
      interactive: true,
      confirmed: false,
      ...over,
    });

  it('browse tier answers only to jobs.browser', () => {
    // Transact and vault modes are irrelevant on the look-only tier.
    expect(gate({ transactMode: 'deny', vaultMode: 'deny', hasVaultItem: true }).allowed).toBe(true);
    expect(gate({ browserMode: 'deny' })).toMatchObject({ allowed: false, blockedBy: 'jobs.browser' });
    expect(gate({ browserMode: 'ask' })).toMatchObject({ allowed: false, confirmationRequired: true });
    expect(gate({ browserMode: 'ask', confirmed: true }).allowed).toBe(true);
    expect(gate({ browserMode: 'allow' }).allowed).toBe(true);
  });

  it('work tier: the transact door defaults to Ask', () => {
    const unconfirmed = gate({ tier: 'work' });
    expect(unconfirmed.allowed).toBe(false);
    expect(unconfirmed.confirmationRequired).toBe(true);
    // The prompt names what the job will do before it runs.
    expect(unconfirmed.prompt).toContain('fill in forms and submit them');
    expect(unconfirmed.prompt).toContain('purchase or payment step always stops');
    expect(gate({ tier: 'work', confirmed: true }).allowed).toBe(true);
    expect(gate({ tier: 'work', transactMode: 'allow' }).allowed).toBe(true);
    expect(gate({ tier: 'work', transactMode: 'deny', confirmed: true })).toMatchObject({
      allowed: false,
      blockedBy: 'jobs.browser.transact',
    });
    // jobs.browser still governs the work tier underneath.
    expect(gate({ tier: 'work', browserMode: 'deny', transactMode: 'allow' })).toMatchObject({
      allowed: false,
      blockedBy: 'jobs.browser',
    });
  });

  it('work tier: a named vault login answers to vault.use', () => {
    expect(
      gate({ tier: 'work', transactMode: 'allow', hasVaultItem: true, vaultMode: 'deny' }),
    ).toMatchObject({ allowed: false, blockedBy: 'vault.use' });
    const unconfirmed = gate({ tier: 'work', transactMode: 'allow', hasVaultItem: true });
    expect(unconfirmed.allowed).toBe(false);
    expect(unconfirmed.confirmationRequired).toBe(true);
    expect(unconfirmed.prompt).toContain('vault login you picked');
    expect(
      gate({ tier: 'work', transactMode: 'allow', hasVaultItem: true, confirmed: true }).allowed,
    ).toBe(true);
    expect(
      gate({ tier: 'work', transactMode: 'allow', hasVaultItem: true, vaultMode: 'allow' }).allowed,
    ).toBe(true);
    // No vault item named: the vault door is not consulted.
    expect(gate({ tier: 'work', transactMode: 'allow', vaultMode: 'deny' }).allowed).toBe(true);
  });

  it('work tier: Ask cannot be honored in a non-interactive context', () => {
    const decision = gate({ tier: 'work', interactive: false, confirmed: true });
    expect(decision.allowed).toBe(false);
    expect(decision.confirmationRequired).toBe(false);
  });
});

describe('the purchase step gate', () => {
  it('parses only a strict payment stop', () => {
    expect(
      paymentConfirmationFromTurn({
        status: 'blocked',
        summary: 'A payment is required',
        reason: 'PAYMENT_CONFIRMATION_REQUIRED: Pay $42.00 to Acme Supplies for order 1187',
      }),
    ).toBe('Pay $42.00 to Acme Supplies for order 1187');
    // A blocked turn for any other reason is not a payment stop.
    expect(
      paymentConfirmationFromTurn({ status: 'blocked', summary: 'Sign-in required', reason: 'authentication' }),
    ).toBe(null);
    // The prefix in a summary of a non-blocked turn means nothing.
    expect(
      paymentConfirmationFromTurn({
        status: 'complete',
        summary: 'PAYMENT_CONFIRMATION_REQUIRED: done',
        reason: undefined,
      }),
    ).toBe(null);
    // The prefix with no description of the step is not a stop the
    // customer could meaningfully confirm.
    expect(
      paymentConfirmationFromTurn({ status: 'blocked', summary: '', reason: 'PAYMENT_CONFIRMATION_REQUIRED:' }),
    ).toBe(null);
  });
});

describe('vault sign-in form finding', () => {
  const snapshot = (controls: BrowserSnapshot['controls']): BrowserSnapshot => ({
    title: 'Sign in',
    url: 'https://example.com/login',
    visibleText: '',
    headings: [],
    controls,
  });

  it('finds username, password, and submit on a typical login form', () => {
    const found = findSignInControls(
      snapshot([
        { ref: 'a', role: 'textbox', name: 'Email', type: 'email' },
        { ref: 'b', role: 'textbox', name: 'Password', type: 'password' },
        { ref: 'c', role: 'button', name: 'Sign in', type: 'submit' },
      ]),
    );
    expect(found).toEqual({ usernameRef: 'a', passwordRef: 'b', submitRef: 'c' });
  });

  it('a password field alone is enough — the executor falls back to Enter', () => {
    const found = findSignInControls(
      snapshot([{ ref: 'b', role: 'textbox', name: 'Password', type: 'password' }]),
    );
    expect(found).toEqual({ passwordRef: 'b' });
  });

  it('no usable password field, no sign-in attempt', () => {
    expect(
      findSignInControls(snapshot([{ ref: 'a', role: 'textbox', name: 'Email', type: 'email' }])),
    ).toBe(null);
    expect(
      findSignInControls(
        snapshot([{ ref: 'b', role: 'textbox', name: 'Password', type: 'password', disabled: true }]),
      ),
    ).toBe(null);
  });

  it('finds a username named after the password field by its label', () => {
    const found = findSignInControls(
      snapshot([
        { ref: 'b', role: 'textbox', name: 'Password', type: 'password' },
        { ref: 'a', role: 'textbox', name: 'Email address', type: 'text' },
        { ref: 'c', role: 'button', name: 'Log in' },
      ]),
    );
    expect(found?.usernameRef).toBe('a');
    expect(found?.submitRef).toBe('c');
  });
});
