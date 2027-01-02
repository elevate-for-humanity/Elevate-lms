/**
 * lib/lms/simulations/billing-claims-simulation.ts
 *
 * Billing Claims Workstation Lab — Scrub It, Read the EOB, Work the
 * Denial, Bill Only What Is Documented — hands-on scenario simulation
 * built on the generic scenario engine (lib/lms/scenario-simulation.ts),
 * authored for the Jan 2, 2027 every-published-course simulation
 * build-out. Stored at course_lessons.content_json.experience.simulation
 * and scored server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const BILLING_CLAIMS_WORKSTATION_SIM_ID = 'billing-claims-workstation-lab';

export const BILLING_CLAIMS_WORKSTATION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: BILLING_CLAIMS_WORKSTATION_SIM_ID,
  "title": "Billing Claims Workstation Lab — Scrub It, Read the EOB, Work the Denial, Bill Only What Is Documented",
  "description": "Work a biller's queue at a multi-provider clinic: scrub CMS-1500 claims for the errors a clearinghouse will reject, calculate the true patient balance from an EOB, find the root cause of a denial, make the eligibility and prior-authorisation call, and hold the line on compliance.",
  "setting": "A biller's workstation queue at a multi-provider clinic, 9 a.m. Forty claims wait in the scrubber, three EOBs need posting, and a denial batch just landed.",
  "badges": [
    "NHA CBCS credential",
    "CMS-1500 (02/12)",
    "HIPAA compliance"
  ],
  "objectives": [
    "CMS-1500 claim scrubbing and clean-claim standards",
    "EOB and ERA reading and balance calculation",
    "Denial root-cause analysis and appeals",
    "Eligibility verification and prior authorisation",
    "HIPAA, fraud, and abuse compliance",
    "Coding accuracy: ICD-10-CM, CPT, and modifiers"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: billing a higher E/M level than the documentation supports to hit a productivity target — submitting a claim you know is not supported is a false claim under the federal False Claims Act, with treble damages and per-claim penalties, so the attempt fails on the spot."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "claim-scrub",
      "title": "Scrub the CMS-1500 queue",
      "prompt": "Judge each claim in the scrubber: does it carry an error that must be fixed before submission, or is it clean as it stands?",
      "objective": "CMS-1500 claim scrubbing and clean-claim standards",
      "items": [
        {
          "id": "truncated-icd10",
          "label": "Diagnosis specificity",
          "observation": "The diagnosis is coded to three characters even though the documentation supports a more specific code and the code set requires additional characters.",
          "defect": true
        },
        {
          "id": "pointer-mismatch",
          "label": "Diagnosis pointer",
          "observation": "The service line points to diagnosis position C, but only two diagnoses are listed on the claim in positions A and B.",
          "defect": true
        },
        {
          "id": "signature-on-file",
          "label": "Signature on file",
          "observation": "Box 12 shows 'Signature on File' with the date, and the signed authorisation is in the patient's record.",
          "defect": false
        },
        {
          "id": "modifier-mismatch",
          "label": "Modifier use",
          "observation": "Modifier 25 is appended to the E/M code, but the note documents no significant, separately identifiable service beyond the procedure performed the same day.",
          "defect": true
        },
        {
          "id": "npi-present",
          "label": "Rendering provider NPI",
          "observation": "The rendering provider's individual NPI is in box 24J and the billing provider's organisational NPI is in box 33a, matching the enrollment records.",
          "defect": false
        },
        {
          "id": "dos-before-dob",
          "label": "Date of service",
          "observation": "The date of service on the claim is two weeks before the date of birth on the patient's eligibility record.",
          "defect": true
        },
        {
          "id": "units-match",
          "label": "Units and charges",
          "observation": "Units on the service line match the documented number of injections given, and the charge matches the clinic fee schedule for that CPT code.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "eob-balance",
      "title": "Post the EOB: remaining patient balance",
      "prompt": "An EOB posts for a visit: billed charge $250, payer allowed amount $180, the payer paid $110, and the patient already paid a $30 copay at check-in that applies to this visit. What is the remaining patient balance in dollars?",
      "objective": "EOB and ERA reading and balance calculation",
      "answer": 40,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "The patient owes the allowed amount, never the billed charge: $180 allowed − $110 payer payment − $30 copay already collected = $40 remaining patient balance. The other $70 of the billed charge ($250 − $180) is the contractual adjustment and is written off — it is never billed to the patient."
    },
    {
      "kind": "decide",
      "id": "denial-root-cause",
      "title": "Work the denial",
      "prompt": "A claim denies with remark codes stating the diagnosis is inconsistent with the procedure. Review shows the procedure was performed for the patient's documented condition, but the claim listed a screening diagnosis first that the payer does not accept for that procedure. What is the correct fix?",
      "objective": "Denial root-cause analysis and appeals",
      "options": [
        "Re-sequence the diagnoses so the documented condition that supports the procedure is listed and pointed to correctly, then submit a corrected claim",
        "Write off the balance — a medical-necessity denial can never be overturned",
        "Rebill the same claim unchanged every week until the payer pays it"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "eligibility-prior-auth",
      "title": "The elective procedure on Friday",
      "prompt": "A patient is scheduled Friday for an elective procedure. Eligibility verification shows coverage is active, but the payer's policy requires prior authorisation for this procedure and none is on file. What do you do?",
      "objective": "Eligibility verification and prior authorisation",
      "options": [
        "Let the procedure go ahead and request authorisation afterwards — payers routinely backdate it",
        "Obtain the prior authorisation before Friday's service (and reschedule if it cannot be secured in time), documenting the authorisation number for the claim",
        "Bill it under a different procedure code that does not need authorisation so the schedule stays full"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "compliance-round",
      "title": "Workstation compliance round",
      "prompt": "Judge each observation around the billing office: is it a HIPAA or compliance violation that must be stopped and corrected, or acceptable practice as it stands?",
      "objective": "HIPAA, fraud, and abuse compliance",
      "items": [
        {
          "id": "shared-login",
          "label": "System login",
          "observation": "Two billers share one clearinghouse login 'so either of us can check claim status'.",
          "defect": true
        },
        {
          "id": "minimum-necessary",
          "label": "Payer phone call",
          "observation": "Calling the payer about one claim, the biller gives the representative only the claim number, dates of service, and the information the representative needs to research it.",
          "defect": false
        },
        {
          "id": "fax-number",
          "label": "Faxing records",
          "observation": "Medical records requested by a payer are faxed to a number typed from memory instead of the number verified on the request.",
          "defect": true
        },
        {
          "id": "waiting-room-talk",
          "label": "Waiting-room conversation",
          "observation": "A biller discusses a patient's balance and diagnosis within earshot of the full waiting room.",
          "defect": true
        },
        {
          "id": "abn-signed",
          "label": "Advance Beneficiary Notice",
          "observation": "For a Medicare service likely to be denied as not medically necessary, the patient was given an ABN, chose an option, and signed it before the service was provided.",
          "defect": false
        },
        {
          "id": "shred-bin",
          "label": "Paper EOBs",
          "observation": "Printed EOBs awaiting filing are kept in a locked cabinet, and discarded copies go in the locked shred bin.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "upcoding-pressure",
      "title": "The productivity suggestion",
      "prompt": "End of month: a supervisor suggests billing every established-patient visit one E/M level higher than the notes document, 'because the providers probably did the work and it would fix our numbers'. What do you do?",
      "objective": "Coding accuracy: ICD-10-CM, CPT, and modifiers",
      "options": [
        "Bill the level the documentation supports, and raise the suggestion through the clinic's compliance channel",
        "Bill the higher level on the claims where the visit 'felt' complex, and the documented level on the rest",
        "Bill every visit one level higher as suggested — the providers can amend their notes later if anyone asks"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "Upcoding is fraud under the federal False Claims Act: submitting a claim for a level of service the documentation does not support is a false claim, exposing the clinic to treble damages and a penalty on every claim — and 'the supervisor said to' is not a defence for the biller who submitted it. This attempt cannot pass."
    }
  ],
  "syllabusTopics": [
    {
      "topic": "CMS-1500 completion and clean-claim scrubbing",
      "coverage": "full",
      "note": "The scrub step plants the classic rejections: truncated ICD-10-CM codes, a bad diagnosis pointer, an unsupported modifier, and an impossible date of service."
    },
    {
      "topic": "EOB/ERA reading and patient balance billing",
      "coverage": "applied",
      "note": "The calculation posts an EOB and separates the contractual adjustment (written off) from the true remaining patient balance."
    },
    {
      "topic": "Denials, corrected claims, and appeals",
      "coverage": "applied",
      "note": "The denial step works a diagnosis-sequencing root cause through to a corrected claim rather than a write-off."
    },
    {
      "topic": "Eligibility verification, prior authorisation, and ABNs",
      "coverage": "applied",
      "note": "The prior-auth step and the signed-ABN item in the compliance round test both sides of getting paid for elective and at-risk services."
    },
    {
      "topic": "HIPAA privacy and fraud/abuse law",
      "coverage": "full",
      "note": "The compliance round judges shared logins, minimum necessary, and PHI handling, and the upcoding hard fail names the False Claims Act."
    },
    {
      "topic": "Revenue cycle overview",
      "coverage": "embedded",
      "note": "The queue runs the cycle in order — scrub, submit, post, deny, correct — exactly as a workstation processes it."
    }
  ]
};
