# Section 608 readiness corrections — December 30, 2026

This change addresses the software findings in the 45-row evidence audit. It does not grant EPA approval, supply an official question bank, certify a person, establish a real proctor's competence, or establish physical site readiness. No production migration or deployment is part of this repair session. The November 7 submitted application remains unchanged.

## Software changes

- A new additive migration rejects approval without a nonblank document reference, verified approval reviewer/date and program address. Starts must also match the recorded approved site IDs and exam types. Independent operations recheck approval and effective date; the migration leaves the existing authority status unchanged.
- Testing sites require actual readiness evidence and permit one candidate. Each native session is bound to its site and registered, evidence-reviewed proctor. Site and proctor locks serialize competing starts. Vendor sessions cannot be repurposed as native exams.
- Bank receipt records a custody manifest and topic blueprint. A separate reviewer activates a version after required topic pools/quotas are checked. The custodian and bank reviewer cannot proctor that version. No questions are seeded. Secure random UUID ordering replaces `random()` for selection without replacement.
- Each attempt freezes candidate, issuer, approval date, site and selected item/key versions. Direct identity/address/form changes are rejected; private append-only history retains the original and later permitted states. Bank retirement puts affected examinations on review hold. Proctor suspension and withdrawal or scope changes of program approval hold affected active examinations.
- The candidate receives the program/proctor contact notice, results/card due dates and public-directory explanation. The candidate records their own acknowledgment and directory choice before receiving questions; the proctor cannot pre-enter consent.
- Serialized server checkpoints persist responses. Reload restores received responses. At expiry, late changes are not accepted; saved responses remain eligible for objective grading. A bounded admin maintenance action finalizes expired acknowledged attempts that are not held. Inactive, unacknowledged or held records remain visible for human disposition.
- Proctors can record interruptions. An independent administrator records whether to resume within the original time or invalidate and arrange a new authorized attempt. Resuming never extends the original deadline.
- Results retain per-section grading at 18/25 minimum and idempotent submission/issuance. Direct session completion/site changes cannot bypass the native flow.
- Admin records retain actual results/card/replacement delivery references and dates. The attempt queue displays delivery due dates and recorded receipts. A review hold does not extend the 30-day obligation. Staff must review the register at least weekly; no communication is represented as delivered automatically.
- The semiannual report includes explicit pass/fail percentages, actual issuance counts and incomplete attempts. The permanent-record CSV paginates without a fixed row cap, includes required addresses/dates/scores and excludes questions/keys. Attempt pages are paginated.
- Wallet-card tests render only a marked synthetic specimen in memory and verify both 243 × 153 point pages. Credential verification uses the immutable approved issuer/date so a legitimately issued credential is not invalidated merely by later program closure; an invalidated examination remains blocked.

## Memory repair

The original validation runs competed for memory and used manual 1.5–2 GiB Node heap settings. Those manual settings have been removed from subsequent full validation. The fixed 6 GiB ceiling in the repository launcher has been replaced by a RAM-proportional budget; hardware/container constraints still apply. Type validation starts with 64-root batches, preserves transitive ambient declarations and generated signatures, and retries a killed multi-root worker as strictly smaller source groups. It never treats a killed worker as a pass, drops required diagnostics, or retries one source root indefinitely.

This session also relocates verified temporary package/repository copies from RAM-backed `/tmp` to disk-backed `/workspace`, preserving original paths with symlinks. This is workspace memory recovery, not a Google Cloud RAM purchase or production infrastructure change. The launcher now assigns disk-backed, task-owned temporary directories and removes them after success, failure or cancellation. Marked abandoned directories are recovered on the next admitted run. Nested jobs retain their parent workspace until the owner finishes. A separate local recovery receipt records per-file SHA-256 verification; no credentials or private cache contents are included in this document.

## Repeatable isolated verification

```sh
node tests/integration/native-epa-postgres.mjs
node tests/integration/epa608-readiness-postgres.mjs
node --experimental-strip-types --test lib/testing/native-exam-policy.test.mjs
node node_modules/vitest/vitest.mjs run tests/unit/testing --maxWorkers=1
node --test scripts/typecheck-next-app.test.mjs scripts/build-memory-policy.test.mjs
node node_modules/typescript/bin/tsc --noEmit --project tests/tsconfig.epa608.json
```

The readiness integration suite applies both historical native migrations followed by the new migration to a fresh in-memory PGlite instance. Only synthetic identities, authority fixtures, custody records and nonofficial questions are used. It also tests the `service_role` execution path. The integration suite is added to CI alongside the existing native regression.

The focused checks are evidence about code in isolation. Deployed Supabase/PostgREST/storage, a real browser on the actual workstation, actual staff/site evidence, and backup restoration remain separate requirements. Release results must be attached to the exact commit; an attempted, killed or incomplete build is not a passing build.

