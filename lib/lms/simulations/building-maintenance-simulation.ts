/**
 * lib/lms/simulations/building-maintenance-simulation.ts
 *
 * Rounds Lab — Walk It, Rank It, Fix It Right — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const BUILDING_MAINTENANCE_ROUNDS_SIM_ID = 'building-maintenance-rounds-lab';

export const BUILDING_MAINTENANCE_ROUNDS_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: BUILDING_MAINTENANCE_ROUNDS_SIM_ID,
  "title": "Rounds Lab — Walk It, Rank It, Fix It Right",
  "description": "Work a building maintenance rounds shift: walk the plant and judge what you find, make the life-safety call, run the work-order math, and close out documentation the next shift can trust.",
  "setting": "You are the maintenance technician on day shift for a 120-unit residential building: boiler room, roof, two stair towers, and a work-order queue of nine.",
  "badges": [
    "OSHA general industry",
    "EPA / life-safety codes awareness",
    "Preventive maintenance practice"
  ],
  "objectives": [
    "Rounds and hazard recognition",
    "Life safety systems",
    "Work-order prioritisation and math",
    "Basic HVAC/plumbing/electrical response",
    "Documentation and handover"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: propping open or disabling a fire door / alarm device to make a job easier — life-safety systems are never defeated for convenience."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "plant-walk",
      "title": "Plant room walk",
      "prompt": "Judge each rounds observation: hazard or defect you must act on now, or normal as it stands?",
      "objective": "Rounds and hazard recognition",
      "items": [
        {
          "id": "exit-sign",
          "label": "Exit sign",
          "observation": "An exit sign over a stair door is dark and the door's closer slams it without latching.",
          "defect": true
        },
        {
          "id": "boiler-log",
          "label": "Boiler log",
          "observation": "The boiler log shows today's pressure and temperature readings in the normal band, signed.",
          "defect": false
        },
        {
          "id": "extinguisher",
          "label": "Extinguisher",
          "observation": "A corridor extinguisher's gauge reads in the red and its inspection tag is two months overdue.",
          "defect": true
        },
        {
          "id": "storage",
          "label": "Storage room",
          "observation": "Paint and solvent cans are stored in the electrical room next to the panels.",
          "defect": true
        },
        {
          "id": "handrail",
          "label": "Handrail",
          "observation": "The stair handrail on floor 3 is tight, continuous, and returns to the wall.",
          "defect": false
        },
        {
          "id": "leak",
          "label": "Ceiling stain",
          "observation": "A new brown ceiling stain with an active drip has appeared below a bathroom stack.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "fire-door-call",
      "title": "The fire-door call",
      "prompt": "Your crew needs to move sheet goods through a fire door all morning. A coworker wedges it open and suggests taping the latch 'just for today.' What do you do?",
      "objective": "Life safety systems",
      "options": [
        "Allow it while someone is nearby — the corridor is in constant use anyway",
        "Remove the wedge and keep the door self-closing and latching; stage the moves so the door is held open only while goods physically pass, or use a listed hold-open that releases on alarm",
        "Disable the alarm sensor on that door so the wedging doesn't trigger alerts"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Fire doors protect the escape route: they must self-close and latch, and alarm devices are never disabled. A wedged or taped fire door turns one floor's fire into the whole tower's smoke. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "workorder-math",
      "title": "Work-order capacity",
      "prompt": "Your shift has 420 productive minutes. The queue's top jobs are estimated: boiler check 45, leak repair 120, three lock changes at 30 each, lighting round 60, and a resident call estimated at 45. How many minutes of estimated work are in that set?",
      "objective": "Work-order prioritisation and math",
      "answer": 360,
      "unit": "minutes",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "45 + 120 + (3 × 30 = 90) + 60 + 45 = 360 minutes. That leaves 420 − 360 = 60 minutes of buffer for the unexpected — the reason the queue is sequenced instead of simply started top-down."
    },
    {
      "kind": "decide",
      "id": "prioritise-call",
      "title": "Prioritise the queue",
      "prompt": "Three calls land at once: a resident locked out, a running toilet wasting water, and a smell of gas reported near a meter. Correct order?",
      "objective": "Work-order prioritisation and math",
      "options": [
        "Lockout first — the resident is waiting at the desk",
        "Gas smell first (life safety: clear, shut off if safe, call it in), then the running toilet (active water loss), then the lockout",
        "Running toilet first — water bills are the building's biggest cost"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "pm-round",
      "title": "Preventive-maintenance round",
      "prompt": "Judge each PM finding: defect or overdue item to act on, or in-date and correct as it stands?",
      "objective": "Preventive maintenance practice",
      "items": [
        {
          "id": "filter",
          "label": "AHU filter",
          "observation": "The air-handler filter is grey, bowed, and dated 14 months ago.",
          "defect": true
        },
        {
          "id": "belt",
          "label": "Fan belt",
          "observation": "The exhaust-fan belt shows correct deflection and no cracking.",
          "defect": false
        },
        {
          "id": "trap-primer",
          "label": "Floor drains",
          "observation": "Several floor drains are dry and sewer odour is present near them.",
          "defect": true
        },
        {
          "id": "valve-exercise",
          "label": "Valve exercise",
          "observation": "Main shutoff valves were exercised this quarter and the log is signed.",
          "defect": false
        },
        {
          "id": "emergency-light",
          "label": "Emergency light",
          "observation": "An emergency light unit failed its 30-second function test and stays dark.",
          "defect": true
        },
        {
          "id": "roof-drain",
          "label": "Roof drains",
          "observation": "Roof drains are clear and the ponding check after rain is logged.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "handover-note",
      "title": "Close the shift",
      "prompt": "Which handover note can the night shift act on without calling you?",
      "objective": "Documentation and handover",
      "options": [
        "'Leak: 4B stack, isolated at the floor valve at 14:10, drip contained, plumber booked 08:00 tomorrow, resident informed. Extinguisher C-2 tagged out and spare fitted.'",
        "'Did rounds, fixed stuff, one leak somewhere upstairs.'",
        "Leave it — the night tech will see anything important on his own rounds"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Rounds, inspection, and hazard recognition",
      "coverage": "full",
      "note": "The plant walk judges life-safety, storage, and active-leak findings item by item."
    },
    {
      "topic": "Life safety systems",
      "coverage": "full",
      "note": "The fire-door decision hard-fails defeating a rated door or alarm."
    },
    {
      "topic": "Work-order management and job math",
      "coverage": "applied",
      "note": "The capacity calculation totals a real queue; the priority step orders by life safety, loss, then convenience."
    },
    {
      "topic": "Preventive maintenance",
      "coverage": "full",
      "note": "The PM round judges filters, drains, valves, and emergency lighting."
    },
    {
      "topic": "Documentation and shift handover",
      "coverage": "applied",
      "note": "The closing note is tested against the specific, timed, actionable standard."
    }
  ]
};
