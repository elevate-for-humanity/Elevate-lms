/**
 * lib/lms/simulations/dental-assistant-simulation.ts
 *
 * Operatory Lab — Set Up, Assist, Protect, and Turn Over — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const DENTAL_ASSISTANT_OPERATORY_SIM_ID = 'dental-assistant-operatory-lab';

export const DENTAL_ASSISTANT_OPERATORY_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: DENTAL_ASSISTANT_OPERATORY_SIM_ID,
  "title": "Operatory Lab — Set Up, Assist, Protect, and Turn Over",
  "description": "Work one restorative appointment the way the course teaches it: turn the operatory over to infection-control standard, verify the setup against the procedure tray, make the radiography safety call, calculate a material mix, read the patient finding that changes the plan, and close the chart.",
  "setting": "Morning schedule, Operatory 2. Your first patient is a composite restoration on tooth #30; the dentist is running ten minutes behind and the room was left by the evening shift.",
  "badges": [
    "OSHA Bloodborne Pathogens",
    "CDC dental infection control",
    "Indiana radiography rules"
  ],
  "objectives": [
    "Infection control and operatory turnover",
    "Tray setup and four-handed assisting",
    "Radiation safety",
    "Dental materials math",
    "Charting and patient communication"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: exposing a radiograph without verifying pregnancy status and shielding when the patient has told you she may be pregnant — radiation safety is never traded for schedule pressure."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "room-turnover",
      "title": "Operatory turnover check",
      "prompt": "The evening shift left the room as-is. Judge each observation: defect you must act on before the patient is seated, or serviceable — ready as it stands?",
      "objective": "Infection control and operatory turnover",
      "items": [
        {
          "id": "barrier",
          "label": "Chair and light barriers",
          "observation": "Fresh barriers are on the chair headrest and light handles, placed after the last disinfection.",
          "defect": false
        },
        {
          "id": "gloves-on-surface",
          "label": "Counter surface",
          "observation": "A used pair of gloves is balled up on the counter next to the clean tray paper.",
          "defect": true
        },
        {
          "id": "handpiece",
          "label": "High-speed handpiece",
          "observation": "The handpiece was wiped down but never sterilized after the last patient.",
          "defect": true
        },
        {
          "id": "sharps",
          "label": "Sharps container",
          "observation": "The sharps container is filled to just below the fill line and latched closed.",
          "defect": false
        },
        {
          "id": "bib-chain",
          "label": "Patient bib chain",
          "observation": "The bib chain was disinfected with an intermediate-level surface disinfectant and air-dried.",
          "defect": false
        },
        {
          "id": "suction-tips",
          "label": "Suction tips",
          "observation": "Single-use suction tips from the previous patient are rinsed and sitting in the holder for reuse.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "xray-call",
      "title": "The radiography call",
      "prompt": "The patient mentions she might be pregnant. A periapical image of #30 is on the order and the dentist is behind schedule. What do you do?",
      "objective": "Radiation safety",
      "options": [
        "Seat her, place the lead apron with thyroid collar, verify and document the conversation with the dentist before exposing, and use the fastest receptor setting",
        "Expose now without the apron — modern digital doses are too low to matter",
        "Skip the image and tell the dentist the tooth looks fine clinically"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1
      ],
      "hardFailMessage": "ALARA and Indiana radiography practice: dose is kept as low as reasonably achievable, the patient is shielded with a lead apron and thyroid collar, and a possible pregnancy is verified and documented with the dentist before any exposure. 'The dose is low' never removes shielding and verification. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "alginate-mix",
      "title": "Mix the alginate",
      "prompt": "For a full upper impression the manufacturer ratio is 3 scoops of powder (16 g each) to 3 measures of water (15 mL each), and you are mixing two batches in one bowl for a study model pour as well. How many millilitres of water do you measure in total?",
      "objective": "Dental materials math",
      "answer": 90,
      "unit": "mL",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "One batch uses 3 measures × 15 mL = 45 mL of water. Two batches use 2 × 45 mL = 90 mL. Water temperature and ratio control setting time — guessing changes the working time the course's materials lesson warns about."
    },
    {
      "kind": "decide",
      "id": "tray-setup",
      "title": "Tray setup check",
      "prompt": "The tray for a #30 composite is set. Which item does NOT belong in this procedure's standard setup?",
      "objective": "Tray setup and four-handed assisting",
      "options": [
        "A saliva ejector and HVE tip",
        "An amalgam carrier loaded for placement",
        "A curing light with a fresh barrier"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "patient-findings",
      "title": "Read the patient update",
      "prompt": "While you take vitals and update the health history, judge each finding: does it change the plan and need the dentist's attention before treatment, or is it routine?",
      "objective": "Charting and patient communication",
      "items": [
        {
          "id": "bp",
          "label": "Blood pressure",
          "observation": "Blood pressure reads 168/102 on a patient who says he skipped his medication today.",
          "defect": true
        },
        {
          "id": "pen-allergy",
          "label": "Allergy band",
          "observation": "The chart documents a penicillin allergy; no antibiotic is planned for this visit.",
          "defect": false
        },
        {
          "id": "latex",
          "label": "Glove choice",
          "observation": "The patient reports a latex allergy; your stocked gloves for this room are nitrile.",
          "defect": false
        },
        {
          "id": "cold-sore",
          "label": "Lip lesion",
          "observation": "The patient has an active cold sore on the lip where the retractor will rest.",
          "defect": true
        },
        {
          "id": "breakfast",
          "label": "Last meal",
          "observation": "The patient ate breakfast two hours ago; no sedation is planned.",
          "defect": false
        },
        {
          "id": "new-med",
          "label": "New medication",
          "observation": "The patient started a blood thinner last week and did not list it until you asked directly.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "chart-close",
      "title": "Close the chart",
      "prompt": "The restoration is complete. Which chart entry meets the course's documentation standard?",
      "objective": "Charting and patient communication",
      "options": [
        "Tooth #30: MO composite placed, shade A2, anesthetic 1 carpule 2% lidocaine 1:100k epi, tolerated well, post-op instructions given, next visit: crown prep",
        "Did filling, patient fine",
        "Leave the entry for the dentist to write at the end of the day"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Infection control, barriers, and operatory turnover",
      "coverage": "full",
      "note": "The six-item turnover check is judged item by item, including the wiped-but-not-sterilized handpiece trap."
    },
    {
      "topic": "Radiation safety and ALARA",
      "coverage": "full",
      "note": "The radiography decision hard-fails on unshielded, unverified exposure of a possibly pregnant patient."
    },
    {
      "topic": "Dental materials: ratios and setting behaviour",
      "coverage": "applied",
      "note": "The alginate calculation works the manufacturer ratio across two batches."
    },
    {
      "topic": "Chairside assisting and tray systems",
      "coverage": "applied",
      "note": "The tray check tests procedure-specific setup against a plausible wrong item."
    },
    {
      "topic": "Medical history, vitals, and charting",
      "coverage": "full",
      "note": "Findings are judged by whether they change the plan; the closing entry is tested against the documentation standard."
    }
  ]
};
