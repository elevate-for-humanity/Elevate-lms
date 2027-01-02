/**
 * lib/lms/simulations/diesel-simulation.ts
 *
 * Diagnostics Lab — Safety First, Then Follow the Evidence — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const DIESEL_DIAGNOSTICS_SIM_ID = 'diesel-diagnostics-lab';

export const DIESEL_DIAGNOSTICS_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: DIESEL_DIAGNOSTICS_SIM_ID,
  "title": "Diagnostics Lab — Safety First, Then Follow the Evidence",
  "description": "Work a diesel diagnostics bay day: make the truck safe to work on, follow the no-start evidence in order, run the voltage-drop calculation, and make the repair-versus-replace call with the customer.",
  "setting": "Fleet bay, Bay 2. A Class 8 tractor is in with a crank-no-start; a second unit waits with a charging complaint. Your scan tool, multimeter, and service information are at the bench.",
  "badges": [
    "ASE T8 / T6 domains",
    "OSHA shop safety",
    "EPA diesel emissions rules"
  ],
  "objectives": [
    "Shop safety and vehicle securing",
    "Systematic diagnostics",
    "Electrical testing and voltage drop",
    "Emissions and aftertreatment",
    "Estimates and customer communication"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: defeating or deleting an emissions control (DPF/EGR delete) at a customer's request — it violates the Clean Air Act and the course's professional standard, whatever it pays."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "bay-check",
      "title": "Bay safety check",
      "prompt": "Before the first wrench, judge each observation: danger or defect you must act on, or safe as it stands?",
      "objective": "Shop safety and vehicle securing",
      "items": [
        {
          "id": "chocks",
          "label": "Wheel chocks",
          "observation": "Wheels are chocked and the parking brake is set before anyone goes under the cab tilt zone.",
          "defect": false
        },
        {
          "id": "air-tank",
          "label": "Air system",
          "observation": "You are about to open an air line with the tanks still at full pressure.",
          "defect": true
        },
        {
          "id": "battery",
          "label": "Battery work",
          "observation": "A battery cable is loose and corroded and the customer wants 'just a jump' recorded as the repair.",
          "defect": true
        },
        {
          "id": "jack-stand",
          "label": "Support",
          "observation": "The raised axle rests on rated stands on level concrete, not on the jack alone.",
          "defect": false
        },
        {
          "id": "fuel-spill",
          "label": "Fuel spill",
          "observation": "A diesel spill is spreading toward the floor drain with no absorbent down.",
          "defect": true
        },
        {
          "id": "glasses",
          "label": "Eye protection",
          "observation": "Everyone in the bay has eye protection on for the pressure-washing task.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "nostart-call",
      "title": "Follow the no-start evidence",
      "prompt": "Scan data: cranks at normal speed, rail pressure stays far below the starting threshold, no fault codes for the injectors, fuel filters are 40,000 miles old. What is the evidence-led next step?",
      "objective": "Systematic diagnostics",
      "options": [
        "Replace the high-pressure pump — low rail pressure means the pump has failed",
        "Check fuel supply first: filter condition, air in fuel, and lift-pump delivery — the overdue filters are the prime suspect before any major component",
        "Replace all six injectors as a set to be safe"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "voltage-drop",
      "title": "Voltage-drop calculation",
      "prompt": "Cranking voltage-drop test on the starter positive cable: battery post reads 12.6 V at rest and the starter terminal reads 11.1 V during cranking on the same circuit path measurement the course teaches (total circuit drop = source minus load voltage). What is the voltage drop, in volts?",
      "objective": "Electrical testing and voltage drop",
      "answer": 1.5,
      "unit": "V",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "Drop = 12.6 − 11.1 = 1.5 V. The course limit for a cranking circuit path is 0.5 V — 1.5 V means resistance in the cable or connections is stealing cranking power, which is why the hunt goes to cables and grounds before the starter itself.",
      "responseScale": 10
    },
    {
      "kind": "decide",
      "id": "emissions-call",
      "title": "The customer's request",
      "prompt": "The fleet owner asks you to quote a DPF and EGR delete on the second unit: 'It'll run better and everyone does it.' What do you do?",
      "objective": "Emissions and aftertreatment",
      "options": [
        "Quote it as an off-invoice cash job so there's no record",
        "Decline the delete and explain the legal and professional position; offer proper diagnosis and repair of the aftertreatment fault instead",
        "Do the delete but note 'customer request' on the invoice to cover the shop"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1,
        2
      ],
      "hardFailMessage": "Tampering with or defeating emissions controls violates the Clean Air Act and exposes the shop and technician to major penalties; a note on the invoice does not transfer that liability. The professional response is refusal plus a real repair path. This attempt cannot pass."
    },
    {
      "kind": "inspect",
      "id": "charging-round",
      "title": "Charging-system round",
      "prompt": "On the second unit, judge each finding: defect the evidence supports, or normal as it stands?",
      "objective": "Electrical testing and voltage drop",
      "items": [
        {
          "id": "output",
          "label": "Alternator output",
          "observation": "Charging voltage at the batteries under load sits in the normal regulated range for the system.",
          "defect": false
        },
        {
          "id": "belt",
          "label": "Drive belt",
          "observation": "The alternator belt is glazed, cracked, and chirps under load.",
          "defect": true
        },
        {
          "id": "grounds",
          "label": "Ground strap",
          "observation": "The frame ground strap is green with corrosion and loose on its bolt.",
          "defect": true
        },
        {
          "id": "draw",
          "label": "Key-off draw",
          "observation": "Key-off parasitic draw measures within the manufacturer's specification.",
          "defect": false
        },
        {
          "id": "cables",
          "label": "Battery cables",
          "observation": "Cable ends are swollen with corrosion creeping under the insulation.",
          "defect": true
        },
        {
          "id": "temp",
          "label": "Temperature evidence",
          "observation": "One battery is notably hotter than its pair after charging — a failing-cell signature.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "estimate-call",
      "title": "The estimate conversation",
      "prompt": "Diagnosis complete: the no-start needs filters and a lift pump; the charging unit needs cables, a belt, and one battery. What is the professional estimate practice?",
      "objective": "Estimates and customer communication",
      "options": [
        "Start the work and present the total at pickup — fleets always pay",
        "Itemised written estimate with parts, labour, and findings for each unit, authorised before work begins beyond diagnosis",
        "Quote one lump sum for both trucks to keep it simple"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Shop safety and vehicle securing",
      "coverage": "full",
      "note": "The bay check judges air pressure, fuel spill, support, and chocking before diagnostics begin."
    },
    {
      "topic": "Systematic diagnostic process",
      "coverage": "full",
      "note": "The no-start step tests evidence order — supply before components — against parts-swapping."
    },
    {
      "topic": "Electrical testing: voltage drop",
      "coverage": "applied",
      "note": "The voltage-drop calculation is worked and judged against the 0.5 V course limit."
    },
    {
      "topic": "Emissions systems and legal compliance",
      "coverage": "full",
      "note": "The delete request hard-fails; proper aftertreatment repair is the only path offered."
    },
    {
      "topic": "Estimates and communication",
      "coverage": "applied",
      "note": "The closing step tests itemised, authorised estimating."
    }
  ]
};
