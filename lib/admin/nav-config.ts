/**
 * Admin navigation configuration.
 *
 * Canonical source: `platform_settings` row with key `ADMIN_NAV_SECTIONS_JSON`.
 * If that row is absent or invalid, the hardcoded DEFAULT_NAV is used.
 *
 * Shape stored in DB (JSON array):
 *   [{ label: string; href: string; items: { label: string; href: string }[] }]
 *
 * To customise nav without a deploy:
 *   UPDATE platform_settings SET value = '<json>' WHERE key = 'ADMIN_NAV_SECTIONS_JSON';
 */

export interface NavItem {
  label: string;
  href: string;
}

export interface NavSection {
  label: string;
  href: string;
  items: NavItem[];
}

/** Canonical destinations for saved navigation, not new redirect routes. */
export function canonicalAdminNavHref(href: string): string {
  const split = href.search(/[?#]/);
  const pathname = (split < 0 ? href : href.slice(0, split)).replace(/^\/admin(?=\/|$)/, '');
  const suffix = split < 0 ? '' : href.slice(split);
  const canonical = pathname === '' || pathname === '/' ? '/dashboard'
    : pathname === '/instructors' ? '/staff'
    : pathname === '/documents' ? '/documents/review' : pathname;
  return canonical + suffix;
}

export const DEFAULT_NAV: NavSection[] = [
  {
    label: 'Operations',
    href: '/dashboard',
    items: [
      { label: 'Dashboard', href: '/dashboard' },
      { label: 'Prestige Hub Dashboard', href: '/hub-operator' },
      { label: 'Portal Management', href: '/portals' },
      { label: 'Infrastructure Costs', href: '/operations/infrastructure-costs' },
      { label: 'At-Risk Learners', href: '/at-risk' },
      { label: 'Analytics', href: '/analytics' },
      { label: 'Website Traffic', href: '/analytics/traffic' },
      { label: 'Analytics — Engagement', href: '/analytics/engagement' },
      { label: 'Analytics — Learning', href: '/analytics/learning' },
      { label: 'Program Analytics', href: '/analytics/programs' },
      { label: 'Analytics — Revenue', href: '/analytics/revenue' },
      { label: 'Reports', href: '/reports' },
      { label: 'Reports — Enrollment', href: '/reports/enrollment' },
      { label: 'Reports — Financial', href: '/reports/financial' },
      { label: 'Reports — Caseload', href: '/reports/caseload' },
      { label: 'Reports — WIOA', href: '/reports/wioa' },
      { label: 'Notifications', href: '/notifications' },
      { label: 'Communications Hub', href: '/phone' },
      { label: 'Phone & Ringer', href: '/phone/dial-pad' },
      { label: 'Elevate Email', href: '/phone/email' },
      { label: 'Email Accounts', href: '/phone/email/accounts' },
      { label: 'Text Messages', href: '/phone/texts' },
      { label: 'Team Meetings', href: '/phone/meetings' },
      { label: 'Calendar', href: '/calendar' },
      { label: 'SMS Delivery', href: '/operations/sms-logs' },
      { label: 'Inbox', href: '/inbox' },
      { label: 'Automation Log', href: '/autopilot' },
    ],
  },
  {
    label: 'Intelligence',
    href: '/intelligence',
    items: [
      { label: 'Intelligence', href: '/intelligence' },
      { label: 'Completion Forecast', href: '/intelligence/forecast' },
      { label: 'Paid Inference Approvals', href: '/paid-inference' },
      { label: 'System Health', href: '/system-health' },
      { label: 'Snapshots', href: '/snapshots' },
      { label: 'PARIS Quality', href: '/paris/quality' },
    ],
  },
  {
    label: 'Dev Studio',
    href: '/studio/repository',
    items: [
      { label: 'PARIS', href: '/studio' },
      { label: 'Course Builder', href: '/studio/courses' },
      { label: 'Website Content', href: '/studio/content' },
      { label: 'Media Studio', href: '/studio/media' },
      { label: 'Workflow Designer', href: '/studio?workspace=workflows' },
      { label: 'Intelligence', href: '/studio?workspace=intelligence' },
      { label: 'Repository Workspace', href: '/studio/repository' },
      { label: 'Cloud Browser', href: '/studio/browser' },
      { label: 'AI Task Queue', href: '/studio/tasks' },
      { label: 'AI Agents', href: '/studio/agents' },
      { label: 'Builds', href: '/studio/builds' },
      { label: 'Logs', href: '/studio/logs' },
      { label: 'Deployments', href: '/studio/deployments' },
      { label: 'Engineering', href: '/studio/engineering' },
      { label: 'Runtime Configuration', href: '/studio/containers' },
      { label: 'Evaluation Center', href: '/studio/evaluations' },
      { label: 'Claims & Evidence', href: '/studio/claims' },
      { label: 'Invicta CRM', href: '/studio/invicta' },
      { label: 'Collaboration', href: '/studio/collaboration' },
      { label: 'AI Memory', href: '/studio/memory' },
      { label: 'System Health', href: '/studio/health' },
      { label: 'Plugin Marketplace', href: '/studio/integrations' },
      { label: 'Settings', href: '/studio/settings' },
    ],
  },
  {
    label: 'Instructor',
    href: '/instructor/dashboard',
    items: [
      { label: 'Dashboard', href: '/instructor/dashboard' },
      { label: 'Courses', href: '/instructor/courses' },
      { label: 'Students', href: '/instructor/students' },
      { label: 'Gradebook', href: '/instructor/gradebook' },
      { label: 'Submissions', href: '/instructor/submissions' },
      { label: 'Attendance', href: '/instructor/attendance' },
      { label: 'Announcements', href: '/instructor/announcements' },
      { label: 'Analytics', href: '/instructor/analytics' },
      { label: 'Instructor Programs', href: '/instructor/programs' },
      { label: 'Documents', href: '/instructor/documents' },
      { label: 'Settings', href: '/instructor/settings' },
    ],
  },
  {
    label: 'Staff Portal',
    href: '/staff-portal/dashboard',
    items: [
      { label: 'Dashboard', href: '/staff-portal/dashboard' },
      { label: 'Students', href: '/staff-portal/students' },
      { label: 'Cases', href: '/staff-portal/cases' },
      { label: 'Attendance', href: '/staff-portal/attendance' },
      { label: 'Courses', href: '/staff-portal/courses' },
      { label: 'Campaigns', href: '/staff-portal/campaigns' },
      { label: 'Booth Renters', href: '/staff-portal/booth-renters' },
      { label: 'Training', href: '/staff-portal/training' },
      { label: 'Skills', href: '/staff-portal/skills' },
      { label: 'QA Checklist', href: '/staff-portal/qa-checklist' },
      { label: 'Customer Service', href: '/staff-portal/customer-service' },
      { label: 'User Management', href: '/staff-portal/users' },
    ],
  },
  {
    label: 'Students',
    href: '/students',
    items: [
      { label: 'All Students', href: '/students' },
      { label: 'Applications', href: '/applications' },
      { label: 'Enrollments', href: '/enrollments' },
      { label: 'Learner Hub', href: '/hub' },
      { label: 'Enrollment Jobs', href: '/enrollment-jobs' },
      { label: 'Gradebook', href: '/gradebook' },
      { label: 'Submissions', href: '/submissions' },
      { label: 'Verifications', href: '/verifications' },
      { label: 'Certificates', href: '/certificates' },
      { label: 'Testing Center Operations', href: '/testing-center' },
      { label: 'Exam Authorizations', href: '/exam-authorizations' },
      { label: 'Barriers', href: '/barriers' },
      { label: 'Waitlist', href: '/waitlist' },
      { label: 'Transfer Hours', href: '/transfer-hours' },
      { label: 'WorkOne Queue', href: '/workone-queue' },
      { label: 'Referrals', href: '/referrals' },
      { label: 'WorkOne Survey', href: '/surveys/workone' },
      { label: 'Student Access', href: '/student-access' },
    ],
  },
  {
    label: 'Programs',
    href: '/programs',
    items: [
      { label: 'Program Administration', href: '/programs' },
      { label: 'Create Program', href: '/programs/new' },
      { label: 'Programs — Catalog', href: '/programs/catalog' },
      { label: 'All Courses', href: '/courses' },
      { label: 'Career Courses', href: '/career-courses' },
      { label: 'Modules', href: '/modules' },
      { label: 'Videos', href: '/videos' },
      { label: 'Apprenticeships', href: '/apprenticeships' },
      { label: 'Credentials', href: '/credentials' },
      { label: 'Learning Paths', href: '/learning-paths' },
      { label: 'Instructors', href: '/staff' },
      { label: 'Instructors — Performance', href: '/instructors/performance' },
      { label: 'ETPL Dashboard', href: '/dashboard/etpl' },
      { label: 'External Completions', href: '/external-course-completions' },
      { label: 'Course Completeness', href: '/courses/completeness' },
      { label: 'Education Workflow', href: '/education-workflow' },
    ],
  },
  {
    label: 'Funding',
    href: '/funding',
    items: [
      { label: 'Funding Overview', href: '/funding' },
      { label: 'WIOA', href: '/wioa' },
      { label: 'WIOA — Eligibility', href: '/wioa/eligibility' },
      { label: 'WIOA — Documents', href: '/wioa/documents' },
      { label: 'WIOA — Verify', href: '/wioa/verify' },
      { label: 'Grants', href: '/grants' },
      { label: 'Grants — Applications', href: '/grants/applications' },
      { label: 'Grants — Application Assistant', href: '/grants/apply' },
      { label: 'Grants — Opportunities', href: '/grants/opportunities' },
      { label: 'Grants — Revenue', href: '/grants/revenue' },
      { label: 'Grants — Workflow', href: '/grants/workflow' },
      { label: 'Contracts', href: '/contracts' },
      { label: 'JRI', href: '/jri' },
      { label: 'JRI — Participants', href: '/jri/participants' },
      { label: 'Payout Queue', href: '/payout-queue' },
      { label: 'Operator Earnings — Finance', href: '/hub-operator/earnings-admin' },
      { label: 'Payroll Cards', href: '/payroll-cards' },
      { label: 'Incentives', href: '/incentives' },
      { label: 'WOTC', href: '/wotc' },
      { label: 'Funding Verification', href: '/funding-verification' },
    ],
  },
  {
    label: 'Partners',
    href: '/employers',
    items: [
      { label: 'Employers', href: '/employers' },
      { label: 'Employers — Onboarding', href: '/employers/onboarding' },
      { label: 'Partners', href: '/partners' },
      { label: 'Vendor Partnerships', href: '/partners/vendors' },
      { label: 'Partner Enrollments', href: '/partner-enrollments' },
      { label: 'Program Holders', href: '/program-holders' },
      { label: 'Program Holders — Verification', href: '/program-holders/verification' },
      { label: 'Program Holder Exit Reports', href: '/program-holder-exit-reports' },
      { label: 'Providers', href: '/providers' },
      { label: 'Provider Applications', href: '/provider-applications' },
      { label: 'Tenants', href: '/tenants' },
      { label: 'Jobs', href: '/jobs' },
      { label: 'Indeed Job Postings', href: '/jobs/indeed' },
      { label: 'Affiliates', href: '/affiliates' },
      { label: 'Marketplace', href: '/marketplace' },
      { label: 'Delegates', href: '/delegates' },
      { label: 'CMI Program', href: '/cmi' },
      { label: 'Organization Invites', href: '/organizations/invites' },
      { label: 'Program Holder Acknowledgements', href: '/program-holder-acknowledgements' },
      { label: 'Program Holder Applications', href: '/program-holder-applications' },
    ],
  },
  {
    label: 'Marketing',
    href: '/crm',
    items: [
      { label: 'CRM', href: '/crm' },
      { label: 'CRM — Leads', href: '/crm/leads' },
      { label: 'CRM — Contacts', href: '/crm/contacts' },
      { label: 'CRM — Deals', href: '/crm/deals' },
      { label: 'CRM — Campaigns', href: '/crm/campaigns' },
      { label: 'CRM — Follow-Ups', href: '/crm/follow-ups' },
      { label: 'Email Marketing', href: '/email-marketing' },
      { label: 'Social Media', href: '/social-media' },
      { label: 'Social Media Accounts', href: '/settings/social-media' },
      { label: 'Blog', href: '/blog' },
      { label: 'Content Management', href: '/content' },
      { label: 'Store', href: '/store' },
      { label: 'Commerce', href: '/commerce' },
      { label: 'Live Chat', href: '/live-chat' },
    ],
  },
  {
    label: 'Compliance',
    href: '/compliance',
    items: [
      { label: 'Compliance', href: '/compliance' },
      { label: 'Audit Logs', href: '/audit-logs' },
      { label: 'Accreditation', href: '/accreditation' },
      { label: 'Governance', href: '/governance' },
      { label: 'FERPA', href: '/ferpa' },
      { label: 'FERPA Training', href: '/ferpa/training' },
      { label: 'Documents', href: '/documents' },
      { label: 'Documents — Review', href: '/documents/review' },
      { label: 'Signatures', href: '/signatures' },
      { label: 'MOU', href: '/mou' },
      { label: 'Review Queue', href: '/review-queue' },
      { label: 'HR', href: '/hr' },
      { label: 'HR — Employees', href: '/hr/employees' },
      { label: 'HR — Payroll', href: '/hr/payroll' },
      { label: 'Barber Shop Applications', href: '/barber-shop-applications' },
      { label: 'Data Deletions', href: '/compliance/deletions' },
      { label: 'Internal Docs', href: '/internal-docs' },
      { label: 'Data Governance', href: '/governance/data' },
    ],
  },
  {
    label: 'System',
    href: '/settings',
    items: [
      { label: 'Settings', href: '/settings' },
      { label: 'Staff', href: '/staff' },
      { label: 'Role Definitions', href: '/users/roles' },
      { label: 'Licenses', href: '/licenses' },
      { label: 'API Keys', href: '/api-keys' },
      { label: 'System Secrets', href: '/system-secrets' },
      { label: 'Integrations', href: '/integrations' },
      { label: 'Billing Schedules', href: '/billing/subscriptions' },
      { label: 'Payment Settings', href: '/settings/payments' },
      { label: 'Environment Settings', href: '/settings/integrations' },
      { label: 'AI Provider Keys', href: '/settings/grok' },
      { label: 'Integrations — Google Classroom', href: '/integrations/google-classroom' },
      { label: 'Migrations', href: '/migrations' },
      { label: 'System Jobs', href: '/system/jobs' },
      { label: 'System Webhooks', href: '/system/webhooks' },
      { label: 'Files', href: '/files' },
      { label: 'Navigation Settings', href: '/settings/nav' },
      { label: 'Impersonate', href: '/impersonate' },
      { label: 'Site Stats', href: '/settings/site-stats' },
      { label: 'Site Audit', href: '/site-audit' },
      { label: 'Evaluation', href: '/evaluation' },
    ],
  },
];

export function isNavSections(v: unknown): v is NavSection[] {
  if (!Array.isArray(v) || v.length === 0) return false;
  return v.every(
    (s) =>
      s &&
      typeof s === 'object' &&
      typeof s.label === 'string' &&
      typeof s.href === 'string' &&
      s.href.startsWith('/') &&
      Array.isArray(s.items) &&
      s.items.every(
        (i: unknown) =>
          i &&
          typeof i === 'object' &&
          typeof (i as NavItem).label === 'string' &&
          typeof (i as NavItem).href === 'string' &&
          (i as NavItem).href.startsWith('/'),
      ),
  );
}

/**
 * A route must appear once. The Dev Studio section owns every /studio route, so
 * the same workspace is never listed under Intelligence, Programs, Marketing,
 * and Dev Studio at the same time. Remaining collisions keep the first
 * occurrence in source order. Applied after the DB/canonical merge so a stale
 * saved nav can never reintroduce duplicates.
 */
export function dedupeNavSections(sections: NavSection[]): NavSection[] {
  sections = sections.map(section => ({
    ...section,
    href: canonicalAdminNavHref(section.href),
    items: section.items.map(item => ({ ...item, href: canonicalAdminNavHref(item.href) })),
  }));
  const studioSection = sections.find((section) => section.label === 'Dev Studio');
  const studioOwns = (href: string) =>
    href === '/studio' || href.startsWith('/studio/') || href.startsWith('/studio?');
  const studioHrefs = new Set((studioSection?.items ?? []).map((item) => item.href).filter(studioOwns));
  const seen = new Set<string>();
  return sections
    .map((section) => {
      const isStudio = section.label === 'Dev Studio';
      const items = section.items.filter((item) => {
        if (!isStudio && studioHrefs.has(item.href)) return false;
        if (seen.has(item.href)) return false;
        seen.add(item.href);
        return true;
      });
      return { ...section, items };
    })
    .filter((section) => section.items.length > 0);
}

/** Required portal entry points survive saved navigation customizations. */
export function withPortalNavigation(sections: NavSection[]): NavSection[] {
  const portalSection: NavSection = {
    label: 'Dashboards & Portals',
    href: '/portals',
    items: [
      { label: 'Learner Dashboards', href: '/students' },
      { label: 'Apprentice Dashboards', href: '/apprenticeships' },
      { label: 'Host Shop Dashboards', href: '/partners' },
      { label: 'Program Holder Dashboards', href: '/program-holders' },
      { label: 'Vendor Partnerships', href: '/partners/vendors' },
      { label: 'All Portals', href: '/portals' },
    ],
  };
  const portalHrefs = new Set(portalSection.items.map((item) => item.href));
  return dedupeNavSections([
    portalSection,
    ...sections
      .filter((section) => section.label !== portalSection.label)
      .map((section) => ({
        ...section,
        items: section.items.filter((item) => !portalHrefs.has(item.href)),
      }))
      .filter((section) => section.items.length > 0),
  ]);
}
