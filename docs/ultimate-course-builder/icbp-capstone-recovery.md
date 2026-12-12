# Capstone media and quality recovery

## Current state

This change installs a service-only recovery function and its attempt-history guard. Installation leaves the production queue, lesson artifacts, grades and publication state unchanged. The release workflow does not invoke recovery.

The reviewed build is `88b2275e-ab36-4aad-b696-c5ebe491fd4e` in course `5a72b6d1-6a05-4294-832b-0a836ac4a74d`. Its capstone media job `9a7a6ab9-5223-4d96-9293-68300f089f78` is exhausted at 6 claims and generation 126. Its quality successor `477a6207-8833-4c72-8bc0-d8a45caf3701` is exhausted at 5 claims and generation 29.

## Verified source correction

[Commit add2cfad1e476b16386486569dee676e8595b756](https://github.com/elevate-for-humanity/Elevate-lms/commit/add2cfad1e476b16386486569dee676e8595b756) revalidates and persists recovered synchronization evidence before the media handoff. The earlier media image `2178cccdb0935d459888ab5a8e2b410dab9e7586` lacked that correction. It reconciled the recovered step only after complete lesson acceptance, while the media completion transaction already required the durable synchronization receipt.

The reviewed runtime `f6a5e5dbe82b39b1038c27bb4a2805a9952d9163` contains the correction, caption quantity matching, and the later repeated-token coverage check. Its [protected release controller](https://github.com/elevate-for-humanity/Elevate-lms/actions/runs/48256556616) records successful schema, admission, build and deployment jobs. The recovery function pins that exact runtime and digest. A subsequent deployment requires a new review of the pins and source evidence. It cannot silently grant further attempts.

The checksum-verified migration supplies the reviewed SHA and digest to the CLI. Its admission guard and RPC must agree. The CLI checks the worker image commit's ancestry, the exact source blobs of any worker changes since the reviewed baseline, the current protected main CI gate, the current successful schema release, the original release marker and deployment evidence, and the registry digest and runtime identity for each deployed worker. The four allowed source blob identities correspond to the previously reviewed changes in commit `ade5f255136afd6f5f14bf32b2b0244ce570b8bc`. These source checks alone never authorize another worker image. The database also requires the exact reviewed image SHA and digest in the current locked runtime ledger.

The PARIS records remain blocked and unchanged. Their empty release verification is never represented as proof of a deployment. This explicit service operation relies on the independently checked registry digest, all five deployed jobs, runtime ledger, reviewed source correction and immutable checkpoint.

## Admission and handoff

The explicit scope requires the course, build, media job and quality successor together. A scoped database trigger rejects either unpaired legacy queue update with a zero-row result. The existing global and single-job paths already treat that as a lost concurrent update and continue unrelated work.

The database transaction checks the reviewed completion-function digest, exact attempt-guard body and trigger definition, image SHA and digest for all registered roles, owner unpause, immutable pool profile, canonical lesson, both prior job generations, failed statuses, empty leases, absent external executions, matching PARIS ownership and saved caption-inspection evidence. All other active work must be absent except the unleased coordinator.

The transaction locks the runtime, build, pool, jobs, lesson, steps and repair receipts. A short `NOWAIT` shared table lock on the PARIS repair ledger prevents a concurrent new source-repair row from appearing during admission. Lock contention aborts the entire transaction.

Only the following changes are allowed.

| Job | Attempts retained | New maximum | Admission generation | Next claim generation |
|---|---|---|---|---|
| Media | 6 | 7 | 127 | 128 |
| Quality | 5 | 6 | 30 | 31 |

Both rows become queued atomically with finite availability. Quality remains ineligible until media completes with real contract evidence. The existing completion function stays unchanged. A scoped trigger preserves quality's five prior claims when that function would reset them and prevents later counter resets for this admitted pair. Prior errors, limits, generations and deployment receipts remain in the job monitor.

A repeated request returns the saved admission receipt without extending either budget. HTTP failures and ambiguous timeouts are never retried automatically. The release catalog verifies the migration checksum, function bodies, invoker permissions and trigger definition after installation.

## Publishing a verified film to an existing lesson

The separate `20261210184933_guard_icbp_empty_media_release` migration addresses the later publication step. It only applies to the two reviewed lessons with existing published instruction and an empty video slot. It grants no execution attempt. Lesson 3-4 remains outside the capstone recovery command.

The quality worker first stages a receipt for the accepted artifacts under its current lease. The existing release service then builds the normal publication package and supplies the authorized release actor. The database verifies the stored receipt, the same active worker and generation, the course owner, the reviewed lesson and all required media and learner checks. It inserts the approved video job and updates only the lesson's film and audit fields together. A changed source, existing film, lost lease, missing approval or failed readback aborts the operation. The authored instruction, workbook, assessments and hands-on requirements must remain intact.

The learner page maps managed storage references to authenticated playback. The proxy renews the stored video, captions and transcript references using the configured bucket. Successful database publication still requires an authenticated playback check before delivery can be confirmed.

## Execution restriction

**Do not invoke this recovery under an instruction prohibiting additional paid provider calls unless those calls have been ruled out or separately authorized.**

The intended media continuation retains the approved render and synchronization. The normal worker can invoke producers if current input or output evidence invalidates a checkpoint. Quality also performs independent transcription. It uses local Whisper only when the running configuration specifies `AI_TRANSCRIPTION_PROVIDER=local_whisper`; otherwise it calls Cloudflare. Source deployment defaults do not prove the running environment. Learner QA uses a separate browser worker. This change provides no zero-cost guarantee and adds no provider bypass.

After the execution restriction is resolved and the reviewed pins still match, the standalone `scripts/courses/resume-icbp-capstone-pair.mjs` command accepts `REPAIR_RESUME_COURSE_ID`, `REPAIR_RESUME_BUILD_ID`, `REPAIR_RESUME_JOB_ID` and `REPAIR_RESUME_SUCCESSOR_JOB_ID` alongside `IMAGE_SHA`. It uses the full protected main checkout, existing read-only GitHub credentials, Google identity and service-role secret. The CLI invokes the existing runtime verifier and calls the atomic function once. Queue admission can be consumed by the existing watchdog, so it is an execution-affecting action.

The shared worker CLI and automatic build filter remain unchanged. The recovery files alone require no image deployment. Other pending worker-source changes may independently trigger a new image. The CLI rejects a pending worker rollout. Before shipping this recovery, wait for the actual release, verify its new SHA and digest independently, and review the exact migration pin and corresponding checksums. An installed migration is immutable and any later pin change requires a new reviewed migration.

## Local proof

The PGlite regression uses the repository's readiness, claim, completion and exhausted-budget functions. Production checkpoint hashes are replaced only in the synthetic test fixture. Tests cover unchanged rows at installation, service-only access, source and ABI drift, lease and generation races, atomic rollback, duplicate admission, one bounded claim per role, preserved handoff history and failed QA remaining blocked. Two submitted requests are serialized by PGlite. Independent PostgreSQL-session lock contention remains an integration check.

The source-level recovered-stage tests reject invalid input and output certificates and lost leases. No provider calls or production mutations are part of these tests.

## Inspecting the existing equation lesson

For the lesson 13 scene under review, an authorized operator can run `node --import tsx scripts/courses/inspect-icbp-equation-scene.mjs` in the protected CPU environment with existing storage access and preinstalled local Whisper weights. The read-only inspector checks the original source and timeline, decodes the recorded clip, compares all seven monetary amounts in order and evaluates narration coverage. Missing model files stop the check. The command cannot consume a retry or publish a film. The quality job remains at its existing ten-attempt ceiling. Even a successful diagnostic requires the normal authorized quality and publication checks.

## Owner access

The media handoff requires an active, unsuspended course owner with the existing admin role. Changes to that status, the lease, the lesson or its grading fields abort publication. No student response, grade or instructional material is replaced.
