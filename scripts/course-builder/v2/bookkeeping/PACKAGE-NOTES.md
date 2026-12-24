# Bookkeeping v2 — Package Notes (build evidence)

Built 2026-12-24 under `scripts/course-builder/v2/SPEC.md`. New course only —
neither existing build was touched: `intuit-bookkeeping-professional`
(published, 18 lessons, 0 stated hours) and `bookkeeping-quickbooks`
(draft/inactive, 63 lessons, ~38.2 stated hours) remain exactly as they were.

- **New slug:** `bookkeeping-v2-20261224`
- **oldCourseSlugs:** `["intuit-bookkeeping-professional", "bookkeeping-quickbooks"]`
- **requiredHours:** 160 — **hoursBasis:** "Program total 160h (platform programs table)"
- **Credential target:** Intuit Certified Bookkeeping Professional + QuickBooks Certified User
- **Lessons:** 39 · **Workbook sections:** 39 · **Simulation lessons:** 2

## Duration arithmetic (lesson minutes → subject hours → required total)

| # | Module | Lessons (minutes) | Module minutes | Subject hours |
|---|--------|-------------------|----------------|---------------|
| 1 | Accounting Fundamentals & the Accounting Equation | 360 + 360 + 240 + 120 (checkpoint) | 1,080 | 18 |
| 2 | Recording Transactions: Journals, Ledgers & the Trial Balance | 420 + 420 + 360 + 120 (checkpoint) | 1,320 | 22 |
| 3 | Accounts Receivable & Revenue | 300 + 240 + 180 + 120 (checkpoint) | 840 | 14 |
| 4 | Accounts Payable & Expenses | 300 + 240 + 180 + 120 (checkpoint) | 840 | 14 |
| 5 | Payroll Fundamentals (wages, withholdings, FICA, filings) | 360 + 360 + 360 + 120 (checkpoint) | 1,200 | 20 |
| 6 | Bank Reconciliation & Cash Controls | 240 + 240 + 120 + 120 (checkpoint) | 720 | 12 |
| 7 | Financial Statements (P&L, Balance Sheet, Cash Flow) | 360 + 360 + 240 + 120 (checkpoint) | 1,080 | 18 |
| 8 | QuickBooks Online Workflow (setup, banking feeds, month-end close) | 360 + 360 + 360 + 240 (simulation) + 120 (checkpoint) | 1,440 | 24 |
| 9 | Sales Tax, 1099s & Compliance Basics | 180 + 180 + 120 (checkpoint) | 480 | 8 |
| 10 | Certification Exam Preparation (ICBP + QBCU) | 240 + 180 (simulation) + 180 (final exam) | 600 | 10 |
| | **Total** | | **9,600 min** | **160 h exactly** |

9,600 minutes ÷ 60 = **160.0 hours = requiredHours**. Verified by
`node scripts/course-builder/v2/verify-v2-package.mjs bookkeeping` → ALL CHECKS PASSED.

## Lesson → standard mapping

Bookkeeping is a platform (non-Appendix-A) program, so modules map to the
credential competency domains rather than a registered RTI outline:

| Module | Competency served |
|--------|-------------------|
| 1 Fundamentals & Equation | ICBP accounting basics: equation, account classification, cash vs accrual |
| 2 Journals, Ledgers & Trial Balance | ICBP accounting cycle: debit/credit rules, journalizing, posting, error location |
| 3 Receivables & Revenue | ICBP receivables cycle: invoicing, discounts, aging, allowance method, unearned revenue |
| 4 Payables & Expenses | ICBP payables cycle: bills, vendor credits, accruals/cutoff, disbursement controls |
| 5 Payroll Fundamentals | ICBP payroll: gross pay/FLSA overtime, FICA 7.65% gross-to-net, FUTA/SUTA, Forms 941/940/W-2 |
| 6 Bank Rec & Cash Controls | ICBP reconciliation: adjusted-balance proof, NSF, imprest petty cash, fraud patterns (lapping/skimming) |
| 7 Financial Statements | ICBP reporting: adjustments, straight-line depreciation, multi-step P&L, classified balance sheet, cash flow (indirect), ratios |
| 8 QuickBooks Online Workflow | QBCU domains: company setup, chart/opening balances, banking feeds & rules, sales/expense forms, month-end close |
| 9 Sales Tax, 1099s & Compliance | ICBP/QBCU compliance sampling: sales tax liability & filing reconciliation, 1099-NEC/MISC, W-9, retention |
| 10 Certification Exam Preparation | Both credentials: blueprint mapping, error-log study method, timed-exam triage, capstone integration |

