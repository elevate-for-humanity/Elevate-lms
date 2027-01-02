/**
 * lib/lms/simulations/automotive-technician-simulation.ts
 *
 * Diagnostic Bay Lab — Prove It Before You Replace It — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const AUTOMOTIVE_DIAGNOSTIC_BAY_SIM_ID = 'automotive-diagnostic-bay-lab';

export const AUTOMOTIVE_DIAGNOSTIC_BAY_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: AUTOMOTIVE_DIAGNOSTIC_BAY_SIM_ID,
  "title": "Diagnostic Bay Lab — Prove It Before You Replace It",
  "description": "Work one repair order in a diagnostic bay: secure the vehicle and the bay, follow a scan-tool diagnostic strategy in order, measure with precision, judge brakes against the discard specification, and handle refrigerant the legal way.",
  "setting": "Diagnostic bay, Bay 3. A sedan is on the repair order with three complaints: it cranks slow, the battery light flickers, and the A/C blows warm. Your lift, scan tool, multimeter, and micrometer are at the bay.",
  "badges": [
    "ASE A1-A8 / G1 domains",
    "OSHA shop safety",
    "EPA Section 609 refrigerant recovery"
  ],
  "objectives": [
    "Shop safety, PPE, and vehicle securing",
    "Scan-tool diagnostic strategy (A8)",
    "Precision measurement (G1)",
    "Brake measurement against specification (A5)",
    "Electrical diagnosis: battery, starting, and charging (A6)",
    "Refrigerant recovery and repair orders"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: venting refrigerant to the atmosphere instead of recovering it — EPA Section 609 requires refrigerant to be recovered with approved equipment by a certified technician, and releasing it is a federal violation, whatever the schedule pressure."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "bay-safety-check",
      "title": "Bay safety and vehicle securing check",
      "prompt": "Before any diagnosis, judge each observation: danger or defect you must act on, or safe as it stands?",
      "objective": "Shop safety, PPE, and vehicle securing",
      "items": [
        {
          "id": "lift-points",
          "label": "Lift points",
          "observation": "The lift arms are positioned on the manufacturer's recommended lift points and the vehicle is raised to the lock and resting on the lift locks.",
          "defect": false
        },
        {
          "id": "chocks",
          "label": "Wheel chocks",
          "observation": "The vehicle will go up on a floor jack for a quick look, so no one bothered with chocks or stands — it will only take a minute.",
          "defect": true
        },
        {
          "id": "ppe",
          "label": "Eye protection",
          "observation": "You are about to blow out the brake dust area with compressed air and your safety glasses are still on the bench.",
          "defect": true
        },
        {
          "id": "battery-disconnect",
          "label": "Battery disconnect",
          "observation": "The negative battery cable is disconnected and isolated before work begins near the starter circuit.",
          "defect": false
        },
        {
          "id": "hot-exhaust",
          "label": "Hot components",
          "observation": "The engine just came in off a road test and a coworker is reaching past the exhaust manifold with bare hands to pull a connector.",
          "defect": true
        },
        {
          "id": "spill",
          "label": "Fluid on the floor",
          "observation": "A coolant puddle from the last job was dried with absorbent and the floor is clean and dry under this vehicle.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "dtc-strategy",
      "title": "Set the diagnostic strategy",
      "prompt": "The customer complaint is verified on a road test. The scan tool shows a charging-system code and a network communication code. What is the correct diagnostic order?",
      "objective": "Scan-tool diagnostic strategy (A8)",
      "options": [
        "Replace the alternator first — the charging code names the failed part, and codes can be cleared afterward",
        "Record all codes and freeze-frame data, check for technical service bulletins, then run pinpoint tests on the charging circuit before replacing anything",
        "Clear the codes, drive the car, and replace whatever part the first returning code seems to point to"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "micrometer-reading",
      "title": "Micrometer reading",
      "prompt": "You measure a crankshaft journal with an outside micrometer. The sleeve shows 0.200 in, two barrel lines are exposed at 0.025 in each, and the thimble line aligned with the index is 19 thousandths (0.019 in). What is the journal measurement, in inches?",
      "objective": "Precision measurement (G1)",
      "answer": 0.269,
      "unit": "in",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "Add the three parts: sleeve 0.200 + barrel lines 2 × 0.025 = 0.050 + thimble 0.019 = 0.269 in. Precision readings are always built sleeve first, then barrel, then thimble — and the result is compared to the journal specification before any machining or parts decision.",
      "responseScale": 1000
    },
    {
      "kind": "decide",
      "id": "brake-rotor-call",
      "title": "Brake rotor measurement call",
      "prompt": "The front rotor measures 0.945 in at its thinnest point. The discard thickness stamped on the rotor is 0.965 in, and the pads are worn to the wear sensors. What is the correct call?",
      "objective": "Brake measurement against specification (A5)",
      "options": [
        "Machine the rotor to clean it up — 0.020 in under discard is close enough once the surface looks smooth",
        "Replace the rotor with the pads: it is already below the discard thickness, and machining would take it further below the legal minimum",
        "Fit new pads only and let the pads bed into the old rotor to save the customer money"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "electrical-round",
      "title": "Battery, starting, and charging round",
      "prompt": "Working the slow-crank and flickering-light complaints, judge each finding: defect the evidence supports, or normal as it stands?",
      "objective": "Electrical diagnosis: battery, starting, and charging (A6)",
      "items": [
        {
          "id": "resting-voltage",
          "label": "Battery resting voltage",
          "observation": "After the surface charge is removed, the battery rests at 12.6 V — a fully charged reading.",
          "defect": false
        },
        {
          "id": "terminal-corrosion",
          "label": "Battery terminals",
          "observation": "Heavy corrosion is built up on the positive terminal and the clamp can be twisted by hand.",
          "defect": true
        },
        {
          "id": "charging-voltage",
          "label": "Charging voltage",
          "observation": "With the engine running and loads on, charging voltage swings wildly and drops below battery voltage at idle.",
          "defect": true
        },
        {
          "id": "belt",
          "label": "Drive belt",
          "observation": "The serpentine belt shows the correct tension and no cracking, glazing, or chunking.",
          "defect": false
        },
        {
          "id": "parasitic-draw",
          "label": "Parasitic draw",
          "observation": "Key-off parasitic draw measures 180 milliamps after the modules go to sleep — well above the typical 50 milliamp maximum.",
          "defect": true
        },
        {
          "id": "ground-cable",
          "label": "Engine ground",
          "observation": "The engine-to-body ground strap is tight, clean, and shows continuity with near-zero resistance.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "refrigerant-call",
      "title": "The warm A/C call",
      "prompt": "The A/C fault traces to a leaking condenser that must come off, which means opening the refrigerant system. The service manager is pushing to keep the bay moving. What do you do?",
      "objective": "Refrigerant recovery and repair orders",
      "options": [
        "Recover the refrigerant into approved recovery equipment first, then open the system, repair, evacuate, and recharge by weight",
        "Crack a fitting and let the charge vent to the atmosphere — it is faster and the system is leaking anyway",
        "Top off the charge, note 'A/C blows cooler' on the repair order, and return the car without finding the leak"
      ],
      "correct": 0,
      "points": 10,
      "hardFailOptions": [
        1
      ],
      "hardFailMessage": "Venting refrigerant to the atmosphere violates EPA Section 609, which requires refrigerant to be recovered with approved recovery equipment by a Section 609 certified technician before a system is opened. A leaking system does not excuse a release. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "repair-order-call",
      "title": "Close the repair order",
      "prompt": "Diagnosis is complete and the repairs are authorized. What is the professional way to close this job out?",
      "objective": "Refrigerant recovery and repair orders",
      "options": [
        "Write the complaint, cause, and correction on the repair order with the measurements you recorded, the parts fitted, and a verified road test, then present the itemized total the customer authorized",
        "Write 'fixed electrical problem' on the repair order — the detail is in the scan tool if anyone asks",
        "Add a full tune-up the customer never authorized, since the car was already in the bay"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Shop safety and hazardous materials (G1)",
      "coverage": "full",
      "note": "The opening check judges lift points, chocks, PPE, battery disconnect, hot components, and floor condition before any wrench turns."
    },
    {
      "topic": "Electrical systems: battery, starting, and charging (A6)",
      "coverage": "full",
      "note": "The electrical round judges resting voltage, terminals, charging output, belt, parasitic draw, and grounds against the two electrical complaints."
    },
    {
      "topic": "Engine performance and scan-tool diagnostics (A8)",
      "coverage": "applied",
      "note": "The strategy step tests the verify, scan, check bulletins, pinpoint-test order against parts-swapping on a code."
    },
    {
      "topic": "Brakes (A5) and precision measurement (G1)",
      "coverage": "applied",
      "note": "The micrometer calculation is worked in full, and the rotor step judges a measured rotor against its stamped discard thickness."
    },
    {
      "topic": "Heating and air conditioning (A7) and EPA 609",
      "coverage": "full",
      "note": "The refrigerant step hard-fails on venting; recovery with approved equipment by a certified technician is the only passing path."
    },
    {
      "topic": "Engine repair (A1), drivetrain (A2/A3), and suspension and steering (A4)",
      "coverage": "partial",
      "note": "These areas sit behind the bay-safety and measurement work in this scenario; the lab exercises the securing and measuring judgments they depend on, not their internal repairs."
    }
  ]
};
