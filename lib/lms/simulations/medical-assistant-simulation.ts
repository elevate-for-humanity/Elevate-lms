/**
 * lib/lms/simulations/medical-assistant-simulation.ts
 *
 * Clinic Lab — Room the Patient, Run the Numbers, Protect the Record — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const MEDICAL_ASSISTANT_CLINIC_SIM_ID = 'medical-assistant-clinic-lab';

export const MEDICAL_ASSISTANT_CLINIC_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: MEDICAL_ASSISTANT_CLINIC_SIM_ID,
  "title": "Clinic Lab — Room the Patient, Run the Numbers, Protect the Record",
  "description": "Work a clinic morning as the medical assistant: room patients and judge what must be escalated, convert and calculate the measurements the chart depends on, make the injection-safety call, and protect the record at checkout.",
  "setting": "Family practice, first session. Three patients are in the waiting room, one lab result is pending, and the provider starts in fifteen minutes.",
  "badges": [
    "HIPAA",
    "OSHA Bloodborne Pathogens",
    "CMA (AAMA) domains"
  ],
  "objectives": [
    "Patient rooming and escalation",
    "Measurements and conversions",
    "Medication and injection safety",
    "Specimen handling",
    "Records, privacy, and checkout"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: giving an injection from a vial another assistant drew up and left unlabelled — unlabelled medication is never administered."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "waiting-room",
      "title": "Triage the waiting room",
      "prompt": "Judge each waiting-room observation: must it be escalated or acted on before routine rooming, or is it routine?",
      "objective": "Patient rooming and escalation",
      "items": [
        {
          "id": "chest-pain",
          "label": "Patient report",
          "observation": "A 58-year-old says he has pressure in his chest that started in the car park.",
          "defect": true
        },
        {
          "id": "well-visit",
          "label": "Well visit",
          "observation": "A healthy 10-year-old is here for a sports physical with a completed form.",
          "defect": false
        },
        {
          "id": "rash",
          "label": "Child with rash",
          "observation": "A toddler has a new widespread rash and a fever of 102.4°F taken at home.",
          "defect": true
        },
        {
          "id": "refill-visit",
          "label": "Refill visit",
          "observation": "A patient is here for a blood-pressure recheck and brings her medication list.",
          "defect": false
        },
        {
          "id": "dizzy",
          "label": "Elderly patient",
          "observation": "An 82-year-old tells the front desk she felt dizzy standing up and grabbed the counter.",
          "defect": true
        },
        {
          "id": "forms",
          "label": "Incomplete forms",
          "observation": "A new patient's intake form is missing only the pharmacy preference line.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "temp-convert",
      "title": "Convert the temperature",
      "prompt": "A patient's temperature reads 38.5°C on the clinic thermometer and the provider's charting standard is Fahrenheit. What is the temperature in °F?",
      "objective": "Measurements and conversions",
      "answer": 101.3,
      "unit": "°F",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "°F = (°C × 9/5) + 32 = (38.5 × 1.8) + 32 = 69.3 + 32 = 101.3°F. That is a fever — the conversion is also the escalation cue the rooming lesson teaches.",
      "responseScale": 1013
    },
    {
      "kind": "decide",
      "id": "injection-call",
      "title": "The injection call",
      "prompt": "You are asked to give a vitamin injection. The syringe on the tray was drawn up by another assistant, is unlabelled, and she says 'it's the B12, trust me.' What do you do?",
      "objective": "Medication and injection safety",
      "options": [
        "Give it — she is experienced and the clinic is behind",
        "Do not administer it; discard it per policy, draw up a fresh dose yourself, label it, and verify the order",
        "Give it, but document that another assistant prepared it"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0
      ],
      "hardFailMessage": "Medication safety's first rule: never administer an unlabelled syringe or one prepared by someone else. You cannot verify drug, dose, or expiry, and 'trust me' is not verification. Discard it, prepare and label a fresh dose, and verify against the order. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "specimen-call",
      "title": "The specimen problem",
      "prompt": "A urine specimen collected at 9:10 a.m. is still sitting at room temperature at 11:30, unlabelled, when the courier arrives. What is correct?",
      "objective": "Specimen handling",
      "options": [
        "Label it now from memory and send it — the patient only gave one specimen today",
        "Do not send it; an unlabelled, improperly stored specimen is recollected and the incident documented",
        "Add ice to the bag and send it with a note"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "checkout-round",
      "title": "Checkout and records round",
      "prompt": "Judge each checkout observation: privacy or record defect to act on, or correct as it stands?",
      "objective": "Records, privacy, and checkout",
      "items": [
        {
          "id": "screen",
          "label": "Workstation screen",
          "observation": "A workstation at checkout is logged in and unattended, showing the morning schedule.",
          "defect": true
        },
        {
          "id": "verify",
          "label": "Identity check",
          "observation": "You verify two identifiers before handing a patient her printed after-visit summary.",
          "defect": false
        },
        {
          "id": "voicemail",
          "label": "Phone message",
          "observation": "A caller asks for her husband's lab result; you take a message for the provider instead of reading it out.",
          "defect": false
        },
        {
          "id": "fax",
          "label": "Fax cover",
          "observation": "A referral fax went out without a confidentiality cover sheet to a number dialled from memory.",
          "defect": true
        },
        {
          "id": "shred",
          "label": "Discard bin",
          "observation": "A misprinted label sheet with patient names went into the open recycling bin.",
          "defect": true
        },
        {
          "id": "sign-in",
          "label": "Sign-in sheet",
          "observation": "The sign-in sheet asks only for name and arrival time; appointment reasons are not on it.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "vitals-call",
      "title": "The vitals call",
      "prompt": "Rooming vitals for a routine visit: BP 182/110, pulse 96, patient says she feels 'fine, just rushed.' The provider is with another patient. What do you do?",
      "objective": "Patient rooming and escalation",
      "options": [
        "Chart it and let the provider see it in routine order — the patient feels fine",
        "Repeat the measurement after five minutes seated, and alert the provider promptly to the reading either way",
        "Tell the patient to go home and rest and rebook for next week"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Clinical patient care: rooming, vitals, and escalation",
      "coverage": "full",
      "note": "The waiting-room screen and the severe-range BP step test escalation judgment, not just measurement."
    },
    {
      "topic": "Measurements and unit conversion",
      "coverage": "applied",
      "note": "The Celsius-to-Fahrenheit conversion is worked and tied to the fever decision."
    },
    {
      "topic": "Pharmacology and injection safety",
      "coverage": "full",
      "note": "The unlabelled-syringe decision hard-fails; the specimen step tests chain-of-custody discipline."
    },
    {
      "topic": "Administrative practice: privacy and records",
      "coverage": "full",
      "note": "The checkout round judges workstation, fax, and disposal safeguards item by item."
    }
  ]
};
