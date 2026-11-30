# Customer Course Builder editor

## Root cause
Customer navigation pointed to `/builder` and the Admin Studio authoring surface. The public Course Builder demo was a seven-slide tour, with no sample lesson or editable preview. Both authoring page and APIs required a platform administrator.

## Implemented surfaces
- `/apps/course-builder`: customer course list, private course/module/lesson draft editing, explicit save, resume, lesson preview and review submission.
- `/api/apps/course-builder`: verified identity, workspace ownership and canonical paid-feature checks on every read/write. Only supported draft commands are accepted. Cross-site writes and client-supplied ownership/publication fields are rejected.
- `/store/course-builder/sample`: immediate editable sample lesson with objectives, teaching content, practice and a scored knowledge check. It does not call AI, create an account or persist customer work. Reload resets it.
- The previous `/store/demo/capability/course_builder` URL redirects to the sample. Catalog and product links point to the actual customer editor and sample.

Customers do not become platform administrators. Workspace owners/admins with the canonical Course Builder entitlement can author their own courses; ordinary members cannot acquire authoring by changing a profile pointer or requested signup role. School courses, other customers' courses, learner records and platform-wide controls remain outside this endpoint.

Drafts use existing canonical courses, course_modules and course_lessons tables. New courses are inactive drafts with server-owned customer/tenant identity; modules/lessons are unpublished. The service-only SECURITY INVOKER save RPC validates membership, ownership and child identity, locks the parent course and compares its version before each write. Upserts retain ownership predicates even during simultaneous conflicting inserts. Replayed course creation returns its existing identity without overwriting work. Unsupported publication/approval commands fail. Finished drafts can be submitted for review; review/publication still use existing canonical governance. AI production orchestration is unchanged; the sample and editor do not pretend to generate media.

## Validation and release
Focused SQL tests run the migration on PGlite with ownership, stale revision, item isolation, idempotency, review locking, completeness and RPC privilege checks. React tests exercise sample edit/preview/feedback and saved-draft reload/conflict behavior. API tests cover authentication, entitlement failure, cross-site requests, invalid input and unavailable dependencies. Existing billing and auth regressions are also run.

Apply only the migration listed below through the supervised migration path after exact-head CI/review. No table is recreated and no customer/student records are backfilled.

Exact migration path: `supabase/migrations/20261129220925_customer_course_draft_editor.sql`.

Before calling this live: verify the migration function body and grants; verify Google Marketing and LMS serving commit SHAs; test the public sample in browser on desktop/mobile; use two disposable subscribed customer accounts to create/save/resume their own course/module/lesson and deny cross-user/course access. Verify unpaid and expired subscriptions fail, stale saves preserve typed content, review locks changes and the client cannot publish. Production accounts and coursework must not be fabricated. Do not invite Dolores to retry the customer editor until those live checks pass.
