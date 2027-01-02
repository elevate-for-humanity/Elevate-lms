/**
 * lib/lms/simulations/solar-simulation.ts
 *
 * Install Lab — Assess, Calculate, Mount, and Commission Safely — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const SOLAR_INSTALL_SIM_ID = 'solar-install-lab';

export const SOLAR_INSTALL_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: SOLAR_INSTALL_SIM_ID,
  "title": "Install Lab — Assess, Calculate, Mount, and Commission Safely",
  "description": "Work a residential rooftop install day: assess the site findings that change the design, make the fall-protection call, run the string-sizing calculation, and commission the system to standard.",
  "setting": "Crew of three, single-storey home, 8.0 kW planned array. Shingles are 6 years old; the service is 200 A. You are the lead installer for the day.",
  "badges": [
    "NEC Article 690/705",
    "OSHA fall protection 1926 Subpart M",
    "NABCEP PV installation domains"
  ],
  "objectives": [
    "Site assessment and structural readiness",
    "Fall protection and electrical safety",
    "System sizing calculations",
    "Mounting and weatherproofing",
    "Commissioning and customer handover"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: stepping onto the roof without fall protection connected because 'it's a low roof and a quick look' — falls are the leading killer in construction and the rule has no quick-look exception."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "site-assessment",
      "title": "Site assessment findings",
      "prompt": "Judge each finding: does it change the design or stop the install until resolved, or is it fine as planned?",
      "objective": "Site assessment and structural readiness",
      "items": [
        {
          "id": "shading",
          "label": "Shading",
          "observation": "A neighbour's oak shades the south array field from 2 p.m. onward in winter.",
          "defect": true
        },
        {
          "id": "roof-age",
          "label": "Roof condition",
          "observation": "Shingles are 6 years old, flat, with no curling or soft spots underfoot.",
          "defect": false
        },
        {
          "id": "attic",
          "label": "Attic structure",
          "observation": "Attic inspection shows a cracked rafter directly under the planned array's middle row.",
          "defect": true
        },
        {
          "id": "panel-space",
          "label": "Service panel",
          "observation": "The 200 A panel has the breaker spaces the interconnection design requires.",
          "defect": false
        },
        {
          "id": "vent",
          "label": "Roof vent",
          "observation": "A plumbing vent sits inside the planned array outline and is not on the plan set.",
          "defect": true
        },
        {
          "id": "orientation",
          "label": "Orientation",
          "observation": "The main roof face is due south at a pitch inside the design's assumed range.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "fall-call",
      "title": "The fall-protection call",
      "prompt": "Your apprentice heads for the ladder with the tape measure, harness on but lanyard over his shoulder, saying he'll clip in 'once he's up there and set.' What do you do?",
      "objective": "Fall protection and electrical safety",
      "options": [
        "Let him — he's experienced on roofs and it's one quick measurement",
        "Stop him: 100% tie-off from the moment of exposure — anchor and connection are established before the roof edge risk begins, per the site fall plan",
        "Clip in for him when you go up in a few minutes"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "OSHA fall protection on a residential roof is not a sometime control: the exposure begins at the ladder's top, so connection begins there too. 'Quick look' falls are exactly how experienced roofers die. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "string-sizing",
      "title": "String sizing check",
      "prompt": "The design uses modules at 41.2 V open-circuit (Voc) each, and the inverter's maximum input is 600 V. Temperature correction is already applied in the 41.2 V figure the plan uses. What is the maximum whole number of modules in one string?",
      "objective": "System sizing calculations",
      "answer": 14,
      "unit": "modules",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "600 ÷ 41.2 = 14.56, so a maximum of 14 whole modules (14 × 41.2 = 576.8 V, inside the limit; 15 × 41.2 = 618 V, over it). String sizing is always rounded down to stay inside the inverter limit."
    },
    {
      "kind": "inspect",
      "id": "mount-round",
      "title": "Mounting and weatherproofing round",
      "prompt": "Judge each installation observation: defect to correct before panels cover it, or correct as it stands?",
      "objective": "Mounting and weatherproofing",
      "items": [
        {
          "id": "flashing",
          "label": "Flashing",
          "observation": "Each attachment is flashed so water sheds over the shingle course below it.",
          "defect": false
        },
        {
          "id": "missed-rafter",
          "label": "Attachment",
          "observation": "One lag missed the rafter and is set in decking only, marked to be left 'since it's one of forty'.",
          "defect": true
        },
        {
          "id": "sealant-only",
          "label": "Waterproofing",
          "observation": "A penetration relies on surface sealant alone with no flashing.",
          "defect": true
        },
        {
          "id": "torque",
          "label": "Torque marks",
          "observation": "Rail hardware is torqued to spec and paint-marked, row by row.",
          "defect": false
        },
        {
          "id": "wire-management",
          "label": "Wire management",
          "observation": "Module leads are clipped up clear of the roof surface along the whole row.",
          "defect": false
        },
        {
          "id": "gap",
          "label": "Row gap",
          "observation": "One row's modules are racked visibly out of plane against the string line.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "commission-call",
      "title": "Commissioning decision",
      "prompt": "Strings test at expected voltage and polarity, grounding continuity passes, labels and rapid-shutdown are verified, and monitoring is live. The homeowner asks you to skip the walkthrough because they're leaving. What completes the job correctly?",
      "objective": "Commissioning and customer handover",
      "options": [
        "Commission, and complete the handover anyway in the time available: shutdown procedure, monitoring login, and documents left and sent — the walkthrough is part of the deliverable",
        "Commission and leave — the paperwork is in the office if they want it",
        "Leave the system off until they have time for a walkthrough next month"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "shock-call",
      "title": "The damaged-conductor call",
      "prompt": "During cleanup you find a module lead with insulation cut through to the conductor, in full sun. What is the safe sequence?",
      "objective": "Fall protection and electrical safety",
      "options": [
        "Tape it now and note it for the office",
        "Treat it as energised (PV conductors are live in light): keep clear, shade/cover the module or open the string disconnect per procedure, and have the damaged lead properly repaired or replaced before commissioning that string",
        "Cut the damaged section out and twist-splice it so the string is whole"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Site and structural assessment",
      "coverage": "full",
      "note": "The assessment judges shading, structure, and plan mismatches before a hole is drilled."
    },
    {
      "topic": "Fall protection and PV electrical safety",
      "coverage": "full",
      "note": "The tie-off decision hard-fails; the damaged-conductor step tests live-in-light discipline."
    },
    {
      "topic": "System design calculations",
      "coverage": "applied",
      "note": "The string-sizing calculation works Voc against the inverter limit, rounded down."
    },
    {
      "topic": "Mounting, flashing, and weatherproofing",
      "coverage": "full",
      "note": "The mount round judges flashing, rafter attachment, and wire management before cover-up."
    },
    {
      "topic": "Commissioning and handover",
      "coverage": "applied",
      "note": "The closing step tests test-verify-label-hand-over as one deliverable."
    }
  ]
};
