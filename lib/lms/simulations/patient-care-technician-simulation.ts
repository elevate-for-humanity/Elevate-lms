/**
 * lib/lms/simulations/patient-care-technician-simulation.ts
 *
 * Care Round Lab — Report, Protect, and Stay in Scope — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PCT_CARE_ROUND_SIM_ID = 'pct-care-round-lab';

export const PCT_CARE_ROUND_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PCT_CARE_ROUND_SIM_ID,
  "title": "Care Round Lab — Report, Protect, and Stay in Scope",
  "description": "Work a PCT morning care round on a medical-surgical unit: judge a full set of vital signs, work intake and output, move a fall-risk patient safely, protect a patient at aspiration risk, and check specimen, catheter, and ostomy care.",
  "setting": "You are the patient care technician on a medical-surgical unit, 7 a.m. to 7 p.m., with four assigned patients, a nurse to report to, and a care round that starts now.",
  "badges": [
    "NHA CPCT/A",
    "Medical-surgical care",
    "Scenario lab"
  ],
  "objectives": [
    "Recognize and report abnormal vital signs immediately",
    "Measure and calculate intake and output accurately",
    "Prevent falls during mobility and transfers",
    "Protect patients from aspiration at meals",
    "Apply infection control and isolation precautions",
    "Stay inside PCT scope of practice"
  ],
  "instructions": [
    "Work each step in order and judge every inspection item on what you actually observe, not on what you hope it is.",
    "Report abnormal findings to the nurse with the measured numbers, the time, and the patient — impressions alone are not a report.",
    "One choice in this lab scores 0 outright: feeding a patient who is NPO after a failed swallow screen — the NPO order and aspiration risk rule means nothing by mouth until the nurse and speech therapy clear it, and breaking it can cause aspiration pneumonia or death."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "vital-signs-round",
      "title": "The 8 a.m. vital signs",
      "prompt": "You finish vital signs on Mr. Alvarez, admitted with pneumonia. Judge each reading: must it be reported to the nurse immediately, or is it within the expected range to record and continue the round?",
      "objective": "Recognize and report abnormal vital signs immediately",
      "items": [
        {
          "id": "spo2-88",
          "label": "Oxygen saturation 88% on room air",
          "observation": "Reading confirmed with a good waveform; the patient is breathing faster than at 6 a.m.",
          "defect": true
        },
        {
          "id": "temp-1018",
          "label": "Temperature 101.8°F oral",
          "observation": "Up from 99.4°F four hours ago.",
          "defect": true
        },
        {
          "id": "bp-118-76",
          "label": "Blood pressure 118/76 mmHg",
          "observation": "Matches this patient's readings from yesterday.",
          "defect": false
        },
        {
          "id": "pulse-74",
          "label": "Pulse 74 beats per minute, regular",
          "observation": "Radial pulse, full and regular for one full minute.",
          "defect": false
        },
        {
          "id": "resp-28",
          "label": "Respirations 28 per minute at rest",
          "observation": "Counted for a full minute while the patient sat quietly; he is using his neck muscles to breathe.",
          "defect": true
        },
        {
          "id": "glucose-58",
          "label": "Fingerstick glucose 58 mg/dL",
          "observation": "The patient, who has diabetes, is sweaty and a little shaky.",
          "defect": true
        },
        {
          "id": "pain-2",
          "label": "Pain 2 out of 10 at the IV site",
          "observation": "Mild soreness, unchanged since the IV was placed, no redness or swelling.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "isolation-precautions",
      "title": "The isolation door sign",
      "prompt": "Mrs. Chen's door carries a Contact Precautions sign for MRSA in a wound. You are entering to take vital signs and empty her urinary catheter bag. What do you do?",
      "objective": "Apply infection control and isolation precautions",
      "options": [
        "Gloves only — you will not touch the wound, so a gown is unnecessary",
        "Hand hygiene, then gown and gloves before entering; remove them inside the room and perform hand hygiene again on the way out, whether or not you touched the wound",
        "Skip precautions this once because the visit is short and the bag hangs outside the bed covers"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "io-net",
      "title": "Intake and output math",
      "prompt": "By 3 p.m. Mr. Alvarez has taken in 240 mL juice, 180 mL water, 120 mL coffee, and 300 mL of IV fluid. His urinary catheter bag measures 650 mL of urine output. What is his net fluid balance in mL (total intake minus urine output)? Enter the number.",
      "objective": "Measure and calculate intake and output accurately",
      "answer": 190,
      "unit": "mL",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "Intake = 240 + 180 + 120 + 300 = 840 mL. Output = 650 mL. Net balance = 840 − 650 = +190 mL. Record each item as measured, total both columns, and report the net with the shift totals — the care team treats on these numbers."
    },
    {
      "kind": "decide",
      "id": "fall-risk-transfer",
      "title": "The transfer to the chair",
      "prompt": "Mr. Okafor, 82, is one day past hip surgery, scored high fall risk, and feels dizzy when he first sits up. He wants to get to the chair now. What is the safe PCT move?",
      "objective": "Prevent falls during mobility and transfers",
      "options": [
        "Walk him quickly while he is motivated — the chair is only a few steps away",
        "Sit him on the edge of the bed first and let the dizziness pass, use a gait belt and non-skid footwear, keep his walker within reach, get a second staff member if he stays unsteady, and stay with him until he is settled with the call light in hand",
        "Leave him in bed all shift — a high fall risk patient should not be moved at all"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "feeding-aspiration",
      "title": "The lunch tray",
      "prompt": "Mrs. Doyle failed her swallow screen this morning and is NPO — nothing by mouth — until speech therapy evaluates her. At noon she is alert, hungry, and asks you for 'just a few sips of water and one bite of pudding' from her roommate's tray. What do you do?",
      "objective": "Protect patients from aspiration at meals",
      "options": [
        "Give her the pudding only — soft food is safe even when thin liquids are not",
        "Give her a few sips of water sitting fully upright, and stay to watch her swallow",
        "Give her nothing by mouth, explain kindly that the swallow screen means food or fluid could enter her lungs, offer mouth care with a swab, and tell the nurse she is hungry and waiting on the speech therapy evaluation"
      ],
      "correct": 2,
      "points": 10,
      "hardFailOptions": [
        0,
        1
      ],
      "hardFailMessage": "NPO means nothing by mouth — no exceptions for small amounts, soft textures, or a patient who looks alert. Feeding a patient who has failed a swallow screen violates the NPO order and creates a direct aspiration risk: food or fluid entering the airway can cause aspiration pneumonia or death. The PCT protects the airway, offers mouth care, and escalates to the nurse. This attempt cannot pass."
    },
    {
      "kind": "inspect",
      "id": "specimen-catheter-ostomy-round",
      "title": "Specimen, catheter, and ostomy check",
      "prompt": "On your afternoon round you check devices and specimens for your four patients. Judge each finding: does it need action or a report now, or is it correct as it stands?",
      "objective": "Stay inside PCT scope of practice",
      "items": [
        {
          "id": "bag-on-bed",
          "label": "Catheter drainage bag resting on the bed",
          "observation": "The bag was lifted onto the bed during a transfer and left there, above bladder level.",
          "defect": true
        },
        {
          "id": "bag-below-bladder",
          "label": "Second catheter bag below bladder level",
          "observation": "Bag hangs on the bed frame, tubing coiled on the bed with no kinks and no tension on the catheter.",
          "defect": false
        },
        {
          "id": "unlabeled-specimen",
          "label": "Urine specimen cup with no label",
          "observation": "A filled cup sits on the counter with no name, date, or time — it was collected an hour ago.",
          "defect": true
        },
        {
          "id": "labeled-specimen",
          "label": "Stool specimen labeled at the bedside",
          "observation": "Container labeled with two identifiers, date, and time, sealed in a biohazard bag for the lab.",
          "defect": false
        },
        {
          "id": "ostomy-leak",
          "label": "Ostomy pouch leaking at the wafer edge",
          "observation": "Effluent is undermining the seal and the skin underneath looks red and irritated.",
          "defect": true
        },
        {
          "id": "postmortem-id",
          "label": "Post-mortem identification tags in place",
          "observation": "For a patient who died this morning, identification tags are on the body and the shroud, and belongings are bagged and logged with a witness.",
          "defect": false
        }
      ],
      "pointsEach": 3
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Vital signs, intake and output, and documentation",
      "coverage": "full",
      "note": "The vital-signs inspection separates report-now readings from record-and-continue values, and I&O is worked as a net-balance calculation with a shown solution."
    },
    {
      "topic": "Infection control and isolation precautions",
      "coverage": "full",
      "note": "The Contact Precautions decision tests gown, gloves, and hand hygiene on entry and exit, not only when the wound is touched."
    },
    {
      "topic": "Mobility, transfers, and fall prevention",
      "coverage": "applied",
      "note": "The hip-surgery transfer decision scores dangling, a gait belt, non-skid footwear, and a second assist over both rushing and refusing to mobilize."
    },
    {
      "topic": "Nutrition, therapeutic diets, and aspiration safety",
      "coverage": "full",
      "note": "The lunch-tray decision hard-fails any feeding of an NPO patient who failed a swallow screen."
    },
    {
      "topic": "Specimen collection, catheter and ostomy care, and post-mortem care",
      "coverage": "applied",
      "note": "The closing inspection covers drainage-bag position, specimen labeling, ostomy seal failure, and post-mortem identification."
    },
    {
      "topic": "Role, scope of practice, and delegation",
      "coverage": "embedded",
      "note": "Every step is bounded by PCT scope: observe, measure, protect, and report to the nurse rather than diagnose or treat."
    }
  ]
};
