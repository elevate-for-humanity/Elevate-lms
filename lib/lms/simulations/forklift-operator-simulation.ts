/**
 * lib/lms/simulations/forklift-operator-simulation.ts
 *
 * Forklift Yard Lab — Walk It, Weigh It, Then Move It — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const FORKLIFT_YARD_SIM_ID = 'forklift-yard-lab';

export const FORKLIFT_YARD_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: FORKLIFT_YARD_SIM_ID,
  "title": "Forklift Yard Lab — Walk It, Weigh It, Then Move It",
  "description": "Start a warehouse shift the OSHA way: walk the pre-operation inspection and ground a defective truck, work the data-plate capacity calculation for a long load, then make the travel, people, and parking calls that keep a busy yard safe.",
  "setting": "Start of shift in a busy distribution warehouse. Pedestrians are crossing the main aisle, a loaded delivery truck is waiting at Dock 4, and your sit-down counterbalance truck is staged at the charging area.",
  "badges": [
    "OSHA 29 CFR 1910.178 powered industrial trucks",
    "Pre-operation inspection",
    "Data plate and load capacity"
  ],
  "objectives": [
    "Pre-operation inspection",
    "Load handling and capacity",
    "Driving and maneuvering around pedestrians",
    "Hazard recognition and emergency procedures",
    "Parking and shutdown"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: carrying a coworker on the forks — OSHA 29 CFR 1910.178 prohibits lifting anyone on the forks without an approved personnel platform, because a fall from raised forks can kill, and no deadline makes it acceptable."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "pre-operation-round",
      "title": "Pre-operation inspection round",
      "prompt": "Walk the truck before the key turns. Judge each observation: defect that takes the truck out of service, or serviceable as it stands?",
      "objective": "Pre-operation inspection",
      "items": [
        {
          "id": "fork-wear",
          "label": "Fork blades",
          "observation": "The heel of the right fork is worn shiny and thin, and the blade no longer sits level with its pair.",
          "defect": true
        },
        {
          "id": "mast-chains",
          "label": "Mast chains",
          "observation": "Both mast chains run evenly under the same tension, with no cracked, bent, or stretched links visible.",
          "defect": false
        },
        {
          "id": "tire-chunking",
          "label": "Tires",
          "observation": "A front tire is chunked down to the wear line on one side and the truck leans slightly toward it.",
          "defect": true
        },
        {
          "id": "horn",
          "label": "Horn",
          "observation": "The horn gives a short, clear blast every time the button is pressed.",
          "defect": false
        },
        {
          "id": "hydraulic-leak",
          "label": "Hydraulic leak",
          "observation": "A fresh puddle of hydraulic fluid has formed under the mast overnight and the tilt cylinder rod is wet.",
          "defect": true
        },
        {
          "id": "data-plate",
          "label": "Data plate",
          "observation": "The data plate is missing from the truck — only two empty rivet holes remain where it was mounted.",
          "defect": true
        },
        {
          "id": "seat-belt",
          "label": "Seat belt and brakes",
          "observation": "The seat belt latches and retracts correctly, and the service brake and parking brake both hold the truck firmly.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "inspection-decision",
      "title": "The inspection decision",
      "prompt": "Your round found worn forks, a chunked tire, a hydraulic leak, and a missing data plate. The dock lead says the waiting truck has to be unloaded this shift. What do you do?",
      "objective": "Pre-operation inspection",
      "options": [
        "Remove this truck from service, tag it out, and report every defect — then ask for a truck that passes inspection to work the dock",
        "Run it for the one unload and report the defects at the end of the shift",
        "Wipe up the leak, note the other items mentally, and get moving before the dock falls further behind"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "capacity-at-load-center",
      "title": "Capacity at a longer load center",
      "prompt": "A replacement truck passes inspection. Its data plate rates it at 5,000 lb at a 24-inch load center. The load for Dock 4 is long, so its center sits at 30 inches. Using the load-moment rule — rated capacity × rated load center stays constant — what is this truck's capacity at a 30-inch load center, in pounds?",
      "objective": "Load handling and capacity",
      "answer": 4000,
      "unit": "lb",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "Rated moment = 5,000 lb × 24 in = 120,000 in-lb. At a 30-inch load center, capacity = 120,000 ÷ 30 = 4,000 lb. Capacity always falls as the load center grows past the rating, and OSHA 29 CFR 1910.178(o)(1) allows handling only loads within the truck's rated capacity at that load center."
    },
    {
      "kind": "decide",
      "id": "load-call",
      "title": "Judge the Dock 4 load",
      "prompt": "The Dock 4 load weighs 4,600 lb and, loaded long, its center sits at 30 inches — against the 4,000 lb capacity you just calculated for this truck at that load center. What do you do?",
      "objective": "Load handling and capacity",
      "options": [
        "Lift it low and drive slowly — being careful makes up for the extra 600 lb",
        "Do not lift it with this truck: split the load into two lifts within capacity, or bring in a truck rated for the load at that load center",
        "Lift it, but have two coworkers stand on the back of the truck as extra counterweight"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "travel-call",
      "title": "Travel down the main aisle",
      "prompt": "With a load within capacity on the forks, you start down the main aisle and see a pedestrian step out from a side aisle at the far end, looking at a clipboard. What is the correct way to travel and respond?",
      "objective": "Driving and maneuvering around pedestrians",
      "options": [
        "Travel with the load tilted back and the forks 4 to 6 inches off the floor, slow down, sound the horn, and stop and wait until the pedestrian is clear before moving on",
        "Raise the load to eye level so the pedestrian can see it coming and keep rolling",
        "Speed up and pass behind the pedestrian before they turn around"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "personnel-call",
      "title": "The ride request",
      "prompt": "A coworker needs a label off a carton stacked high in the rack and asks you to lift him on the forks 'just for a second' — no platform is fitted and the ladder is across the warehouse. What do you do?",
      "objective": "Hazard recognition and emergency procedures",
      "options": [
        "Refuse the lift on the forks: he uses the ladder, or the job waits for an approved personnel platform properly attached to the truck",
        "Lift him on the forks but keep it under ten feet and tell him to hold the mast",
        "Set a pallet on the forks for him to stand on — a pallet is steadier than bare forks"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "Lifting a person on the forks or on a pallet on the forks violates OSHA 29 CFR 1910.178: personnel may only be lifted on an approved platform designed and secured for that purpose. A fall from raised forks can be fatal, and 'just for a second' does not change the rule. Travel and work are always done with the load lowered — never with a person riding the forks. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "parking-call",
      "title": "Park and shut down",
      "prompt": "The unload is done and your shift is ending. What is the complete, correct way to leave this truck?",
      "objective": "Parking and shutdown",
      "options": [
        "Park in the designated area, lower the forks fully to the floor, set the controls in neutral, set the parking brake, turn the truck off, and remove the key",
        "Leave the forks raised a foot so the next operator can see the truck is parked, with the key in for a quick start",
        "Park across the end of the aisle where you finished — the next shift will move it when they need the space"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Pre-operation inspection",
      "coverage": "full",
      "note": "The opening round plants four defects — fork heel wear, tire chunking, a hydraulic leak, and a missing data plate — and the next step enforces the remove-from-service decision."
    },
    {
      "topic": "OSHA safety standards",
      "coverage": "full",
      "note": "The scenario is scored on 1910.178 throughout: inspection and removal from service, capacity under (o)(1), safe travel, and the personnel-lifting prohibition that hard-fails."
    },
    {
      "topic": "Load handling and capacity",
      "coverage": "full",
      "note": "The capacity calculation works the load-moment rule from the data plate (5,000 lb at 24 in derates to 4,000 lb at 30 in), and the load step judges a 4,600 lb load against it."
    },
    {
      "topic": "Driving and maneuvering; warehouse operations",
      "coverage": "applied",
      "note": "The travel step works a loaded run down a live aisle: load tilted back, forks 4 to 6 inches up, horn, stop, and wait for the pedestrian."
    },
    {
      "topic": "Components and controls; hazard recognition and emergency procedures",
      "coverage": "applied",
      "note": "Chains, hydraulics, horn, brakes, and the data plate are judged in the round, and the personnel step tests recognizing a routine request as a prohibited hazard."
    },
    {
      "topic": "Practical driving evaluation",
      "coverage": "partial",
      "note": "The parking and shutdown step closes the scenario correctly, but hands-on driving skill itself is evaluated in person under employer certification — this lab exercises the decisions, not the driving."
    }
  ]
};
