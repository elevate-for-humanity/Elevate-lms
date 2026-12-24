# Barber Apprenticeship v2 — Package Notes (build evidence)

Built 2026-12-24 per `scripts/course-builder/v2/SPEC.md`. New course slug
`barber-apprenticeship-v2-20261224`, for new enrollments only. The old courses
(`barber-apprenticeship`, `barber-apprenticeship-complete-20261013`) are not
touched by this package or by `scripts/apply-barber-v2.ts` (dry-run default;
the apply script only freezes the old course as a published v1 snapshot if it
has none, then inserts everything new).

## ⚠️ Correction to the review — the signed standard (read this first)

The work-order review (`review-barber.md` §3) stated that the signed Barber
Appendix A lists **9 competencies (A–I)** with wage steps at **4 and 9**
completed competencies, and that `lib/compliance/appendix-a-standards.ts`
(14 competencies, steps at 7/14) contradicts the signed document. **That
finding is itself wrong.** Verified line by line from the signed document:

- **Source:** `2Exclusive LLC Rev Stds Cover Page Complete 071020245
  Approved.pdf` — the July 10, 2025 Revised Standards, digitally signed by
  Tiffanie L. Clawson, Michigan/Indiana State Director, Office of
  Apprenticeship, on 2025-07-10 (Registration 2025-IN-132301; Revision Date
  July 10, 2025; "Revision For: Add 0030CB, 2089CB, 2090CB"). Barber
  Appendix A, pp. A-2–A-6.
- **Signed term (p. A-2):** "Competency Based (**14 Competencies**),
  supplemented by the minimum required 260 hours of related instruction."
- **Signed wage schedule (p. A-2):** mentor rate $10.00; Starting Pay $8.00;
  "1st Completion of **7** Competencies = $9.00"; "2nd Completion of
  **7** Competencies = $9.50." Ratio 1:1; probationary period 500 hours.
- **Signed work processes (pp. A-3–A-5):** A. Cut and trim hair (clippers,
  combs, blow driers, scissors) · B. Shape and trim beards and moustaches ·
  C. Apply lather and shave beards or neck and temple contours · *Apply
  protective coverings to objects or surfaces near work areas* (unlettered
  heading) · D. Clean and sterilize scissors, combs, clippers and other
  instruments · E. Question patrons regarding desired services and haircut
  styles · F. Clean work stations and sweep floors · G. Record services on
  cashiers tickets or receive payment · H. Clerical/administrative duties ·
  I. Supervise service workers (text repeats H's description in the signed
  PDF — a defect in the source document, noted, not ours to fix) ·
  J. Stay informed of latest styles and hair care techniques · K. Order
  supplies · L. Recommend and sell lotions, tonics or other cosmetic
  supplies · M. Keep card files on clientele (work done, products used,
  fees charged). Count: A–M (13 lettered) + protective coverings = **14**.
