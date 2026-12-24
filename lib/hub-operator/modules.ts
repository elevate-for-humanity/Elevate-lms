/**
 * Prestige Hub operator dashboard — module registry and grant math.
 *
 * The operator dashboard (Paul McIntosh's backend home for the Prestige
 * Elevation Hub) is assembled from independently granted modules. Elizabeth
 * assigns the grants from her admin; this registry is the single source of
 * truth for which modules exist, what each one covers, and what is withheld
 * by design no matter what is granted.
 *
 * Grant set history: proposed by the parent, approved by Elizabeth on
 * Dec 24, 2026, then WIDENED by her the same morning — Paul gets broad
 * operations visibility; what stays withheld is financial amounts (other
 * than his own earnings) and Elizabeth's personal/protected information.
 * The registry below encodes the set as amended by her, not the proposal.
 */

export interface OperatorModule {
  key: string;
  label: string;
  href: string;
  description: string;
  /** True when the module's surface is built in this dashboard; false when
   *  the module is an entry point to an existing platform surface. */
  builtIn: boolean;
}

export const OPERATOR_MODULES: OperatorModule[] = [
  {
    key: 'hub_operations',
    label: 'Hub operations',
    href: '/hub-operator/rooms',
    description:
      'Rooms, services, providers, availability windows and hub bookings — including booking paid-status — for the Prestige Elevation Hub.',
    builtIn: true,
  },
  {
    key: 'hub_totals',
    label: 'Hub totals',
    href: '/hub-operator',
    description:
      'Hub-only operational totals: configured rooms/services/providers, bookings by status, upcoming sessions. Counts only — never money.',
    builtIn: true,
  },
  {
    key: 'hub_promotion',
    label: 'Hub site & promotion',
    href: '/hub-operator/sites',
    description:
      'The hub’s own website and promotion surfaces: publish state, share metadata, and the booking entry points the site carries.',
    builtIn: true,
  },
  {
    key: 'website',
    label: 'My website',
    href: '/hub-operator/website',
    description:
      'His own website’s operation: editor, leads (with notifications) and analytics entry points. The editor itself lives in the Website Builder and stays available to him independently of this dashboard.',
    builtIn: true,
  },
  {
    key: 'applications',
    label: 'Applications',
    href: '/hub-operator/applications',
    description:
      'Every application coming in, platform-wide intake — full application information for follow-up, so no applicant is left behind. Funding shown as status/pathway only, never amounts.',
    builtIn: true,
  },
  {
    key: 'vouchers',
    label: 'Vouchers',
    href: '/hub-operator/vouchers',
    description:
      'Voucher approvals as events, with each student’s start date and end date. Voucher dollar amounts are never shown.',
    builtIn: true,
  },
  {
    key: 'program_holders',
    label: 'Program holders',
    href: '/hub-operator/holders',
    description:
      'Platform-wide holder monitoring: agreement/checklist state, milestone and progress signals, enrollment and completion counts — so holders are doing what they are supposed to do. Holder pay terms are never shown.',
    builtIn: true,
  },
  {
    key: 'sites_oversight',
    label: 'Sites oversight',
    href: '/hub-operator/sites',
    description:
      'Operations oversight of the platform’s tenant sites: publish status, leads and activity. Operational state only — no site finances.',
    builtIn: true,
  },
  {
    key: 'students',
    label: 'My students',
    href: '/hub-operator/students',
    description:
      'Rosters, progress, hours/attendance and milestone state for the students in his scope (students he trains as holder and students assigned to him). No student dollar amounts or financial-aid applications.',
    builtIn: true,
  },
  {
    key: 'mail_calendar',
    label: 'Mail & calendar',
    href: '/hub-operator/mail',
    description:
      'His own interoffice mail and calendar entry points. Elizabeth’s personal mail and calendar are never part of this dashboard.',
    builtIn: true,
  },
  {
    key: 'earnings',
    label: 'My earnings',
    href: '/hub-operator/earnings',
    description:
      'His own pay ledger only: recruiting earnings on signed ESCO voucher contracts ($500 per student) and holder earnings for students he trains ($1,000 per student, half up front and half on completion). Paid markings are made from Elizabeth’s finance side; he reads them.',
    builtIn: true,
  },
];

export const OPERATOR_MODULE_KEYS: string[] = OPERATOR_MODULES.map((module) => module.key);

export function operatorModule(key: string): OperatorModule | null {
  return OPERATOR_MODULES.find((module) => module.key === key) ?? null;
}

/**
 * What is withheld from the operator dashboard BY DESIGN. These are not
 * modules and can never be granted: the grant mechanism has no key for
 * them, and the dashboard renders no surface for them.
 */
export const OPERATOR_WITHHELD: { label: string; description: string }[] = [
  {
    label: 'Voucher & student-aid dollar amounts',
    description: 'Funding status only (funded / self-pay current). His own earnings amounts are the sole exception.',
  },
  {
    label: 'Platform revenue & all finance',
    description: 'QuickBooks, payment accounts, payroll — including anyone else’s pay and his own pay administration.',
  },
  {
    label: 'Other businesses’ internals',
    description: 'Operational detail of businesses outside the hub and his own site, beyond the operations-oversight modules Elizabeth granted.',
  },
  {
    label: 'Elizabeth’s personal information',
    description: 'Her personal mail, personal calendar and personal records.',
  },
  {
    label: 'Credentials & secrets',
    description: 'Platform credentials, keys and secret stores.',
  },
  {
    label: 'Platform internals',
    description: 'Repair systems (PARIS internals), Dev Studio internals, deployment machinery.',
  },
  {
    label: 'Role administration',
    description: 'Only Elizabeth grants roles and module grants.',
  },
];

/** Roles that may enter the operator dashboard at all (platform allowlist). */
export const OPERATOR_DASHBOARD_ROLES = ['staff', 'admin', 'super_admin'] as const;

/** Roles that administer grants and may view the dashboard as the operator. */
export const OPERATOR_GRANT_ADMIN_ROLES = ['admin', 'super_admin'] as const;

/**
 * Modules the operator can SEE (granted), independent of the NDA gate.
 * Unknown keys are dropped: a grant row for a retired module never renders.
 */
export function visibleModules(grantedKeys: Iterable<string>): OperatorModule[] {
  const granted = new Set(grantedKeys);
  return OPERATOR_MODULES.filter((module) => granted.has(module.key));
}

/**
 * Modules the operator can USE. Until the operator NDA is signed, no
 * granted module activates — the dashboard shows the required form instead.
 * (His own site's basic editor lives in the Website Builder, outside this
 * dashboard, and is not gated by the NDA.)
 */
export function activeModules(grantedKeys: Iterable<string>, ndaSigned: boolean): OperatorModule[] {
  if (!ndaSigned) return [];
  return visibleModules(grantedKeys);
}

export function isModuleActive(
  grantedKeys: Iterable<string>,
  ndaSigned: boolean,
  moduleKey: string,
): boolean {
  return activeModules(grantedKeys, ndaSigned).some((module) => module.key === moduleKey);
}
