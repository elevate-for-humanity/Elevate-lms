/**
 * lib/lms/simulations/ekg-technician-simulation.ts
 *
 * EKG 12-Lead Recording Lab — Placement, Rate, Artifact, and the Tracing
 * You Escalate — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const EKG_12LEAD_RECORDING_SIM_ID = 'ekg-12lead-recording-lab';

export const EKG_12LEAD_RECORDING_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: EKG_12LEAD_RECORDING_SIM_ID,
  "title": "EKG 12-Lead Recording Lab — Placement, Rate, Artifact, and the Tracing You Escalate",
  "description": "Run morning ECG cart rounds: verify V1–V6 and limb electrode placement by landmark, calculate a heart rate from the tracing, diagnose the artifact ruining a recording, troubleshoot patient prep, and make the escalation call when a patient reports chest pain.",
  "setting": "Morning ECG cart rounds on a medical-surgical floor. Four tracings are queued, one patient is shivering, and the third patient on the list mentions his chest feels heavy.",
  "badges": [
    "NHA CET credential",
    "Standard 12-lead protocol",
    "AHA ECG standards"
  ],
  "objectives": [
    "Precordial and limb lead placement by landmark",
    "Heart rate calculation from the tracing",
    "Artifact recognition and troubleshooting",
    "Patient preparation and skin prep",
    "Lead reversal recognition",
    "Escalation of chest pain and suspected STEMI"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: finishing the routine queue paperwork before alerting anyone when a patient reports crushing chest pain with a concerning tracing — suspected STEMI is escalated to the nurse and provider immediately, because time is myocardium and every minute of delay costs heart muscle."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "placement-round",
      "title": "Electrode placement check",
      "prompt": "You are checking a trainee's electrode placement before recording. Judge each placement: is it wrong and must be moved, or correct as placed?",
      "objective": "Precordial and limb lead placement by landmark",
      "items": [
        {
          "id": "v1",
          "label": "V1 placement",
          "observation": "V1 sits in the 4th intercostal space at the right sternal border.",
          "defect": false
        },
        {
          "id": "v2",
          "label": "V2 placement",
          "observation": "V2 sits in the 4th intercostal space at the left sternal border, directly across from V1.",
          "defect": false
        },
        {
          "id": "v3",
          "label": "V3 placement",
          "observation": "V3 is placed in the 3rd intercostal space because the trainee counted ribs from the clavicle and stopped one space high.",
          "defect": true
        },
        {
          "id": "v4",
          "label": "V4 placement",
          "observation": "V4 sits in the 5th intercostal space at the midclavicular line.",
          "defect": false
        },
        {
          "id": "v5",
          "label": "V5 placement",
          "observation": "V5 is placed at the midaxillary line, one hand-width lower than the level of V4.",
          "defect": true
        },
        {
          "id": "v6",
          "label": "V6 placement",
          "observation": "V6 sits at the midaxillary line on the same horizontal level as V4 and V5.",
          "defect": false
        },
        {
          "id": "limb-swap",
          "label": "Arm electrodes",
          "observation": "The right-arm electrode is on the left wrist and the left-arm electrode is on the right wrist — the trainee crossed them while working around the IV pole.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "heart-rate-300",
      "title": "Heart rate by the 300 method",
      "prompt": "The rhythm is regular. On the tracing, consecutive R waves fall exactly 4 large squares apart. Using the 300 method (300 divided by the number of large squares between R waves), what is the heart rate in beats per minute?",
      "objective": "Heart rate calculation from the tracing",
      "answer": 75,
      "unit": "bpm",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "300 ÷ 4 large squares = 75 bpm. The 300 method works on a regular rhythm: 300, 150, 100, 75, 60 for 1, 2, 3, 4, and 5 large squares between R waves."
    },
    {
      "kind": "decide",
      "id": "artifact-diagnosis",
      "title": "Name that artifact",
      "prompt": "Your tracing shows a thick, fuzzy, regular sawtooth interference pattern across every lead. The patient is lying still, warm, and relaxed, and the electrodes are fresh and firmly attached. What is the most likely cause, and what do you do?",
      "objective": "Artifact recognition and troubleshooting",
      "options": [
        "Somatic tremor — ask the patient to hold still and press their hands under their buttocks",
        "Wandering baseline — the patient is breathing deeply, so coach slower breathing and re-record",
        "60-cycle electrical interference — move the cart and lead wires away from other electrical equipment and power cords, check for a poorly grounded device nearby, then re-record"
      ],
      "correct": 2,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "prep-round",
      "title": "Patient prep round",
      "prompt": "Judge each preparation observation before recording: is it a defect that will degrade the tracing and must be fixed, or acceptable prep as it stands?",
      "objective": "Patient preparation and skin prep",
      "items": [
        {
          "id": "chest-hair",
          "label": "Chest hair",
          "observation": "Dense chest hair under the V3–V5 positions was clipped with the patient's consent so the electrodes sit flat on skin.",
          "defect": false
        },
        {
          "id": "body-lotion",
          "label": "Skin surface",
          "observation": "The patient applied body lotion this morning and the electrodes are placed straight over it without cleaning the skin.",
          "defect": true
        },
        {
          "id": "alcohol-prep",
          "label": "Skin cleaning",
          "observation": "Each electrode site was wiped with alcohol and allowed to dry before the electrode was applied.",
          "defect": false
        },
        {
          "id": "expired-electrode",
          "label": "Electrode gel",
          "observation": "The electrodes came from a pouch opened last month and the gel pads feel dry to the touch.",
          "defect": true
        },
        {
          "id": "damaged-wire",
          "label": "Lead wire",
          "observation": "One lead wire has a visible nick in its insulation near the clip, and it is used anyway because the tracing 'mostly looks fine'.",
          "defect": true
        },
        {
          "id": "phone-in-hand",
          "label": "Patient position",
          "observation": "The patient lies supine, arms relaxed at their sides, legs uncrossed, and is asked not to talk during the recording.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "lead-reversal-call",
      "title": "The tracing that looks wrong",
      "prompt": "A recorded tracing shows lead I inverted, aVR looking unusually positive, and the chest leads progressing normally. The patient is asymptomatic and the machine passed its self-test. What is the most likely explanation and your next step?",
      "objective": "Lead reversal recognition",
      "options": [
        "Right-arm / left-arm electrode reversal — check and correct the arm electrodes, then re-record the ECG",
        "The patient's heart is on the right side of the chest — document dextrocardia and file the tracing",
        "A new conduction disorder — leave the electrodes as they are and flag the tracing urgent for the provider"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "chest-pain-escalation",
      "title": "Chest pain during the round",
      "prompt": "While you record, your patient grips the bedrail and says his chest pain is now crushing and radiating to his jaw, and he looks grey and sweaty. The tracing shows ST elevation in the anterior leads. What do you do?",
      "objective": "Escalation of chest pain and suspected STEMI",
      "options": [
        "Alert the nurse and provider immediately, stay with the patient, keep him still and monitored, and get the tracing to the provider at once — this is treated as suspected STEMI until proven otherwise",
        "Finish the remaining routine ECGs on the round first, then hand all the tracings in together so nothing gets out of order",
        "Complete the queue paperwork and file this tracing with the morning batch so the provider sees it at rounds"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "Suspected STEMI is escalated immediately — crushing chest pain with ST elevation means a coronary artery is blocked and time is myocardium: heart muscle dies for every minute reperfusion is delayed. Routine queue work never comes before the alert. This attempt cannot pass."
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Precordial lead placement V1–V6 and limb leads",
      "coverage": "full",
      "note": "The placement round checks every precordial landmark plus the crossed arm electrodes against the standard positions."
    },
    {
      "topic": "Rate, rhythm, and interval measurement",
      "coverage": "applied",
      "note": "The calculation works the 300 method on a regular rhythm with an exact large-square count."
    },
    {
      "topic": "Artifact troubleshooting and lead reversal",
      "coverage": "full",
      "note": "Separate steps test 60-cycle interference diagnosis and the RA/LA reversal pattern on a recorded tracing."
    },
    {
      "topic": "Patient preparation and skin prep",
      "coverage": "full",
      "note": "The prep round judges hair, lotion, electrode gel, and damaged wires by their effect on tracing quality."
    },
    {
      "topic": "Life-threatening rhythms and escalation",
      "coverage": "applied",
      "note": "The chest-pain step is the lab's hard fail: suspected STEMI is escalated at once, never queued."
    },
    {
      "topic": "Role and scope of the EKG technician",
      "coverage": "embedded",
      "note": "Every step stays inside the technician's scope: record a clean tracing, recognise the emergency, and escalate — not diagnose or treat."
    }
  ]
};