- **Conclusion:** `lib/compliance/appendix-a-standards.ts` matches the signed
  standard **exactly** (competencyCount 14; milestones at 7 → $9.00 and
  14 → $9.50). It was NOT edited (it is also on the SPEC's do-not-edit list).
- **Where "9 competencies / steps at 4 and 5" came from:** the unsigned
  pre-signature packet `2Exclusive llc-2_Rev_Occ-Add_2025-06-26.pdf`
  (signature lines blank; Revision Date June 25, 2025), whose Barber
  Appendix A groups the work into 9 thematic competencies (A Sanitation,
  B Consultation, C Hair Cutting, D Shampooing/Conditioning/Scalp Massage,
  E Shaving/Beard, F Hair Styling, G Chemical Services, H Hair & Scalp
  Analysis, I Salon Management & State Law) with steps at 4 ($9.00) and
  5 more ($9.50). The review cited this packet (its own header says
  `2025-06-26.pdf, pp. A-2–A-4`) as if it were the signed standard. The
  packet was superseded by the signed July 10, 2025 revision.
- **Consequence for this build:** the course is built to the **signed 14**
  competencies and the **7/14** wage steps. Shampooing/scalp massage and
  hair styling are still taught in full — as RTI-subject lessons inside
  Hair & Scalp Theory (60 h) and Hair Cutting Theory (60 h), and because
  the signed occupation description itself reads "cutting, trimming,
  **shampooing, and styling** hair" — but they are **not** labelled signed
  competencies D/F anywhere in this package (in the signed list, D = clean
  and sterilize tools, F = clean work stations).

## Duration arithmetic (must equal 260 h exactly — it does)

| Module (RTI subject) | Lesson minutes | Sum | Subject hours |
|---|---|---|---|
| Barbering History & Professional Development | 160 + 160 + 160 + 120 | 600 | 10 ✓ |
| Anatomy, Physiology & Skin/Nail Disorders | 480 × 7 + 240 | 3,600 | 60 ✓ |
| Hair & Scalp Theory, Disorders & Treatments | 480 × 7 + 240 | 3,600 | 60 ✓ |
| Infection Control & Bloodborne Pathogens (OSHA) | 540 × 4 + 240 | 2,400 | 40 ✓ |
| Hair Cutting Theory, Tool Safety & Techniques | 480 × 7 + 240 | 3,600 | 60 ✓ |
| State Board Laws, Rules & Regulations | 160 + 160 + 160 + 120 | 600 | 10 ✓ |
| Business Practices | 160 + 160 + 160 + 120 | 600 | 10 ✓ |
| Licensing Exam Preparation | 160 + 140 + 120 + 180 (final exam) | 600 | 10 ✓ |
| **Total** | | **15,600 min** | **260 h exactly ✓** |

45 lessons total: 34 teaching lessons, 3 simulation lessons, 8 checkpoints
(one per module, 10 questions each), 1 final examination (48 questions).

## Lesson → standard mapping

RTI subjects map 1:1 to modules (table above). Signed-competency coverage
(every one of the 14 is taught):

| Signed competency | Where taught |
|---|---|
| A. Cut and trim hair | Cutting module lessons 01–04 + both cutting sims |
| B. Shape/trim beards & moustaches | `barber-cutting-05-shaving-beard-mustache` |
| C. Lather & shave | `barber-cutting-05-shaving-beard-mustache` (14 areas, 30° angle, grain mapping) |
| Protective coverings | `barber-hair-04` (wet draping), `barber-hair-07` (chemical draping/basing), infection module station practice |
| D. Clean & sterilize tools | `barber-infection-02-cleaning-disinfection-sterilization`, `barber-cutting-01-tools-tool-safety` |
| E. Question patrons (consultation) | `barber-history-02`, `barber-cutting-07-client-lab-consultation-cut` (sim) |
| F. Clean work stations & sweep floors | `barber-infection-02/04`, station-reset steps scored in both cutting sims |
| G. Record services / receive payment | `barber-business-01-pricing-payments-reconciliation` |
| H. Clerical / administrative | `barber-business-02-booking-records-retail` |
| I. Supervise service workers | `barber-law-03` (records/responsibility) + `barber-business-03` (ownership duties); the signed PDF's own text for I duplicates H — see correction note |
| J. Stay informed of styles/techniques | `barber-exam-02-practical-readiness-portfolio` (scheduled monthly technique study) |
| K. Order supplies | `barber-infection-02` (consumables) + `barber-business-02/03` (product economics); ordering arithmetic carried from the prior course's strongest lesson and expanded |
| L. Recommend & sell products | `barber-business-02-booking-records-retail` (needs-based retail) |
| M. Keep card files | `barber-cutting-07` (sim close), `barber-law-03`, `barber-business-02` |

Defects from the work order cured: prior builds totalled ~5.2 stated hours
(now 260 h in stated durations); shampooing/scalp massage and hair styling
had no lessons (now full procedure lessons `barber-hair-04` and
`barber-hair-05`); chemical services were taught only as "when to stop"
(now full technique with numbers — developer volumes and lift, relaxer
families and pH 12–14, strengths, ½-inch subsections, virgin vs retouch
application order, strand-test timing, neutralising to a white indicator
lather over typically 2–3 shampoos — in `barber-hair-06` and the
`barber-hair-07` simulation lesson); the old final assessment was 100%
recycled from its own quizzes (the v2 final examination is 48 freshly
authored questions, verified zero verbatim overlap with any lesson or
checkpoint quiz in this package); the duplicate-build problem is resolved
by supersession — v2 is the single course for new enrollments and the old
builds are frozen, not edited.

## Simulation lessons (exactly 3)

| Lesson | simulator | simId | Status |
|---|---|---|---|
| `barber-cutting-07-client-lab-consultation-cut` | scenario-sim | `barbering-client-lab` | Existing, already registered |
| `barber-hair-07-chemical-texture-lab` | scenario-sim | `barber-chemical-texture-lab` | **New — integrator registers it** (see below) |
| `barber-cutting-06-station-3d-fade-lab` | beauty-station-3d | `barber-station-3d` | **New — integrator builds it** (see below) |

Each carries full teaching content (≥2,500 characters), objectives, ≥5 key
terms and a 6-question quiz, per SPEC.

## Dedupe evidence

- Workbook: 45 sections (one per lesson, same order), 322 prompt strings
  in total (45 explain + 45 practice + 45 scenario + 187 checklist items) —
  **322 of 322 unique** (0 duplicates; the prior workbook recycled 3
  generic templates across 12 sections and duplicated whole prompt sets
  between sections — none of that text is reused here).
- Lessons: 45 of 45 `contentHtml` bodies unique (programmatically checked;
  no two lessons share a body). Quiz prompts are unique per lesson;
  checkpoints use freshly worded questions on module content.
- Final examination: 48 questions, **0 verbatim overlap** with any lesson
  or checkpoint question in this package (checked programmatically).
  Sampling by module: History 2, Anatomy 11, Hair/Scalp 11, Infection
  Control 7, Cutting 11, Law 2, Business 2, Exam Prep 2 (= 48), roughly
  proportional to module hours.
- Assessment volume: 36 teaching/sim lessons × 6 questions = 216, plus
  8 checkpoints × 10 = 80, plus the 48-question final = **344 questions**,
  all with 4 options, a marked answer and a rationale; scenario and
  calculation types are included throughout, not recall only.

## Program page fix

`data/programs/barber-apprenticeship.ts` — the Barber Apprentice career
entry previously described apprentice pay only as "Employer-set under the
applicable registered wage schedule." It now states the signed schedule
explicitly: **$8.00/hour at start, $9.00/hour after 7 verified
competencies, $9.50/hour after all 14 (mentor rate $10.00/hour)**. The
page's competency count and RTI hours derive from
`lib/compliance/appendix-a-standards.ts`, which matches the signed
standard (14 / 260 h), so no count correction was needed. No prices or
funding statements were changed. (Note: an earlier instruction claimed
this page stated "$9.00 at 4 competencies"; no such claim exists in the
file or in its data chain — everything wage-related flows from the
standards file at 7/14. The explicit schedule line was added so the page
shows the signed steps directly.)

## Shared-file changes needed (integrator applies — not edited here)

1. `lib/lms/simulations/index.ts` — register the new scenario simulation
   `barber-chemical-texture-lab` (scenario-sim) with a scenario config
   rehearsing the procedure taught in `barber-hair-07-chemical-texture-lab`:
   consultation/test verification, basing, ½-inch subsection application
   (virgin order mid-shaft → ends → scalp-zone-last; retouch = new growth
   only), smoothing, strand-test timing, rinse-to-clear, neutralising until
   the indicator lather stays white, plus the stop events (escalating
   burning, gummy strand, hidden prior-chemistry overlap).
2. `lib/simulations/registry.ts` (+ the beauty-station-3d runtime) — build
   and register the new 3D station `barber-station-3d`
   (simulator `beauty-station-3d`): mannequin-head fade/clipper work scored
   on the targets taught in `barber-cutting-06-station-3d-fade-lab` —
   crown whorl left its lying length, blend completed at the parietal
   ridge, nape shaped to its natural line, sideburns set to mid-ear and
   matched by cross-face sighting — plus line/shelf/hole defect rounds and
   a scored station reset.
3. No change needed to `lib/compliance/appendix-a-standards.ts` — it
   already matches the signed standard (see correction above).

## Apply-script note (prompts shape)

Production `digital_workbook_sections.prompts` is a jsonb **array of
exactly 3 strings** (schema constraint), while SPEC's `workbook.json`
format carries `{explain, checklist[], practice, scenario}`.
`scripts/apply-barber-v2.ts` therefore stores `[explain, practice,
scenario]` in the section row and appends the full object — teaching text
and checklist included — to the matching new lesson's `resources` as a
`workbook_instruction` entry, the pattern the existing barber workbook
already uses. Nothing is dropped; the checklist lives on the lesson
resource. `digital_workbooks.cover_image` is inserted as an empty string
(the column is NOT NULL and the package ships no cover art) and
`source_library_id` as `barber-v2-20261224` — the integrator may substitute
real values at apply time.

## Assumptions and unverified items (named plainly)

- Examination facts (100-question theory paper, 75 to pass; practical via
  the approved program route) are taken from the repo credential file
  `lib/course-builder/credentials/indiana-barber.yaml` as cited in the
  review; the lessons instruct students to verify current logistics with
  the PLA before applying. Not independently re-verified against the PLA
  for this build.
- Product figures taught as "typical/label-governed" (barbicide-type jar
  mix 2 fl oz per 32 fl oz with 10-minute contact, quats at 2 fl oz per
  gallon, ~1:10 bleach for blood spills) are the industry-standard values
  and every lesson subordinates them to the actual product label.
- The signed PDF's competency I text duplicates competency H's text in the
  source document itself; the course teaches supervision content under I
  per its heading. Flagged here; the sponsor may wish to raise it with the
  Registration Agency at the next revision.
- The apply script was not run (per instructions) — not even its dry-run
  against production. Its bare run is a no-database dry-run by design.
- No commit was made.
