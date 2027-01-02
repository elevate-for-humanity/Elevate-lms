/**
 * lib/lms/simulations/phlebotomy-simulation.ts
 *
 * Draw Station Lab — Identify, Order, Draw, and Label It Right — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PHLEBOTOMY_DRAW_SIM_ID = 'phlebotomy-draw-lab';

export const PHLEBOTOMY_DRAW_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PHLEBOTOMY_DRAW_SIM_ID,
  "title": "Draw Station Lab — Identify, Order, Draw, and Label It Right",
  "description": "Work a morning draw list: verify the orders that must stop, follow the order of draw, make the patient-identification call, calculate the paediatric volume limit, and label and transport to standard.",
  "setting": "Outpatient draw station, 7 a.m. Six patients are signed in, including a fasting glucose, a blood culture, and a 9 kg infant.",
  "badges": [
    "CLSI standards",
    "OSHA Bloodborne Pathogens",
    "NHA CPT domains"
  ],
  "objectives": [
    "Patient identification and order verification",
    "Order of draw and additives",
    "Collection technique and safety",
    "Paediatric volume limits",
    "Labelling and transport"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: drawing a patient whose identity you have not verified with two identifiers because the waiting room is busy — misidentification is the root cause of fatal transfusion and result errors."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "order-screen",
      "title": "Screen the draw list",
      "prompt": "Judge each order: must it stop and be clarified before the draw, or can it proceed as written?",
      "objective": "Patient identification and order verification",
      "items": [
        {
          "id": "fasting",
          "label": "Fasting glucose",
          "observation": "The fasting glucose patient drank black coffee with sugar an hour ago and tells you at the chair.",
          "defect": true
        },
        {
          "id": "routine-cbc",
          "label": "Routine CBC",
          "observation": "A CBC order with the patient's full name, date of birth, and collection time window all present.",
          "defect": false
        },
        {
          "id": "name-mismatch",
          "label": "Wristband mismatch",
          "observation": "The requisition surname spelling differs by one letter from the wristband.",
          "defect": true
        },
        {
          "id": "timed",
          "label": "Timed level",
          "observation": "A timed medication level is due at 8:00 and it is now 7:50; the patient is checked in.",
          "defect": false
        },
        {
          "id": "culture-source",
          "label": "Blood culture",
          "observation": "The blood-culture order does not state the collection site and the patient has a line in one arm.",
          "defect": true
        },
        {
          "id": "label-stock",
          "label": "Label stock",
          "observation": "Pre-printed labels for the next patient are stocked at the chair, checked against the requisition.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "identification-call",
      "title": "The identification call",
      "prompt": "The waiting room is full and the next patient's wristband printer is down. A coworker says, 'Just call her by name — she answered, that's her.' What do you do?",
      "objective": "Patient identification and order verification",
      "options": [
        "Proceed — a verbal response to her name is identification enough today",
        "Stop: verify two identifiers against the requisition (full name plus date of birth, stated by the patient) and resolve the wristband before drawing",
        "Draw now and fix the paperwork at labelling time"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Two-identifier verification against the requisition before collection is the non-negotiable first step of every draw. A patient answering to a name is not verification, and paperwork fixed afterwards is how mislabelled specimens happen. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "order-of-draw",
      "title": "Order of draw",
      "prompt": "Your draw needs: blood cultures, a light-blue sodium citrate tube, a gold serum tube, and a lavender EDTA tube. Which order is correct?",
      "objective": "Order of draw and additives",
      "options": [
        "Blood cultures, light blue, gold, lavender",
        "Lavender, gold, light blue, blood cultures",
        "Light blue, blood cultures, lavender, gold"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "peds-volume",
      "title": "Paediatric volume check",
      "prompt": "The course's paediatric limit is a maximum of 3 mL per kg of blood drawn in 24 hours. The infant weighs 9 kg and 18 mL has already been drawn today. How many millilitres may still be drawn today?",
      "objective": "Paediatric volume limits",
      "answer": 9,
      "unit": "mL",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Limit = 9 kg × 3 mL/kg = 27 mL per 24 hours. Already drawn 18 mL, so 27 − 18 = 9 mL remains. Volume discipline protects small patients from iatrogenic anaemia."
    },
    {
      "kind": "inspect",
      "id": "technique-round",
      "title": "Technique and safety round",
      "prompt": "Judge each observation at the chair: defect to correct, or correct technique as it stands?",
      "objective": "Collection technique and safety",
      "items": [
        {
          "id": "tourniquet",
          "label": "Tourniquet time",
          "observation": "The tourniquet has been on for three minutes while you prepare tubes.",
          "defect": true
        },
        {
          "id": "angle",
          "label": "Needle angle",
          "observation": "The needle enters bevel-up at about a 20-degree angle for the antecubital draw.",
          "defect": false
        },
        {
          "id": "recap",
          "label": "Used needle",
          "observation": "A used needle is recapped with two hands 'just to carry it' to the sharps container.",
          "defect": true
        },
        {
          "id": "mixing",
          "label": "Tube mixing",
          "observation": "Filled additive tubes are gently inverted 5–8 times immediately after the draw.",
          "defect": false
        },
        {
          "id": "fist",
          "label": "Fist pumping",
          "observation": "You ask the patient to pump her fist repeatedly to raise the vein for a potassium test.",
          "defect": true
        },
        {
          "id": "sharps-fill",
          "label": "Sharps container",
          "observation": "The sharps container is three-quarters full and you replace it before the next draw.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "labelling-call",
      "title": "At labelling time",
      "prompt": "You carried two patients' tubes to the labelling bench because both draws finished together. What does the standard require?",
      "objective": "Labelling and transport",
      "options": [
        "Label both sets at the bench from the requisitions while the details are fresh",
        "Tubes are labelled at the chair, in the patient's presence, immediately after each draw — bench labelling of another patient's tubes is never acceptable",
        "Label the STAT set at the bench and the routine set later"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Patient identification and requisition verification",
      "coverage": "full",
      "note": "The screen and the identification hard-fail test the two-identifier rule under time pressure."
    },
    {
      "topic": "Order of draw and tube additives (CLSI)",
      "coverage": "applied",
      "note": "The sequence step orders cultures, citrate, serum, and EDTA as the standard requires."
    },
    {
      "topic": "Collection technique and safety",
      "coverage": "full",
      "note": "The chair round judges tourniquet time, recapping, mixing, and fist-pumping against CLSI practice."
    },
    {
      "topic": "Paediatric and volume considerations",
      "coverage": "applied",
      "note": "The volume calculation works the per-kilo limit against blood already drawn."
    },
    {
      "topic": "Labelling and specimen transport",
      "coverage": "applied",
      "note": "The labelling step tests the at-the-chair rule the whole course is built around."
    }
  ]
};
