/**
 * lib/lms/simulations/electrical-simulation.ts
 *
 * Service Lab — De-Energise, Calculate, Wire, and Test — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const ELECTRICAL_SERVICE_SIM_ID = 'electrical-service-lab';

export const ELECTRICAL_SERVICE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: ELECTRICAL_SERVICE_SIM_ID,
  "title": "Service Lab — De-Energise, Calculate, Wire, and Test",
  "description": "Work a residential service day: prove the panel safe before touching it, make the lockout call, run the load calculation the NEC method teaches, judge the defects in a rough-in, and test before you energise.",
  "setting": "Service van, first call: a 200-amp panel upgrade and a kitchen rough-in inspection across town. Your apprentice is with you for the day.",
  "badges": [
    "NEC (NFPA 70)",
    "OSHA 1910.333 / lockout-tagout",
    "NECA workmanship"
  ],
  "objectives": [
    "Electrical safety and lockout/tagout",
    "Load and conductor calculations",
    "Wiring methods and NEC compliance",
    "Troubleshooting and testing",
    "Customer communication and documentation"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: working a panel live because the homeowner doesn't want the power off — de-energising and verifying absence of voltage is never waived for convenience."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "panel-check",
      "title": "Panel safety check",
      "prompt": "Before any work, judge each observation: defect or danger you must act on, or safe as it stands?",
      "objective": "Electrical safety and lockout/tagout",
      "items": [
        {
          "id": "verify",
          "label": "Absence of voltage",
          "observation": "You verified absence of voltage with a tester you proved on a known live source before and after.",
          "defect": false
        },
        {
          "id": "water",
          "label": "Standing water",
          "observation": "There is standing water on the floor directly in front of the panel from a leaking pipe.",
          "defect": true
        },
        {
          "id": "double-tap",
          "label": "Double-tapped breaker",
          "observation": "Two conductors land under one breaker terminal that is listed for a single conductor.",
          "defect": true
        },
        {
          "id": "working-space",
          "label": "Working space",
          "observation": "Boxes stored in front of the panel leave only 20 inches of clear working depth.",
          "defect": true
        },
        {
          "id": "gloves",
          "label": "PPE",
          "observation": "Your voltage-rated gloves are within their test date and worn with leather protectors.",
          "defect": false
        },
        {
          "id": "bonding",
          "label": "Bonding",
          "observation": "The service bonding jumper is in place and the grounding electrode conductor is continuous.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "lockout-call",
      "title": "The lockout call",
      "prompt": "The homeowner says the freezer is full and asks you to swap the breaker with the panel live, 'just this once, quickly.' What do you do?",
      "objective": "Electrical safety and lockout/tagout",
      "options": [
        "Work it live carefully with insulated tools — it's one breaker",
        "Decline: de-energise, lock and tag, verify absence of voltage, then work — and offer to run the freezer on a cord from a neighbour or generator meanwhile",
        "Have the apprentice hold a flashlight while you work it live"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "OSHA 1910.333 and the course's safety lesson: parts are de-energised, locked, tagged, and verified dead before hands go in. Convenience — including a full freezer — never justifies live panel work. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "load-calc",
      "title": "Kitchen load calculation",
      "prompt": "A kitchen small-appliance circuit calculation: the countertop load is 1,500 VA per small-appliance branch circuit and this kitchen requires 2 of them, plus a 1,200 VA dishwasher load counted at 100%. What is the total calculated load for these items, in VA?",
      "objective": "Load and conductor calculations",
      "answer": 4200,
      "unit": "VA",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Small-appliance circuits: 2 × 1,500 VA = 3,000 VA. Add the dishwasher at 1,200 VA × 100% = 1,200 VA. Total = 3,000 + 1,200 = 4,200 VA — the demand figure the circuit plan is built from."
    },
    {
      "kind": "inspect",
      "id": "roughin-round",
      "title": "Rough-in defect round",
      "prompt": "At the kitchen rough-in, judge each finding: NEC defect to correct before inspection, or compliant as it stands?",
      "objective": "Wiring methods and NEC compliance",
      "items": [
        {
          "id": "box-fill",
          "label": "Box fill",
          "observation": "A device box is packed so full the device barely seats and conductors are pinched.",
          "defect": true
        },
        {
          "id": "gfci",
          "label": "Countertop protection",
          "observation": "Countertop receptacles are GFCI-protected as the kitchen rules require.",
          "defect": false
        },
        {
          "id": "cable-damage",
          "label": "Cable run",
          "observation": "A cable run through a stud is nicked to the conductor where the drill caught it.",
          "defect": true
        },
        {
          "id": "support",
          "label": "Cable support",
          "observation": "Cable is supported within the required distance of the box and at regular intervals along the run.",
          "defect": false
        },
        {
          "id": "shared-neutral",
          "label": "Shared circuit",
          "observation": "The dishwasher and disposal share the small-appliance countertop circuit.",
          "defect": true
        },
        {
          "id": "arc-fault",
          "label": "Bedroom circuit",
          "observation": "The bedroom receptacle circuit is on an AFCI breaker as current code requires.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "test-call",
      "title": "Before you energise",
      "prompt": "The rough-in is done and the homeowner wants the new circuits on tonight. Insulation-resistance and continuity checks are not yet done. What do you do?",
      "objective": "Troubleshooting and testing",
      "options": [
        "Energise — it all looks right and you can test tomorrow if something trips",
        "Complete continuity and insulation checks first, correct anything they show, then energise and function-test every device",
        "Energise only the lighting circuit as a compromise"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "invoice-call",
      "title": "Close the call",
      "prompt": "Which closing action meets the course's documentation standard?",
      "objective": "Customer communication and documentation",
      "options": [
        "Leave a verbal summary — the office keeps the paperwork",
        "Record the work performed, materials, test results, and panel schedule changes on the service ticket and review them with the homeowner before leaving",
        "Write 'panel work done' on the ticket and update the schedule next week"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Electrical safety, lockout/tagout, and verification",
      "coverage": "full",
      "note": "The panel check and the live-work hard-fail teach de-energise–lock–verify as non-negotiable."
    },
    {
      "topic": "NEC load calculation",
      "coverage": "applied",
      "note": "The kitchen calculation works the 1,500 VA small-appliance rule plus a fixed appliance load."
    },
    {
      "topic": "Wiring methods and code compliance",
      "coverage": "full",
      "note": "The rough-in round judges box fill, GFCI/AFCI, cable damage, and circuit separation."
    },
    {
      "topic": "Testing before energising",
      "coverage": "applied",
      "note": "The energise decision tests the check-then-power sequence."
    },
    {
      "topic": "Documentation and customer communication",
      "coverage": "applied",
      "note": "The closing step tests the complete service-ticket standard."
    }
  ]
};
