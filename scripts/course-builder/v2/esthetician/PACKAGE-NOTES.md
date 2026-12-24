# Esthetician Apprenticeship v2 — Package Notes (Dec 24, 2026)

New course slug: `esthetician-apprenticeship-v2-20261224` · Old course (untouched):
`esthetician-apprenticeship` · RAPIDS 2089CB · Registered program 2025-IN-132301.

## CORRECTION — competency count (read first)

The beauty-workbooks review (`review-esthetician.md` §3, and REVIEW.md) claimed the
signed Appendix A lists **8** competencies and that the program page's "20" was wrong.
**That finding was a partial read and is wrong against the signed document.** The
integrator re-extracted and read the signed July 10, 2025 Revised Standards PDF
(`2Exclusive LLC Rev Stds Cover Page Complete 071020245 Approved.pdf`, Appendix A,
"OCCUPATION TITLE: Esthetician") line by line:

- Term paragraph: *"Competency Based (20 Competencies), supplemented by the minimum
  required 300 hours of related instruction."*
- Work Process Schedule lists lettered competencies **A–T (20)**.
- Wage schedule: mentor $9.25, start $7.50, $8.50 at completion of 10 competencies,
  $9.25 at completion of 20. Probation 500h, ratio 1:1.
- `lib/compliance/appendix-a-standards.ts` (competencyCount 20) is **correct**.

The "8" appears to come from the pre-signature June 26, 2025 packet, whose
esthetician schedule used 8 broad headings (A–H). The signed July 10, 2025 standard
supersedes it. Accordingly: **the program page's competency count was NOT changed to
8** — 20 is right — and this course is mapped to competencies A–T. The only program
page fix made is a real one (see below).

## Duration arithmetic (proof: exactly 300h)

| Module (RTI subject) | Lesson minutes | Total |
|---|---|---|
| Esthetics History & Professional Ethics | 180 + 180 + 120 + 120 | 600 min = 10h |
| Anatomy, Physiology & Skin Disorders | 420 + 420 + 330 + 360 + 360 + 330 + 390 + 360 + 330 + 300 | 3600 min = 60h |
| Skin Types, Conditions & Product Selection | 360 + 360 + 330 + 330 + 360 + 330 + 330 + 300 + 300 + 300 + 300 | 3600 min = 60h |
| Facial Techniques & Equipment Usage | 350 + 350 + 350 + 350 + 350 + 350 + 300 | 2400 min = 40h |
| Methods & Safety | 350 + 350 + 350 + 350 + 350 + 350 + 300 | 2400 min = 40h |
| Makeup Fundamentals | 410 + 410 + 410 + 330 + 330 + 330 + 360 + 360 + 360 + 300 | 3600 min = 60h |
| State Laws & Licensing Requirements | 180 + 180 + 120 + 120 | 600 min = 10h |
| Retailing, Client Care & Business Practices | 180 + 180 + 120 + 120 | 600 min = 10h |
| State Licensing Exam Preparation | 180 + 180 + 60 + 180 | 600 min = 10h |
| **Total** | | **18,000 min = 300h exactly** |

The RTI outline above matches BOTH the signed July 10, 2025 Appendix A and
`lib/compliance/appendix-a-standards.ts` — no disagreement on subjects or hours.
61 lessons total: 51 teaching/simulation lessons + 9 module checkpoints + 1 final
exam, all published in the new course from lesson 1 (curing the old course's
unpublished lessons 1–8 and its all-null durations).

## Lesson → standard mapping

- History & Ethics (10h) → professional foundations; competency P.
- Anatomy, Physiology & Skin Disorders (60h) → I; supports C, F, H, L. Built in
  full per the work order: cells/tissues, skin histology in depth (five strata,
  acid mantle pH 4.5–5.5, barrier lipids, turnover 28→45 days), glands/hair,
  bones and muscles of face & neck, nerves (trigeminal/facial) and circulation/
  lymph, endocrine and system influences, skin disorders I–II (acne grading,
  rosacea, pigmentation, ABCDE referral), nutrition/lifestyle scope.
