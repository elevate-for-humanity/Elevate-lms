/**
 * lib/curriculum/blueprints/nha-billing-coding.ts
 *
 * Blueprint for the Medical Billing & Coding program, aligned to the NHA
 * Certified Billing and Coding Specialist (CBCS) exam domains: the revenue
 * cycle end to end; payer types and eligibility/benefits verification;
 * medical terminology and anatomy for coders; ICD-10-CM conventions and
 * guidelines; CPT (E/M, surgery, radiology, pathology/lab, medicine) and
 * modifiers; HCPCS Level II; CMS-1500 / UB-04 and electronic claims; prior
 * authorization and referrals; HIPAA and fraud-and-abuse compliance;
 * reimbursement, denials management, and appeals; simulated practice labs
 * in every module; and a final mock CBCS exam.
 *
 * Built and published in production 2027-01-02 (course id
 * 060f47a8-6faf-592e-b0d9-884e464564e3, 11 modules, 43 lessons).
 * Content is authored in course_lessons; this file is the module/lesson map.
 */

import type { CredentialBlueprint } from './types';

export const nhaBillingCodingBlueprint: CredentialBlueprint = {
  id: 'nha-billing-coding-v1',
  version: '1.0.0',
  credentialSlug: 'cbcs',
  credentialTitle: 'Certified Billing and Coding Specialist (CBCS)',
  credentialCode: 'CBCS',
  state: 'federal',
  programSlug: 'nha-billing-coding',
  status: 'published',
  targetRole: 'Medical Billing and Coding Specialist',
  sourceAuthority: 'NHA Certified Billing and Coding Specialist (CBCS) exam content domains',
  expectedModuleCount: 11,
  expectedLessonCount: 43,

  generationRules: {
    allowRemediation: true,
    allowExpansionLessons: false,
    maxTotalLessons: 48,
    requiresFinalExam: true,
    requiresUniversalReview: true,
    generatorMode: 'fixed',
    minModules: 11,
    maxModules: 11,
    requireCheckpointPerModule: true,
    requireFinalExam: true,
    passingScore: 80,
  },

  assessmentRules: [
    {
      assessmentType: 'module',
      scope: 'all',
      minQuestions: 5,
      maxQuestions: 5,
      passingThreshold: 0.8,
    },
    {
      assessmentType: 'final',
      scope: 'cbcs-mock-exam',
      minQuestions: 24,
      maxQuestions: 24,
      passingThreshold: 0.8,
    },
  ],

  finalExam: {
    questionCount: 24,
    passingScore: 80,
  },

  certificationPathway: {
    certificationBodyId: 'nha',
    certificationName: 'Certified Billing and Coding Specialist (CBCS)',
    examCode: 'CBCS',
  },

  modules: [
    {
      slug: "revenue-cycle",
      title: "Module 1: The Revenue Cycle End to End",
      description: "How money moves through a healthcare practice: scheduling, registration, charge capture, coding, claims, payment posting, and follow-up.",
      orderIndex: 1,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      domainKey: "revenue-cycle",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "revenue-cycle-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "rc-overview", title: "The Revenue Cycle: Front, Middle, and Back End", order: 1, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Explain the three phases of the revenue cycle and the job of each phase", "Trace a patient encounter from scheduling to zero balance", "Identify where revenue is lost when a step is skipped or done late"] },
      { slug: "rc-registration-charges", title: "Registration, Documentation, and Charge Capture", order: 2, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Perform a complete registration that captures every data element a claim needs", "Explain how clinical documentation supports code assignment", "Demonstrate charge capture using an encounter form / superbill workflow"] },
      { slug: "rc-claims-to-payment", title: "From Coded Encounter to Paid Claim", order: 3, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Sequence the steps between code assignment and payment posting", "Explain the role of the claim scrubber and clearinghouse edits", "State typical timely-filing limits and why they matter"] },
      { slug: "rc-checkpoint", title: "Module 1 Checkpoint", order: 4, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of the revenue cycle phases, charge capture, and claim submission", "Apply the rules of Module 1: The Revenue Cycle End to End accurately in a simulated billing or coding task", "Apply the rules of Module 1: The Revenue Cycle End to End accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "payers-eligibility",
      title: "Module 2: Payer Types, Eligibility, and Benefits Verification",
      description: "Commercial insurance, Medicare, Medicaid, TRICARE, and workers' compensation \u2014 plus verifying eligibility, deductibles, and coverage before service.",
      orderIndex: 2,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      domainKey: "payers-eligibility",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "payers-eligibility-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "payer-types", title: "Healthcare Payer Types: Commercial, HMO, PPO, and Government Programs", order: 5, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Distinguish commercial, HMO, PPO, POS, and high-deductible plans", "Explain how plan type changes referral, authorization, and out-of-network rules", "Identify the payer from an insurance card"] },
      { slug: "government-payers", title: "Medicare, Medicaid, TRICARE, and Workers' Compensation", order: 6, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Compare Medicare Parts A, B, C, and D and state what each covers", "Explain Medicaid's state-administered structure and eligibility checks", "Describe TRICARE and workers' compensation billing differences from commercial claims"] },
      { slug: "eligibility-verification", title: "Eligibility and Benefits Verification in Practice", order: 7, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Perform a complete eligibility check using the 270/271 transaction, payer portal, or phone", "Record deductible met, copay, coinsurance, and authorization requirements in the chart", "Act on inactive coverage, COB conflicts, and benefit exclusions before the visit"] },
      { slug: "payers-checkpoint", title: "Module 2 Checkpoint", order: 8, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of payer types, government programs, and eligibility verification", "Apply the rules of Module 2: Payer Types, Eligibility, and Benefits Verification accurately in a simulated billing or coding task", "Apply the rules of Module 2: Payer Types, Eligibility, and Benefits Verification accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "terminology-anatomy",
      title: "Module 3: Medical Terminology and Anatomy for Coders",
      description: "Word parts, body systems, and disease language a coder must read fluently to assign accurate diagnosis codes.",
      orderIndex: 3,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      domainKey: "terminology-anatomy",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "terminology-anatomy-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "word-parts", title: "Building Medical Terms: Prefixes, Roots, and Suffixes", order: 9, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Break any medical term into prefix, root, and suffix and state its meaning", "Use combining vowels and forms correctly when decoding terms", "Translate common operative and diagnostic terms found in provider notes"] },
      { slug: "body-systems-1", title: "Body Systems I: Cardiovascular, Respiratory, Digestive, and Urinary", order: 10, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Name the major organs and functions of the cardiovascular, respiratory, digestive, and urinary systems", "Decode common diagnoses in each system, including hypertension, COPD, GERD, and CKD", "Match system-specific procedures to the correct coding chapters"] },
      { slug: "body-systems-2", title: "Body Systems II: Nervous, Musculoskeletal, Endocrine, Integumentary, and Blood", order: 11, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Name the major structures and functions of the nervous, musculoskeletal, endocrine, and integumentary systems", "Decode common diagnoses including diabetes, fractures, stroke, and pressure ulcers", "Explain why diabetes combination coding requires attention to complications"] },
      { slug: "terminology-checkpoint", title: "Module 3 Checkpoint", order: 12, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of word parts and body-system terminology used in coding", "Apply the rules of Module 3: Medical Terminology and Anatomy for Coders accurately in a simulated billing or coding task", "Apply the rules of Module 3: Medical Terminology and Anatomy for Coders accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "icd10cm",
      title: "Module 4: ICD-10-CM Coding Conventions and Guidelines",
      description: "The diagnosis code set: structure, conventions, official guidelines, and chapter-specific rules applied to real documentation.",
      orderIndex: 4,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "icd10cm",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "icd10cm-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "icd-structure", title: "ICD-10-CM Structure, Conventions, and the Coding Process", order: 13, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Describe the structure of an ICD-10-CM code and the role of 4th\u20137th characters", "Apply conventions: NEC, NOS, excludes notes, 'code first,' and placeholder X", "Follow the two-step process: Alphabetic Index first, then verify in the Tabular List"] },
      { slug: "icd-guidelines", title: "Official Guidelines: Sequencing, Signs, and Uncertain Diagnoses", order: 14, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Sequence the principal/first-listed diagnosis correctly in inpatient and outpatient settings", "Apply outpatient rules for uncertain diagnoses ('probable,' 'suspected')", "Code signs and symptoms correctly when no definitive diagnosis is established"] },
      { slug: "icd-lab", title: "Coding Lab: ICD-10-CM Case Studies", order: 15, lessonType: "lab", durationMinutes: 60, learningObjectives: ["Assign accurate ICD-10-CM codes to multi-condition case studies", "Justify sequencing decisions in writing", "Identify documentation gaps that require a provider query"] },
      { slug: "icd-checkpoint", title: "Module 4 Checkpoint", order: 16, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of ICD-10-CM conventions, guidelines, and sequencing", "Apply the rules of Module 4: ICD-10-CM Coding Conventions and Guidelines accurately in a simulated billing or coding task", "Apply the rules of Module 4: ICD-10-CM Coding Conventions and Guidelines accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "cpt-em-modifiers",
      title: "Module 5: CPT Coding \u2014 Evaluation & Management and Modifiers",
      description: "CPT structure, E/M visit coding by medical decision-making or time, and the modifiers that change payment.",
      orderIndex: 5,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      domainKey: "cpt-em-modifiers",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "cpt-em-modifiers-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "cpt-structure", title: "CPT Structure and Coding Rules", order: 17, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Describe the six CPT sections and the three code categories", "Apply CPT symbols and guidelines: add-on codes, bundled services, and unlisted codes", "Distinguish Category I, II, and III codes and their purposes"] },
      { slug: "em-coding", title: "Evaluation and Management (E/M) Coding", order: 18, lessonType: "lesson", durationMinutes: 55, learningObjectives: ["Select an office-visit E/M level using medical decision-making (MDM) or total time", "Apply the three MDM elements: problems addressed, data reviewed, and risk", "Distinguish new vs established patient and the visit categories"] },
      { slug: "modifiers", title: "CPT and HCPCS Modifiers That Change Payment", order: 19, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Apply common modifiers: 25, 59, 26, TC, LT/RT, 51, 52, 53, 76, 77, 95", "Explain how modifiers affect payment and denial risk", "Use the XS/XU/XP/XE subset for distinct procedural services when documentation supports them"] },
      { slug: "em-checkpoint", title: "Module 5 Checkpoint", order: 20, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of CPT structure, E/M leveling, and modifiers", "Apply the rules of Module 5: CPT Coding \u2014 Evaluation & Management and Modifiers accurately in a simulated billing or coding task", "Apply the rules of Module 5: CPT Coding \u2014 Evaluation & Management and Modifiers accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "cpt-sections-hcpcs",
      title: "Module 6: CPT Sections \u2014 Surgery, Radiology, Pathology/Lab, Medicine \u2014 and HCPCS Level II",
      description: "Section-by-section CPT coding rules, global surgical packages, and the HCPCS Level II codes for supplies, drugs, and services CPT does not cover.",
      orderIndex: 6,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "cpt-sections-hcpcs",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "cpt-sections-hcpcs-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "surgery-radiology", title: "Surgery and Radiology Coding Essentials", order: 21, lessonType: "lesson", durationMinutes: 55, learningObjectives: ["Explain the global surgical package and what it includes", "Code radiology with correct supervision-and-interpretation and component rules", "Apply laterality and multiple-procedure rules in surgery coding"] },
      { slug: "pathlab-medicine", title: "Pathology/Laboratory and Medicine Section Coding", order: 22, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Code laboratory panels correctly and explain when individual tests replace a panel", "Distinguish screening vs diagnostic testing for medical-necessity purposes", "Apply Medicine-section rules for injections, immunizations, and dialysis-related services"] },
      { slug: "hcpcs-lab", title: "HCPCS Level II and Coding Lab: Multi-Section Cases", order: 23, lessonType: "lab", durationMinutes: 60, learningObjectives: ["Assign HCPCS Level II codes for supplies, DME, drugs, and ambulance services", "Explain J-codes and drug unit calculation", "Work multi-section case studies combining CPT and HCPCS"] },
      { slug: "sections-checkpoint", title: "Module 6 Checkpoint", order: 24, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of surgery, radiology, lab, medicine, and HCPCS coding rules", "Apply the rules of Module 6: CPT Sections \u2014 Surgery, Radiology, Pathology/Lab, Medicine \u2014 and HCPCS Level II accurately in a simulated billing or coding task", "Apply the rules of Module 6: CPT Sections \u2014 Surgery, Radiology, Pathology/Lab, Medicine \u2014 and HCPCS Level II accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "claims",
      title: "Module 7: Claims \u2014 CMS-1500, UB-04, Electronic Submission, and Clearinghouses",
      description: "Building accurate professional and institutional claims, field by field, and managing electronic submission and rejections.",
      orderIndex: 7,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "claims",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "claims-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "cms1500", title: "The CMS-1500 Claim Form, Field by Field", order: 25, lessonType: "lesson", durationMinutes: 55, learningObjectives: ["Complete the key CMS-1500 blocks: insured/patient data, diagnosis pointers, service lines, and provider identifiers", "Explain diagnosis pointers and how they link diagnoses to service lines", "Identify the NPI, taxonomy, and rendering vs billing provider fields"] },
      { slug: "ub04-institutional", title: "Institutional Claims: The UB-04 and Revenue Codes", order: 26, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Distinguish institutional (837I/UB-04) from professional (837P/CMS-1500) claims", "Apply revenue codes, type of bill, and occurrence/value codes", "Explain how DRG and outpatient APC payment differ from fee-for-service line payment"] },
      { slug: "electronic-claims-lab", title: "Electronic Claims, Clearinghouses, and Rejection Management \u2014 Lab", order: 27, lessonType: "lab", durationMinutes: 60, learningObjectives: ["Trace an 837 claim through clearinghouse edits to payer adjudication", "Work acknowledgment, rejection (277CA), and remittance (835) reports", "Correct and resubmit rejected claims within filing deadlines"] },
      { slug: "claims-checkpoint", title: "Module 7 Checkpoint", order: 28, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of CMS-1500, UB-04, and electronic claim workflows", "Apply the rules of Module 7: Claims \u2014 CMS-1500, UB-04, Electronic Submission, and Clearinghouses accurately in a simulated billing or coding task", "Apply the rules of Module 7: Claims \u2014 CMS-1500, UB-04, Electronic Submission, and Clearinghouses accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "prior-auth",
      title: "Module 8: Prior Authorization, Referrals, and Medical Necessity",
      description: "Getting services approved before they are performed: authorization workflows, referrals, clinical documentation, and retro-authorization limits.",
      orderIndex: 8,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "prior-auth",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "prior-auth-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "auth-workflow", title: "The Prior Authorization Workflow", order: 29, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Run a complete prior-authorization request: identify requirement, gather clinicals, submit, and track", "State typical payer response timeframes and the difference between standard and expedited requests", "Document authorization numbers and validity windows in the record"] },
      { slug: "referrals-necessity", title: "Referrals, Medical Necessity, and ABNs", order: 30, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Distinguish referrals from authorizations and state when each is required", "Explain medical necessity criteria payers apply (LCDs/NCDs for Medicare)", "Complete an Advance Beneficiary Notice (ABN) correctly and state when a service may be billed to a Medicare patient"] },
      { slug: "auth-lab", title: "Authorization Lab: Denied Before It Happens", order: 31, lessonType: "lab", durationMinutes: 55, learningObjectives: ["Diagnose authorization failures in realistic scenarios", "Draft a complete authorization request packet", "Decide when an ABN is required and complete one from case facts"] },
      { slug: "auth-checkpoint", title: "Module 8 Checkpoint", order: 32, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of authorization, referral, and ABN rules", "Apply the rules of Module 8: Prior Authorization, Referrals, and Medical Necessity accurately in a simulated billing or coding task", "Apply the rules of Module 8: Prior Authorization, Referrals, and Medical Necessity accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "compliance",
      title: "Module 9: Compliance \u2014 HIPAA, Fraud & Abuse, and Coding Ethics",
      description: "The legal frame of the profession: HIPAA privacy and security, the False Claims Act, Stark and Anti-Kickback laws, and ethical coding practice.",
      orderIndex: 9,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: false,
      isCritical: true,
      domainKey: "compliance",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "compliance-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "hipaa", title: "HIPAA Privacy, Security, and the Biller's Duties", order: 33, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["State the HIPAA Privacy and Security Rule safeguards a billing office applies daily", "Apply the minimum-necessary standard and patient rights (access, amendment, accounting of disclosures)", "Describe breach notification duties and penalties for violations"] },
      { slug: "fraud-abuse", title: "Fraud & Abuse: False Claims Act, Stark, Anti-Kickback, and OIG Oversight", order: 34, lessonType: "lesson", durationMinutes: 55, learningObjectives: ["Distinguish fraud, waste, and abuse with billing examples of each", "Explain the False Claims Act, its qui tam provision, and treble-damages exposure", "State the core prohibitions of the Stark Law and the Anti-Kickback Statute"] },
      { slug: "coding-ethics", title: "Coding Ethics and Professional Standards", order: 35, lessonType: "lesson", durationMinutes: 45, learningObjectives: ["Apply the AAPC/AHIMA ethical standards to daily coding decisions", "Resolve common ethical dilemmas: pressure to upcode, copying documentation, and code-first habits", "Explain the coder's duty when documentation and codes conflict"] },
      { slug: "compliance-checkpoint", title: "Module 9 Checkpoint", order: 36, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of HIPAA, fraud-and-abuse law, and coding ethics", "Apply the rules of Module 9: Compliance \u2014 HIPAA, Fraud & Abuse, and Coding Ethics accurately in a simulated billing or coding task", "Apply the rules of Module 9: Compliance \u2014 HIPAA, Fraud & Abuse, and Coding Ethics accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "reimbursement-denials",
      title: "Module 10: Reimbursement \u2014 Reading EOBs/ERAs, Denials Management, and Appeals",
      description: "Posting payments accurately, reading remittance documents, classifying denials by CARC/RARC, and winning appeals.",
      orderIndex: 10,
      minLessons: 4,
      maxLessons: 4,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "reimbursement-denials",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 3 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "reimbursement-denials-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "eob-era", title: "Reading an EOB and ERA: Allowed Amounts, Adjustments, and Patient Responsibility", order: 37, lessonType: "lesson", durationMinutes: 50, learningObjectives: ["Read an EOB/ERA line by line: billed, allowed, paid, adjusted, and patient responsibility", "Apply contractual adjustments vs patient-responsibility amounts correctly in posting", "Explain common group codes: CO, PR, OA, PI"] },
      { slug: "denials", title: "Denials Management: Classification, Root Causes, and Prevention", order: 38, lessonType: "lesson", durationMinutes: 55, learningObjectives: ["Classify denials by category: eligibility, authorization, coding, medical necessity, filing, and bundling", "Use CARC codes to assign each denial a work path and owner", "Build a prevention loop that turns denial data into front-end fixes"] },
      { slug: "appeals-lab", title: "Appeals Lab: Writing Appeals That Win", order: 39, lessonType: "lab", durationMinutes: 60, learningObjectives: ["Draft a complete appeal letter citing documentation, guidelines, and contract terms", "Assemble appeal packets: claim, remittance, records, and supporting references", "Track appeals through levels (reconsideration, second-level, external review)"] },
      { slug: "denials-checkpoint", title: "Module 10 Checkpoint", order: 40, lessonType: "checkpoint", durationMinutes: 30, learningObjectives: ["Demonstrate mastery of remittance reading, denial classification, and appeal strategy", "Apply the rules of Module 10: Reimbursement \u2014 Reading EOBs/ERAs, Denials Management, and Appeals accurately in a simulated billing or coding task", "Apply the rules of Module 10: Reimbursement \u2014 Reading EOBs/ERAs, Denials Management, and Appeals accurately in a simulated billing or coding task"] },
      ],
    },
    {
      slug: "capstone-career",
      title: "Module 11: Practice Lab, Mock CBCS Exam, and Your Career",
      description: "Full-cycle simulated practice, the mock Certified Billing and Coding Specialist exam, and the steps to certification and employment.",
      orderIndex: 11,
      minLessons: 3,
      maxLessons: 3,
      quizRequired: true,
      practicalRequired: true,
      isCritical: true,
      domainKey: "capstone-career",
      requiredLessonTypes: [
        { lessonType: 'lesson', requiredCount: 2 },
        { lessonType: 'checkpoint', requiredCount: 1 },
      ],
      competencies: [
        { competencyKey: "capstone-career-mastery", isCritical: true, minimumTouchpoints: 2 },
      ],
      lessons: [
      { slug: "full-cycle-lab", title: "Practice Lab: The Full Revenue Cycle in One Case File", order: 41, lessonType: "lab", durationMinutes: 75, learningObjectives: ["Process one patient case through registration, verification, coding, claim, posting, and denial appeal", "Produce a complete, auditable case file", "Self-score your work against the answer rubric"] },
      { slug: "mock-cbcs-exam", title: "Mock CBCS Exam", order: 42, lessonType: "exam", durationMinutes: 90, learningObjectives: ["Demonstrate integrated mastery of all CBCS domains under exam conditions", "Apply the rules of Module 11: Practice Lab, Mock CBCS Exam, and Your Career accurately in a simulated billing or coding task", "Apply the rules of Module 11: Practice Lab, Mock CBCS Exam, and Your Career accurately in a simulated billing or coding task"] },
      { slug: "career-next-steps", title: "Certification and Career Next Steps", order: 43, lessonType: "lesson", durationMinutes: 40, learningObjectives: ["State the steps to sit for the NHA CBCS exam and maintain the credential", "Prepare a job-search plan for billing and coding roles", "Plan continuing education and specialty growth (CPC, CCS, and beyond)"] },
      ],
    },
  ],
};