## Verification recorded during this repair

- EPA readiness SQL: 43 isolated assertions passed, including missing approval evidence, unapproved site/type denial, one-candidate capacity, reviewed bank/topic quotas, durable responses, immutable identity/key guards, review hold, expiry, credential idempotency, actual delivery record, reporting rates, service-role access and retention.
- Testing-area unit suite: 51 tests in 12 files passed, including API authorization, complete export pagination, candidate acknowledgment/checkpoints/expiry, credential history, specimen-card rendering and pending-approval console gates.
- Policy helpers: 3 Node tests passed. Existing native EPA database regression passed.
- Memory/type-check policy suite: 29 tests passed. Launcher/cleanup suite: 12 tests passed, including SIGTERM cancellation cleanup, success/failure cleanup, orphan recovery, retained unmarked work and nested task ownership.
- Full admin type checking completed all 50 groups successfully after finite memory-recovery splits. No type diagnostics were suppressed. The focused production-file TypeScript check and changed-source lint also passed.
- Full release builds and remaining application checks must be recorded separately before any production release. Earlier killed/configuration-blocked attempts are not passing build evidence.

## Operating setup after a reviewed release

1. Complete F1/F2 with real assignments, confidentiality/conflict review, witnessed mock training, measured layout, current photos, permitted use and proctor sightlines. The console records evidence references; it does not generate attestations or signatures.
2. Record the verified site and proctor authorization. Use an Other-provider exam session named `Elevate EPA 608` for a native exam. ESCO/Mainstream sessions retain their separate provider workflows.
3. Keep independent authority pending until EPA supplies formal written approval. A controlled administrative activation must use the actual approved name, address, effective date, private letter reference, and real reviewer identity/time, approved site IDs and allowed exam types. No public endpoint creates or invents agency approval.
4. After authorized receipt, import the official bank only through the protected bank interface. The manifest contains `sourceReference`, `receivedAt`, `custodyEvidenceKey` and `blueprint`. Each item supplies its authorized source reference, section, topic, choices/key and text. Never place official items in source, fixtures, chat, routine email or public storage.
5. Have a different qualified reviewer reconcile the source, choices/keys and topic mapping before activation. Core topics are `environment`, `regulations`, `industry`; each technical type uses `leak_detection`, `recovery`, `safety`, `shipping`, `disposal`. Every section's reviewed quotas must sum to 25; every topic pool needs an alternate item beyond its quota. These internal identifiers and quotas are subject to the reviewed operating procedure; EPA has not approved a particular numeric topic distribution here.
6. Demonstrate complete positive/negative flows in an isolated test environment. Do not temporarily approve production or substitute practice questions for an official bank to demonstrate a test.
7. Record actual delivery of results and eligible cards; complete F5. Replacement records require identity-verification evidence and reason and preserve the original credential. Review the register weekly and act before day 30.
8. Reconcile all attempts, holds/voids and issuances for F6; follow EPA's actual reporting instructions and preserve proof of receipt. A CSV download is not a submitted report. Complete F7 for closure/transfer readiness, including recipient verification and required notices.

## Remaining evidence and decisions

- EPA approval, authorized official-bank release and acceptance of the exact January 6 appointment/link.
- Real staff assignments, signed F1 records, independent reviewers and witnessed competence.
- Facility measurement/lease-area reconciliation, permitted use and actual continuous-observation evidence.
- Deployed commit/schema/grants/RLS/private-storage evidence; real HTTP/browser negative tests using synthetic accounts.
- Daily backup, separate recovery copy and quarterly isolated restoration evidence.
- Final approved independent-program fees/refund/retake terms; accommodation/oral-request procedure; approved operating limits for any future capacity/site/delivery expansion.
- Approved reconciliation treatment for abandoned/void/held attempts; actual report submission/receipt and closure-transfer exercise.
- A scoring-defect correction requires preserved original evidence, independent review and a controlled procedure. This change rejects ordinary manual score overwrites; it does not invent an approved rescore/section-combination procedure. Initial Universal delivery continues to use a complete four-section attempt.
- Production migration, deployment and live verification remain outside the original read-only-production boundary. Do not describe this branch or its isolated tests as a released or independently approved program.

Sources: [40 CFR Appendix D](https://www.ecfr.gov/current/title-40/chapter-I/subchapter-C/part-82/subpart-F/appendix-Appendix%20D%20to%20Subpart%20F%20of%20Part%2082), [40 CFR 82.161](https://www.ecfr.gov/current/title-40/chapter-I/subchapter-C/part-82/subpart-F/section-82.161), Andrew Wilps's November 4 and December 22 correspondence under SPDHD-5871, and the unchanged November 7 application in this directory. EPA's [program directory](https://www.epa.gov/section608/certification-programs-section-608-technicians) states that credentials issued while a program was approved remain valid.