- Skin Types, Conditions & Product Selection (60h) → D, I, J. Fitzpatrick I–VI,
  analysis method (mag lamp, Wood's lamp), consultation/contraindication
  screening, cosmetic chemistry (pH math, AHA/BHA, INCI), product selection,
  home-care teach-back (K, N, O), actives, case practicum, seasonal planning.
- Facial Techniques & Equipment Usage (40h) → C, E, F, Q. Full facial sequence,
  steaming/exfoliation/conservative extraction, massage movements, masks and
  electrical modalities, plus 2 of the 3 simulations.
- Methods & Safety (40h) → A, B, D (hair removal), F/H safety. Microbiology and
  chain of infection, cleaning/disinfection/sterilization, OSHA bloodborne
  pathogens and exposure plan, waxing/tweezing/dermaplaning boundaries, peel
  simulation, chemical/SDS safety.
- Makeup Fundamentals (60h) → J, M, S. Color theory, complexion, eyes/brows/
  lashes incl. tint readiness (T), contour/lips, occasions, teaching + ethical
  retail, tools/hygiene, diverse clients, natural/airbrush/specialty.
- State Laws & Licensing (10h) → Indiana PLA/board pathway, scope and facility
  rules (820 IAC), records/renewal/discipline.
- Retailing, Client Care & Business (10h) → H, R, S. Spa operations math,
  records and ethical transactions, client care and career building.
- Exam Preparation (10h) → strategy, guided review, checkpoint, final exam.

Every signed competency A–T is taught: A/B (Methods & Safety lessons 1–3, room
sim), C (Facial 1, 3), D (Skin 6), E (Facial 3), F (Facial 1, 5), G (Methods &
Safety 4), H (peel sim), I (Skin 2), J (Skin 1, Makeup 1), K/N/O (Skin 7),
L (Anatomy 7–8, Skin 2–3), M (Makeup 6), P (History 3), Q (Facial 4),
R (Business 2, Law 3), S (Makeup 6, Business 2), T (Makeup 3).

## Simulation lessons (exactly 3)

1. `esthetician-facial-06-room-lab-sim` — scenario-sim / `esthetician-treatment-room-lab` (existing)
2. `esthetician-safety-05-peel-sim` — scenario-sim / `esthetician-peel-protocol-lab` (NEW — integrator registers)
3. `esthetician-facial-02-station-3d-sim` — beauty-station-3d / `esthetician-station-3d` (NEW 3D — integrator builds)

Each carries full teaching content, ≥5 key terms, and a ≥5-question quiz.

## Dedupe evidence

- Workbook: 61 sections (one per lesson, same order, pdfPage 1–61 sequential).
  183 prompts (explain + practice + scenario): **183 unique of 183**. 61
  checklists: **61 unique**. Every section's teaching text ≥600 characters.
  This cures the old workbook's gap (applied practice covered only lessons 1–8):
  every v2 lesson has its own section.
- Lessons: 61 unique `contentHtml` bodies of 61 (no duplicates). Every teaching/
  simulation lesson ≥2,500 characters, ≥5 key terms, ≥5 quiz questions with
  mixed recall/scenario/calculation types and rotated answer positions (curing
  the old course's fixed template quiz with `correctAnswer: 0` throughout).
- Checkpoints: one per module, ≥10 questions each, drawn from that module.
- Final exam: 48 questions, sampled per module roughly proportional to hours —
  History 2, Anatomy 9, Skin Types 9, Facial 6, Methods & Safety 6, Makeup 10,
  Law 2, Business 2, Exam Prep 2 — with **0 questions reused verbatim** from
  lesson quizzes (verified programmatically).

## Program page fix (data/programs/esthetician-apprenticeship.ts)

- Competency count: **unchanged at 20** (signed standard confirms 20; see
  Correction above). Prices/funding untouched.
- `hoursBreakdown.examPrep`: 0 → 10 and `onlineInstruction`: 300 → 290, so the
  breakdown sums to the registered 300h and reflects the signed outline's
  10-hour State Licensing Exam Preparation subject (previously the page claimed
  300h online with zero exam prep, contradicting the outline).
- Left as-is and flagged: `durationWeeks: 0` — the signed standard is
  competency-based and states no week count, so no figure was invented.

## Shared-file changes needed (integrator)

- Register the new scenario simulation `esthetician-peel-protocol-lab`
  (scenario-sim) in `lib/lms/simulations/index.ts` / registry.
- Build and register the new 3D simulation `esthetician-station-3d`
  (beauty-station-3d; targets: T-zone, draping, magnifying lamp, product).
- `esthetician-treatment-room-lab` already exists; no change needed.
- No changes requested to `lib/compliance/appendix-a-standards.ts` — it matches
  the signed standard (20 competencies, 300h, wage steps at 10/20).

## Assumptions / not verified

- The apply script was NOT run (dry-run default; not executed against
  production in this build). Its table/column usage follows the repo's
  migrations for `courses`, `course_modules`, `course_lessons`,
  `course_versions`, `course_version_modules`, `course_version_lessons`,
  `digital_workbooks`, and `digital_workbook_sections`; the integrator should
  dry-run it first in the target environment.
- Workbook sections carry their teaching text inside the section `prompts`
  JSON (`prompts.teaching`) because `digital_workbook_sections` has no
  teaching column in the current schema; the apply script writes it there.
- Indiana licensing specifics are taught as structure-plus-verification
  (PLA / IC 25-8 / 820 IAC) rather than fixed figures, so the law module
  cannot silently age out; no current-figure verification was performed
  against the live PLA site in this build.
- Forward-dated Indiana scope references in the old course (e.g. "effective
  July 2026") were NOT carried forward as fact; the v2 law lesson teaches
  students to verify current rule before adopting any service.
