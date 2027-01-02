/**
 * lib/lms/simulations/phlebotomy-cpt-simulation.ts
 *
 * Phlebotomy CPT Practicum Lab — Cultures, Timed Draws, and Specimens That
 * Survive the Lab — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PHLEBOTOMY_CPT_PRACTICUM_SIM_ID = 'phlebotomy-cpt-practicum-lab';

export const PHLEBOTOMY_CPT_PRACTICUM_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PHLEBOTOMY_CPT_PRACTICUM_SIM_ID,
  "title": "Phlebotomy CPT Practicum Lab — Cultures, Timed Draws, and Specimens That Survive the Lab",
  "description": "Work a timed CPT practicum round: collect blood cultures aseptically, hit a glucose tolerance draw time, judge the technique faults that haemolyse specimens, respond to a fainting patient, and decide which specimens the lab will reject.",
  "setting": "Hospital draw station, timed practicum round. Your list holds a blood culture set, a 2-hour glucose tolerance draw, and a patient who is starting to look pale in the chair.",
  "badges": [
    "CLSI standards",
    "NHA CPT credential",
    "OSHA Bloodborne Pathogens"
  ],
  "objectives": [
    "Blood culture aseptic collection",
    "Timed draws and glucose tolerance testing",
    "Haemolysis prevention and collection technique",
    "Complication response: syncope",
    "Specimen acceptance, rejection, and quality assurance",
    "Site selection with an IV in place"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: re-palpating the blood-culture site with a gloved finger after you have cleansed it — that reseeds the site with skin flora, contaminates the culture, and breaks CLSI aseptic collection protocol, so the attempt fails on the spot."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "hemolysis-round",
      "title": "Haemolysis technique round",
      "prompt": "Judge each observation at the chair: is it a technique fault that can haemolyse the specimen and must be corrected, or correct technique as it stands?",
      "objective": "Haemolysis prevention and collection technique",
      "items": [
        {
          "id": "probing",
          "label": "Missed vein",
          "observation": "After a missed stick, the collector probes and redirects the needle several times in the tissue rather than withdrawing and starting a fresh attempt.",
          "defect": true
        },
        {
          "id": "syringe-pull",
          "label": "Syringe transfer",
          "observation": "Using a syringe, the collector pulls the plunger back hard and fast to speed the fill on a fragile vein.",
          "defect": true
        },
        {
          "id": "alcohol-dry",
          "label": "Antiseptic dry time",
          "observation": "The collector lets the alcohol dry completely on its own before inserting the needle.",
          "defect": false
        },
        {
          "id": "tube-shaking",
          "label": "Mixing the EDTA tube",
          "observation": "The filled lavender tube is shaken vigorously up and down to make sure the additive mixes.",
          "defect": true
        },
        {
          "id": "needle-gauge",
          "label": "Needle selection",
          "observation": "A 21-gauge needle is selected for a routine antecubital draw on a healthy adult vein.",
          "defect": false
        },
        {
          "id": "tourniquet-release",
          "label": "Tourniquet release",
          "observation": "The tourniquet is released as soon as blood flow is established, before the last tube is filled and before the needle comes out.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "blood-culture-collection",
      "title": "Blood culture collection order",
      "prompt": "Your next patient needs a blood culture set before antibiotics start. Which sequence follows aseptic collection protocol?",
      "objective": "Blood culture aseptic collection",
      "options": [
        "Scrub the site with chlorhexidine for a full 30 seconds, let it dry, do not touch the site again, then collect — aerobic bottle first when using a butterfly and syringe transfer per protocol",
        "Scrub the site, then palpate the vein once more with a gloved finger to be sure of the spot before you stick",
        "Wipe the site once with alcohol, draw the routine tubes first, and fill the culture bottles last so nothing delays the CBC"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1
      ],
      "hardFailMessage": "CLSI blood-culture protocol: once the site is cleansed, it is never re-palpated — a gloved finger carries skin flora back onto the prepared site, and a contaminated culture can put a patient on antibiotics they do not need while the real organism is missed. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "gtt-timing",
      "title": "Glucose tolerance draw timing",
      "prompt": "A 2-hour glucose tolerance test is running. The patient finished the glucose drink at 08:12 and the 2-hour specimen must be drawn exactly 2 hours after the drink was finished. It is now 09:47. How many minutes remain until the 2-hour draw is due?",
      "objective": "Timed draws and glucose tolerance testing",
      "answer": 25,
      "unit": "minutes",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "The 2-hour draw is due at 08:12 + 2:00 = 10:12. From 09:47 to 10:12 is 25 minutes. Timed specimens are drawn at the ordered interval — a tolerance specimen drawn early or late is not the result the provider ordered."
    },
    {
      "kind": "decide",
      "id": "syncope-response",
      "title": "The patient is going faint",
      "prompt": "Mid-draw your patient turns pale and sweaty and says the room is spinning. What do you do first?",
      "objective": "Complication response: syncope",
      "options": [
        "Finish the last tube quickly — you are almost done and a redraw would be worse for her",
        "Stop the draw: release the tourniquet, withdraw the needle, apply pressure, lower her head / recline the chair, stay with her, and call for help while you monitor her until she recovers",
        "Send her to the waiting room with a juice box and move on to the next patient so the round stays on time"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "rejection-round",
      "title": "Will the lab accept it?",
      "prompt": "Judge each specimen arriving at the bench: must it be rejected and recollected, or is it acceptable as it stands?",
      "objective": "Specimen acceptance, rejection, and quality assurance",
      "items": [
        {
          "id": "unlabelled-tube",
          "label": "Unlabelled tube",
          "observation": "A gold-top tube arrives in the transport bag with no label and no requisition attached to it.",
          "defect": true
        },
        {
          "id": "hemolyzed-potassium",
          "label": "Potassium specimen",
          "observation": "The serum for a potassium is grossly haemolysed — the serum is visibly red after centrifuging.",
          "defect": true
        },
        {
          "id": "cbc-handling",
          "label": "CBC handling",
          "observation": "A labelled lavender EDTA tube for a CBC is refrigerated and reaches the lab within its stability window.",
          "defect": false
        },
        {
          "id": "citrate-fill",
          "label": "Citrate tube fill",
          "observation": "The light-blue sodium citrate tube is only half filled, so the blood-to-anticoagulant ratio is wrong.",
          "defect": true
        },
        {
          "id": "serum-clot",
          "label": "Serum clotting time",
          "observation": "A serum tube was allowed to clot fully for 30 minutes before it was centrifuged.",
          "defect": false
        },
        {
          "id": "expired-tube",
          "label": "Tube expiry",
          "observation": "The tube used for the draw is past the expiration date printed on it.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "iv-arm-site",
      "title": "Drawing with an IV running",
      "prompt": "Your patient has IV fluids running in the left arm, and the right arm has no usable vein. The order cannot wait. What is the correct approach?",
      "objective": "Site selection with an IV in place",
      "options": [
        "Draw from the left arm above the IV — the fluid is clear, so it will not change the results",
        "Follow facility protocol: have the nurse pause the infusion for the required interval, apply the tourniquet below the IV site, and draw from a vein below the infusion site, documenting the draw site and the pause",
        "Draw straight from the IV line itself so the patient is only stuck once"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Blood cultures and special collections",
      "coverage": "full",
      "note": "The culture step works the full aseptic sequence, and its re-palpation option is the lab's hard fail under CLSI protocol."
    },
    {
      "topic": "Timed draws and glucose tolerance testing",
      "coverage": "applied",
      "note": "The calculation works a 2-hour GTT draw time from the moment the drink was finished."
    },
    {
      "topic": "Venipuncture technique and haemolysis prevention",
      "coverage": "full",
      "note": "The technique round judges probing, syringe force, and tube handling against the faults that haemolyse a specimen."
    },
    {
      "topic": "Complications: syncope, haematoma, nerve injury",
      "coverage": "applied",
      "note": "The syncope step tests stopping the draw and caring for the patient before anything else."
    },
    {
      "topic": "Specimen handling, rejection criteria, and QA",
      "coverage": "full",
      "note": "The bench round judges unlabelled, haemolysed, underfilled, and expired-tube specimens against rejection criteria."
    },
    {
      "topic": "Site selection and IV considerations",
      "coverage": "applied",
      "note": "The IV step tests the pause-and-draw-below protocol instead of drawing above or from the line."
    }
  ]
};
