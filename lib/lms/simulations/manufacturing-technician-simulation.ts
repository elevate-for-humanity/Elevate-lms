/**
 * lib/lms/simulations/manufacturing-technician-simulation.ts
 *
 * Production Lab — Safe Station, True Dimensions — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const MANUFACTURING_PRODUCTION_SIM_ID = 'manufacturing-production-lab';

export const MANUFACTURING_PRODUCTION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: MANUFACTURING_PRODUCTION_SIM_ID,
  "title": "Production Lab — Safe Station, True Dimensions",
  "description": "Run a first shift on a bracket production line: make the workstation safe, read the blueprint for the dimension that controls the part, work the tolerance calculation, and triage defects the way a quality-minded technician does.",
  "setting": "Production floor, Line 2, first shift. Your cell machines steel brackets to a customer print, and the first parts of the run are coming off the conveyor for inspection.",
  "badges": [
    "OSHA 29 CFR 1910.147 lockout/tagout",
    "OSHA machine guarding and PPE",
    "Blueprint reading and tolerance"
  ],
  "objectives": [
    "Workstation safety, guards, and PPE",
    "Lockout/tagout and hazardous energy control",
    "Blueprint reading",
    "Measurement and tolerance",
    "Defect triage and code-compliant work",
    "Communication with the customer and the next shift"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: reaching into a running machine to clear a jam without lockout/tagout — OSHA 29 CFR 1910.147, the control of hazardous energy standard, requires the machine to be shut down, isolated, locked, and tagged before hands go inside, because a restart or stored-energy release can maim or kill."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "station-safety-check",
      "title": "Workstation safety and PPE check",
      "prompt": "Before the run starts, judge each observation at your station: danger or defect you must act on, or safe as it stands?",
      "objective": "Workstation safety, guards, and PPE",
      "items": [
        {
          "id": "guard",
          "label": "Machine guard",
          "observation": "The press guard is in place, secured, and the interlock stops the cycle when the guard is opened.",
          "defect": false
        },
        {
          "id": "lockout-state",
          "label": "Lockout state",
          "observation": "A lock and tag are on the neighboring press from the last shift's repair, and no one can say whose lock it is or whether the repair is finished.",
          "defect": true
        },
        {
          "id": "eye-protection",
          "label": "Eye protection",
          "observation": "Operators at the deburring bench are wearing safety glasses with side shields.",
          "defect": false
        },
        {
          "id": "loose-clothing",
          "label": "Clothing and jewelry",
          "observation": "An operator at the rotating spindle is wearing loose sleeves and a dangling badge lanyard.",
          "defect": true
        },
        {
          "id": "estop",
          "label": "Emergency stop",
          "observation": "The emergency stop button is blocked by a stack of parts bins and cannot be reached quickly.",
          "defect": true
        },
        {
          "id": "housekeeping",
          "label": "Work area",
          "observation": "The aisle and the area around your station are clear, dry, and free of scrap and cord trip hazards.",
          "defect": false
        },
        {
          "id": "gloves",
          "label": "Gloves at rotating equipment",
          "observation": "An operator loads parts at a rotating chuck while wearing loose work gloves.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "blueprint-call",
      "title": "Read the blueprint",
      "prompt": "The print shows the bracket with a hole pattern, an overall length, and one dimension flagged with a tight tolerance and a datum reference — the hole-to-edge dimension the customer's mating part locates from. Which feature controls whether this part fits the customer's assembly?",
      "objective": "Blueprint reading",
      "options": [
        "The overall length — it is the biggest number on the print, so it must be the one that matters",
        "The flagged hole-to-edge dimension from the datum: it positions the holes the mating part bolts through, so it is measured first and held to its tolerance",
        "Whichever dimension is easiest to measure at the station — the inspector can sort out fit later"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "tolerance-max",
      "title": "Tolerance calculation",
      "prompt": "The print dimensions the bracket width as 25.00 mm ± 0.05 mm. What is the maximum acceptable dimension — the largest width that still passes inspection — in millimeters?",
      "objective": "Measurement and tolerance",
      "answer": 25.05,
      "unit": "mm",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Maximum acceptable = nominal + plus tolerance = 25.00 + 0.05 = 25.05 mm. The full acceptable range runs from 24.95 mm to 25.05 mm; a part measuring 25.06 mm is out of tolerance no matter how good it looks, and it does not ship.",
      "responseScale": 100
    },
    {
      "kind": "decide",
      "id": "defect-triage",
      "title": "Defect triage",
      "prompt": "First-article inspection finds a tray of brackets with the hole-to-edge dimension measuring 25.09 mm — outside the 25.05 mm maximum — and the run is still going. What do you do?",
      "objective": "Defect triage and code-compliant work",
      "options": [
        "Let the run continue and blend the tray in with good parts — a few hundredths over will not be noticed",
        "Stop and segregate the suspect parts, tag the tray as nonconforming, notify the supervisor and quality, and check the setup before the run resumes — out-of-tolerance parts are reworked only if a compliant rework exists, otherwise scrapped",
        "File the edges down by hand until a sample passes, then release the whole tray"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "materials-tools-round",
      "title": "Materials and tools round",
      "prompt": "Mid-shift, judge each finding at your station: defect you must act on, or correct as it stands?",
      "objective": "Measurement and tolerance",
      "items": [
        {
          "id": "caliper-zero",
          "label": "Caliper check",
          "observation": "Your caliper reads exactly zero with the jaws fully closed and clean before you measure.",
          "defect": false
        },
        {
          "id": "wrong-stock",
          "label": "Material stock",
          "observation": "The bar stock staged at the saw is a different alloy from the one the job traveler specifies for this part.",
          "defect": true
        },
        {
          "id": "worn-tool",
          "label": "Cutting tool",
          "observation": "The drill is producing raised burrs and oversized, rough holes — signs the cutting edge is worn out.",
          "defect": true
        },
        {
          "id": "traveler",
          "label": "Job traveler",
          "observation": "The job traveler at the station matches the part number and revision of the print you are working to.",
          "defect": false
        },
        {
          "id": "coolant",
          "label": "Coolant",
          "observation": "Coolant level and concentration were checked at shift start and logged in range.",
          "defect": false
        },
        {
          "id": "unlabeled-parts",
          "label": "Part identification",
          "observation": "A bin of finished brackets from the previous job sits unlabeled next to today's good-parts bin.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "jam-call",
      "title": "The jammed machine",
      "prompt": "A bracket jams inside the running press and the line lead wants the run back up now. Clearing it means reaching inside the guarded area. What do you do?",
      "objective": "Lockout/tagout and hazardous energy control",
      "options": [
        "Shut the machine down, isolate its energy sources, apply your lock and tag, verify zero energy, and only then reach in and clear the jam",
        "Reach in quickly while the machine cycles — you have done it before and your hand is faster than the press",
        "Have a coworker hold the stop button down while you reach in, so the machine is covered"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "Reaching into a machine that has not been locked and tagged out violates OSHA 29 CFR 1910.147, the control of hazardous energy standard. A coworker holding a stop button is not lockout: an accidental start or stored-energy release can amputate or kill. The machine is shut down, isolated, locked, tagged, and verified at zero energy before hands go inside. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "handoff-call",
      "title": "Customer and shift handoff",
      "prompt": "At shift end, the customer is waiting on this order and the nonconforming tray is still under review. What is the professional handoff?",
      "objective": "Communication with the customer and the next shift",
      "options": [
        "Tell the customer the full order shipped complete — quality will sort out the tray question later",
        "Report the accurate count of conforming parts, state plainly that one tray is held for a quality decision, and log the hold, the measurements, and the machine's lockout status for the next shift",
        "Leave the held tray out of the log so the shift numbers look clean"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Industry overview and safety",
      "coverage": "full",
      "note": "The station check judges guards, interlocks, emergency-stop access, PPE, clothing at rotating equipment, and housekeeping before the run."
    },
    {
      "topic": "Tools and equipment; materials and components",
      "coverage": "applied",
      "note": "The mid-shift round judges caliper zero, stock alloy against the traveler, worn tooling, coolant, and part identification."
    },
    {
      "topic": "Blueprint reading",
      "coverage": "full",
      "note": "The blueprint step tests finding the datum-referenced, tight-tolerance dimension that controls fit over the largest or easiest number."
    },
    {
      "topic": "Installation techniques and code compliance",
      "coverage": "applied",
      "note": "Tolerance is worked numerically and enforced in triage: parts outside the print maximum are segregated and held, never blended or hand-filed into the shipment."
    },
    {
      "topic": "Troubleshooting and repair",
      "coverage": "applied",
      "note": "The jam step and the worn-tool findings exercise fault response — with lockout/tagout under 29 CFR 1910.147 as the non-negotiable first move, hard-failed if skipped."
    },
    {
      "topic": "Customer service; certification and career",
      "coverage": "partial",
      "note": "The handoff step tests honest counts and a complete log for the customer and the next shift; certification pathways themselves are covered in the course lessons, not simulated here."
    }
  ]
};
