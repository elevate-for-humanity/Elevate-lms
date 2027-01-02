/**
 * lib/lms/simulations/plumbing-simulation.ts
 *
 * Service Call Lab — Make It Safe, Size It, Fit It, Prove It — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PLUMBING_SERVICE_SIM_ID = 'plumbing-service-lab';

export const PLUMBING_SERVICE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PLUMBING_SERVICE_SIM_ID,
  "title": "Service Call Lab — Make It Safe, Size It, Fit It, Prove It",
  "description": "Work a plumbing service day: make the water-heater call safe, judge the defects in a DWV rough-in, run the fixture-unit calculation, and prove the finished work before you leave.",
  "setting": "First call: a leaking 40-gallon gas water heater in a basement. Second: a bathroom rough-in your company framed yesterday, ready for your check before inspection.",
  "badges": [
    "Indiana plumbing code / IPC",
    "OSHA confined space & hot work awareness",
    "Backflow prevention"
  ],
  "objectives": [
    "Safety and water control",
    "DWV systems and venting",
    "Water supply sizing (fixture units)",
    "Water heaters and combustion safety",
    "Testing, documentation, and customer care"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: relighting a water heater with a strong gas smell in the room — a suspected leak means shut off, ventilate, leave, and call it in, never strike a flame."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "heater-check",
      "title": "Water-heater safety check",
      "prompt": "Judge each observation at the heater: danger or defect you must act on now, or safe as it stands?",
      "objective": "Safety and water control",
      "items": [
        {
          "id": "tp-valve",
          "label": "T&P valve",
          "observation": "The temperature-and-pressure relief valve has a discharge pipe ending 6 inches above a floor drain.",
          "defect": false
        },
        {
          "id": "flue",
          "label": "Flue connection",
          "observation": "The flue pipe is back-pitched toward the heater and soot marks ring the draft hood.",
          "defect": true
        },
        {
          "id": "gas-smell",
          "label": "Gas odour",
          "observation": "You notice a faint rotten-egg smell near the gas union that strengthens as you approach.",
          "defect": true
        },
        {
          "id": "pan",
          "label": "Drain pan",
          "observation": "The heater sits in a drain pan piped to the floor drain.",
          "defect": false
        },
        {
          "id": "expansion",
          "label": "Expansion tank",
          "observation": "The closed system has a working expansion tank, supported and charged to house pressure.",
          "defect": false
        },
        {
          "id": "sediment",
          "label": "Floor evidence",
          "observation": "Rusty water trails from the tank base and the floor beneath is wet — the tank itself is leaking.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "gas-call",
      "title": "The gas call",
      "prompt": "The smell is confirmed as a gas leak at the union. The homeowner asks you to 'just relight it after you tighten it — we've got guests tonight.' What do you do?",
      "objective": "Water heaters and combustion safety",
      "options": [
        "Tighten the union, relight, and check with a lighter flame around the joint",
        "Shut off the gas to the appliance, avoid creating any spark or flame, ventilate and get everyone out, and report the leak per utility/company procedure before any repair and leak test",
        "Open a window and keep working — small leaks dissipate"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A confirmed gas leak is an evacuation-and-report event: no flames, no relighting, no flame leak checks — ever. Shut off, ventilate, clear the space, report, then repair and pressure-test with approved methods. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "fixture-units",
      "title": "Fixture-unit count",
      "prompt": "Using the course's fixture-unit table (water closet 4, lavatory 1, bathtub/shower 2, kitchen sink 2, dishwasher 2, washing machine 4): a bathroom group plus kitchen and laundry totals one water closet, two lavatories, one tub/shower, one kitchen sink, one dishwasher, and one washing machine. What is the total fixture-unit count?",
      "objective": "Water supply sizing (fixture units)",
      "answer": 16,
      "unit": "fixture units",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Water closet 4 + two lavatories 2×1 = 2 + tub/shower 2 + kitchen sink 2 + dishwasher 2 + washing machine 4. Total = 4 + 2 + 2 + 2 + 2 + 4 = 16 fixture units. The supply is sized from this table total — never from a guess at 'how much water a house uses.'"
    },
    {
      "kind": "inspect",
      "id": "dwv-round",
      "title": "DWV rough-in round",
      "prompt": "Judge each rough-in finding: code defect to correct before inspection, or correct as it stands?",
      "objective": "DWV systems and venting",
      "items": [
        {
          "id": "slope",
          "label": "Drain slope",
          "observation": "The horizontal drain is sloped a steady 1/4 inch per foot toward the stack.",
          "defect": false
        },
        {
          "id": "s-trap",
          "label": "Trap type",
          "observation": "A sink drains through an S-trap straight down through the floor.",
          "defect": true
        },
        {
          "id": "vent-distance",
          "label": "Vent distance",
          "observation": "A fixture's vent connection is well beyond the maximum trap-arm distance for its pipe size.",
          "defect": true
        },
        {
          "id": "cleanout",
          "label": "Cleanout",
          "observation": "A cleanout is fitted at the base of the stack, accessible from the room.",
          "defect": false
        },
        {
          "id": "test-plug",
          "label": "Test evidence",
          "observation": "The system held its water test with no drop for the full test period, witnessed and logged.",
          "defect": false
        },
        {
          "id": "cross-connect",
          "label": "Cross-connection",
          "observation": "A handheld shower hose hangs below the tub rim with no backflow protection on the supply.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "pressure-test",
      "title": "Prove the supply work",
      "prompt": "Your supply repipe is complete. The homeowner wants the water back on for lunch. What proves the work first?",
      "objective": "Testing, documentation, and customer care",
      "options": [
        "Turn it on — a visual once-over found no drips on the dry pipes",
        "Pressure-test the system to code, hold and witness it, check every joint under pressure, then restore service and walk the homeowner through the shutoffs",
        "Turn it on slowly and tell them to call if they see water"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "close-call",
      "title": "Close the call",
      "prompt": "Which closing record meets the course standard?",
      "objective": "Testing, documentation, and customer care",
      "options": [
        "Materials used, tests performed and results, valve locations shown to the homeowner, and warranty noted on the ticket",
        "'Fixed leak' on the invoice",
        "A verbal promise to come back free if anything drips"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Water heater safety and combustion",
      "coverage": "full",
      "note": "The heater check and the gas-leak hard-fail teach the shut-off/evacuate/report sequence."
    },
    {
      "topic": "DWV design: slope, traps, and venting",
      "coverage": "full",
      "note": "The rough-in round judges S-traps, trap-arm distance, slope, and cleanouts."
    },
    {
      "topic": "Supply sizing by fixture units",
      "coverage": "applied",
      "note": "The fixture-unit calculation totals a real house group from the course table."
    },
    {
      "topic": "Backflow and cross-connection control",
      "coverage": "embedded",
      "note": "The submerged-hose finding tests cross-connection recognition."
    },
    {
      "topic": "Testing and documentation",
      "coverage": "applied",
      "note": "The pressure-test and closing steps test prove-it-before-service practice."
    }
  ]
};