Every calculation lesson shows its arithmetic in full: journal entries with
amounts (M2), gross-to-net with FICA at 6.2% + 1.45% = 7.65% (M5, worked
$808.50 → $619.35 net), straight-line depreciation (M7, ($36,000 − $4,000) ÷ 8),
a fully worked bank reconciliation landing both sides at $11,631.42 (M6),
FUTA at the 0.6% effective rate (M5), and a month-end close checklist (M8).

## Simulation lessons (exactly the 2 assigned)

| Lesson | simulator | simId |
|--------|-----------|-------|
| `bk8-04-month-end-close-sim` | scenario-sim | `bookkeeping-month-end-lab` (existing) |
| `bk10-02-business-operations-sim` | scenario-sim | `business-operations-lab` (existing) |

Both carry full teaching content (≥2,500 chars), objectives, ≥5 key terms, and
a 5-question quiz, per the SPEC simulation standard.

## Assessments

- 9 checkpoints (one per module 1–9), 10 questions each, drawn from that
  module's lesson quizzes. Module 10's gate is the final exam.
- Final exam (`bk10-final-exam`): **44 questions, none reused verbatim from
  any lesson quiz** (verified programmatically: 0 overlaps). Distribution by
  module, roughly proportional to module hours: M1 ×5, M2 ×5, M3 ×4, M4 ×4,
  M5 ×6, M6 ×4, M7 ×5, M8 ×5, M9 ×3, M10 ×3.

## Dedupe evidence

- Workbook: 39 sections, one per lesson, same order, pdfPage sequential 1–39.
- **Unique prompts: 39/39 explain, 39/39 practice, 39/39 scenario** (117 unique
  prompts total, verified programmatically). Prompts are journal-entry drills,
  reconciliation exercises, and computation tasks written for each section's
  own figures — no generic template prompts.
- No two lessons share identical content (verifier content-hash check passed);
  minimum lesson/simulation content length is 3,500 characters (standard: 2,500).
- Minimum workbook teaching length is 1,346 characters (standard: 600).

## Verification performed

- `verify-v2-package.mjs bookkeeping` → **ALL CHECKS PASSED** (39 lessons,
  9,600 minutes = 160 hours, 2 simulation lessons, 39 workbook sections,
  39 unique explain prompts).
- Independent script re-checked: exam↔quiz verbatim overlap = 0; practice and
  scenario prompt uniqueness = 39/39 each; every checklist ≥4 items.

## Assumptions and things not verified (named plainly)

- **Existing 63-lesson draft content was NOT carried forward.** Reading the
  `bookkeeping-quickbooks` lessons requires a production Supabase extract;
  no credentials were available in this build environment, so all 39 lessons
  were authored fresh for this package. Nothing is duplicated between lessons.
- **Apply script not executed** (per build instructions — files only, no
  commit, no run). `scripts/apply-bookkeeping-v2.ts` is modeled line-for-line
  on the existing `scripts/apply-cna-v2.ts` (same freeze-then-insert flow,
  dry-run default, `--apply` to write, simulations resolved through
  `scripts/course-builder/v2/sim-registry.ts`). It could not be typechecked
  here because this worktree has no `node_modules` installed; the integrator
  should run the bare dry-run first, which validates package arithmetic
  before any database connection is opened.
- **Program page (`data/programs/bookkeeping.ts`) reviewed, no change made.**
  It already states 160 total hours and names the Intuit Certified
  Bookkeeping Professional and QuickBooks Certified User credentials,
  consistent with this build's requirement; no overstated hours or
  credentials were found to correct. Its `weeklySchedule` reflects the
  instructor syllabus's 8-week pacing (a delivery schedule, not the course's
  subject-hour outline) and was left as-is.
- Social Security wage-base figure cited in M5 is the 2024 figure ($168,600),
  and the lesson itself instructs learners to verify the current year's
  figure each January.

## Shared-file changes needed

None. Both required simIds (`bookkeeping-month-end-lab`,
`business-operations-lab`) are already registered in
`lib/lms/simulations/index.ts` and already present in the verifier's
known-sim list.
