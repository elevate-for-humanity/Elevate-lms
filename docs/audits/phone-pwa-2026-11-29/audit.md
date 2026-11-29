# Phone and Admin PWA comparison — 2026-11-29

Source baseline: fcf1fc0bffabc73d2200b1fb8e8e138391617413.

The numbered side-by-side files preserve both sources with line numbers. They compare manifest, worker, registrar, layouts, install routes, and navigation. They are source comparisons, not proof of live carrier operation. App names, phone routes, colors, icons, scope, and phone-specific functions are intentional differences; copying the Admin identity would replace the existing installed app.

| Component | Admin reference | Phone defect | Correction |
|---|---|---|---|
| Application shell | One header and mobile dock | Admin header/dock plus phone toolbar | Phone shell with its own navigation, selected tabs, safe-area padding; preserve staff inbox exception |
| Worker registration | Canonical registrar | Root Admin registrar and nested Phone registrar race | One navigation-aware root registrar selects Admin, Mail or Phone on initial and client navigation |
| Identity | Full app metadata | Inherited Admin applicationName, icons and viewport theme | Phone title, applicationName, icons and theme; retain original manifest id and scope |
| Public installation | In-scope install route | Phone install still mounted Admin registrar | Phone registrar selected on public install; no operational dock or receiver on install |
| Notifications | Reuse existing window | Phone click could navigate Admin/Mail or leave Phone scope | Focus only Phone windows; validate origin and scope; open Phone otherwise |
| Audio activation | Receiver control above content | Work-phone status control could sit behind new phone dock | Scope-specific dock clearance for receiver status control |
| Data and access | Existing authentication and role checks | No access bypass needed | Existing role, tenant, API and record paths retained |

Calls, inbox, texts, meetings and voicemail continue to use existing components and APIs. Settings opens the existing phone management page. Voicemail and ringer shortcuts open existing dial-pad sections. No carrier configuration, messages, calls, student records or database schema changed.

## Validation

- 36 phone-related test files: 217 tests passed before the final receiver-position adjustment.
- Eight initial PWA and phone test files: 39 tests passed.
- Service-worker ringtone and window ownership: 11 tests passed.
- Canonical asset packaging after running the existing per-service sync scripts: passed (18 assets).
- Changed application files: ESLint passed before the final receiver-position adjustment; final receiver lint passed and six targeted regression files passed (23 tests).
- PWA regression suite: 51 passed; sibling install-prompt ownership: 1 passed.
- Live baseline inspection: authenticated dial pad and public installer visibly show Admin navigation, the old Phone toolbar, and Admin page title; repairs are not live yet.
- Full Admin production build and workspace typecheck: pending; do not infer release readiness from targeted tests.

## Unverified

Authenticated live Phone rendering; installation on Android/iOS; microphone permission and real two-way audio; lock-screen push delivery; carrier/PBX readiness; new revision and live commit SHA. No live acceptance or deployment is claimed.
