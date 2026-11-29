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

- Final combined phone/PWA regression run: 51 files, 277 tests passed; worker lifecycle and notification window ownership: 11 tests passed.
- Additional Admin/staff/Studio regression run: 41 tests passed. Final root/middleware contracts after the install-purpose header adjustment: 23 tests passed.
- Changed application files: ESLint passed; worker syntax and diff whitespace checks passed.
- Canonical asset packaging after running the existing per-service sync scripts: passed (18 assets).
- Admin production compilation, page generation, tracing and all 15 generated-route typecheck groups passed. Subsequent install-purpose header adjustment passed root contracts and lint; current-commit CI remains required.
- Canonical PWA architecture and Studio architecture checks passed after updating their mounted-registrar checks to follow the new canonical owner.
- Broad audit-pwa check: six failures, exactly reproduced against baseline source: missing Admin Reports shortcut; four LMS persona email shortcuts outside their scopes; sitemap registry check. These files were not changed in this repair.
- Workspace typecheck and required GitHub release checks remain in progress. No bypass is authorized by this audit.
- Live baseline inspection: authenticated dial pad and public installer visibly show duplicate Admin/Phone navigation and Admin page title. The existing live dial pad later displayed Online for calls and Phone registration and reachability verified. No call was placed.

The final transition adjustment keeps operational notices inside the pathname-aware Admin chrome so they cannot leak into Phone during client navigation. Leaving the public Phone installer or returning to Admin uses document navigation to re-evaluate server receiver policy. Final shell/install regression run: 25 tests passed; changed files passed lint.

## Unverified

The repaired authenticated layout in production; installation on Android/iOS; real two-way audio; lock-screen push delivery; new revision and live commit SHA. Local runtime preview could not start because required Supabase runtime credentials are absent. No deployment is claimed.

## Consolidated stabilization follow-up

The six baseline PWA audit failures are corrected in the consolidation candidate:
Admin again advertises the existing Reports route; role email shortcuts stay
inside their unchanged manifest scopes (existing Host Shop and Program Holder
email pages; new Learner and Apprentice entry pages reuse the existing inbox
under their authenticated layouts). The sitemap already maps the public route
registry after excluding redirects and Store-host paths; its audit now recognizes
that filtered pipeline and continues to require exactly one registry homepage.
The audit additionally checks every email shortcut's exact canonical URL and
owning source page. No app scope or authentication rule was broadened.

Consolidated validation: 58 phone/PWA unit files and 310 tests passed; 14 ringtone,
notification ownership and voicemail workflow Node tests passed. Changed Admin
application files passed ESLint; Studio architecture and canonical PWA audits
passed. Production deployment, installation and call delivery remain unverified.
