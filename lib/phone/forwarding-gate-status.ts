import { ADMIN_FORWARDING_NUMBER, adminForwardingAllowed } from './forwarding-policy';

/**
 * Read-only surfacing of the administrator cell-forwarding gate state.
 *
 * The gate itself is fail-closed at three layers and this module changes
 * none of them — it only reads the already-loaded phone system and
 * administrator extension rows and names which condition is failing, so
 * a blocked gate no longer looks identical to a working one on the admin
 * phone page:
 *
 * - Layer 1, UI/API policy (`adminForwardingAllowed`): platform
 *   (non-tenant) system only, the extension must be the system's
 *   configured `admin_extension`, and the caller must be an
 *   admin/super_admin.
 * - Layer 2, DB trigger (`enforce_admin_cell_forwarding`): raises unless
 *   `admin_external_fallback` is on and `external_fallback_number` is
 *   exactly the approved administrator number on the admin extension of
 *   the platform system.
 * - Layer 3, PBX configure script (`configure-owned-voicemail.py`):
 *   hard-fails the whole run when the system is not active (among other
 *   checks) and silently drops the cellular leg when the forwarding flag
 *   is off or `ring_mode` is `do_not_disturb`.
 *
 * States: 'on' (every condition holds), 'off' (forwarding is switched
 * off on purpose — the flag is off and nothing else is failing),
 * 'blocked' (one or more gate conditions fail), 'unknown' (no phone
 * system is configured yet, so there is nothing to evaluate).
 */

export type ForwardingGateState = 'on' | 'off' | 'blocked' | 'unknown';

export type ForwardingGateInput = {
  system: {
    tenant_id?: string | null;
    admin_extension?: string | null;
    status?: string | null;
  } | null;
  adminExtension: {
    extension?: string | null;
    enabled?: boolean | null;
    admin_external_fallback?: boolean | null;
    external_fallback_number?: string | null;
    ring_mode?: string | null;
  } | null;
  roles: readonly string[];
};

export type ForwardingGateStatus = {
  state: ForwardingGateState;
  /** Plain, non-technical headline for the admin phone page. */
  summary: string;
  /** One plain-language entry per failing condition, empty when on. */
  reasons: string[];
  /** Exact stored values, for diagnosis. */
  values: {
    adminExtension: string | null;
    forwardingEnabled: boolean | null;
    forwardingNumber: string | null;
    ringMode: string | null;
  };
};

export function evaluateForwardingGateStatus(input: ForwardingGateInput): ForwardingGateStatus {
  const { system, adminExtension, roles } = input;
  const values: ForwardingGateStatus['values'] = {
    adminExtension: system?.admin_extension ?? null,
    forwardingEnabled: adminExtension?.admin_external_fallback ?? null,
    forwardingNumber: adminExtension?.external_fallback_number ?? null,
    ringMode: adminExtension?.ring_mode ?? null,
  };

  if (!system) {
    return {
      state: 'unknown',
      summary: 'Cell forwarding status is unknown — no phone system is configured yet.',
      reasons: ['No phone system is configured yet.'],
      values,
    };
  }

  const reasons: string[] = [];
  const adminExtensionValue = system.admin_extension ?? null;

  if (system.tenant_id !== null && system.tenant_id !== undefined) {
    reasons.push(
      'This phone system belongs to a tenant workspace. Cell forwarding is only allowed on the platform phone system.',
    );
  }

  if (!adminExtensionValue) {
    reasons.push('No administrator extension is configured on the phone system.');
  }

  if (adminExtensionValue && !adminExtension) {
    reasons.push(
      `Administrator extension ${adminExtensionValue} is not set up, so there is no extension to forward from.`,
    );
  }

  if (adminExtension && adminExtension.enabled !== true) {
    reasons.push(
      `Administrator extension ${adminExtension.extension ?? adminExtensionValue} is paused, so calls never reach it to be forwarded.`,
    );
  }

  // Layer 1 policy, evaluated with the exact helper the API enforces.
  // The tenant and admin-extension checks above already cover two of its
  // conditions; what remains is the extension match and the caller role.
  if (
    adminExtensionValue &&
    adminExtension &&
    !adminForwardingAllowed(system, adminExtension, roles)
  ) {
    if (adminExtension.extension !== adminExtensionValue) {
      reasons.push(
        `The administrator extension row is extension ${adminExtension.extension ?? '(unset)'}, not the configured administrator extension ${adminExtensionValue}. Forwarding is only allowed from the configured administrator extension.`,
      );
    }
    if (!roles.some((role) => role === 'admin' || role === 'super_admin')) {
      reasons.push(
        'Your account does not have an administrator role. Cell forwarding is only available to administrators.',
      );
    }
  }

  if (adminExtension) {
    if (adminExtension.admin_external_fallback !== true) {
      reasons.push(
        'Cell forwarding is switched off for the administrator extension. Turn the forwarding switch on to send unanswered calls to the cell.',
      );
    }

    if (adminExtension.external_fallback_number !== ADMIN_FORWARDING_NUMBER) {
      reasons.push(
        `Forwarding is switched on but the destination number is not the approved administrator number (${ADMIN_FORWARDING_NUMBER}). The saved number is ${adminExtension.external_fallback_number ?? 'not set'}.`,
      );
    }

    if (adminExtension.ring_mode === 'do_not_disturb') {
      reasons.push(
        'Do Not Disturb is on for the administrator extension, so calls go straight to voicemail instead of forwarding to the cell.',
      );
    }
  }

  if (typeof system.status === 'string' && system.status.length > 0 && system.status !== 'active') {
    reasons.push(
      `The phone system status is “${system.status}”, not active, so the phone configuration run cannot apply the forwarding route.`,
    );
  }

  if (reasons.length === 0) {
    return {
      state: 'on',
      summary: 'Forwarding to your cell is on.',
      reasons,
      values,
    };
  }

  // The only failing condition is the forwarding switch itself: that is
  // an intentional off, not a gate blocking a forwarding that should work.
  const onlyFlagOff =
    reasons.length === 1 &&
    adminExtension?.admin_external_fallback !== true &&
    adminExtension?.external_fallback_number === ADMIN_FORWARDING_NUMBER;

  return {
    state: onlyFlagOff ? 'off' : 'blocked',
    summary: onlyFlagOff
      ? 'Forwarding to your cell is off.'
      : 'Forwarding to your cell is blocked.',
    reasons,
    values,
  };
}
