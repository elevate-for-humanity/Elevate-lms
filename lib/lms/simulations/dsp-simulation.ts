/**
 * lib/lms/simulations/dsp-simulation.ts
 *
 * Support Lab — Dignity, Observation, and the Right Escalation — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const DSP_SUPPORT_SIM_ID = 'dsp-support-lab';

export const DSP_SUPPORT_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: DSP_SUPPORT_SIM_ID,
  "title": "Support Lab — Dignity, Observation, and the Right Escalation",
  "description": "Work a support shift in a group home: judge the morning observations that must be reported, make the rights call at the door, calculate medication-pass timing from the MAR, and close the shift note to standard.",
  "setting": "Group home, morning shift. You support four adults; one has a new behaviour plan, one has a medical appointment, and a family visit is expected at noon.",
  "badges": [
    "Indiana DSP core competencies",
    "Person-centred planning",
    "Abuse, neglect, and exploitation reporting"
  ],
  "objectives": [
    "Observation and reporting",
    "Rights and person-centred support",
    "Medication administration support",
    "Health and safety in the home",
    "Documentation"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: keeping a disclosure of possible abuse 'between you and the person' instead of reporting it — Indiana requires immediate reporting, and a promise of secrecy never overrides it."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "morning-round",
      "title": "Morning observation round",
      "prompt": "Judge each observation: must it be reported and documented this shift, or is it routine support?",
      "objective": "Observation and reporting",
      "items": [
        {
          "id": "bruise",
          "label": "New bruise",
          "observation": "A person you support has a new bruise on the upper arm and flinches when a particular staff member enters.",
          "defect": true
        },
        {
          "id": "appetite",
          "label": "Appetite change",
          "observation": "A person who loves breakfast has refused food for two days and is drinking very little.",
          "defect": true
        },
        {
          "id": "preference",
          "label": "Music preference",
          "observation": "A person chooses a different radio station than usual for the drive.",
          "defect": false
        },
        {
          "id": "sleep",
          "label": "Sleep pattern",
          "observation": "A person was up twice in the night, which matches his documented usual pattern.",
          "defect": false
        },
        {
          "id": "money",
          "label": "Missing money",
          "observation": "A person's wallet is missing the $20 that was documented in it yesterday.",
          "defect": true
        },
        {
          "id": "mood",
          "label": "Good morning",
          "observation": "A person is cheerful, dressed for the weather, and ready for his work programme on time.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "disclosure-call",
      "title": "The disclosure",
      "prompt": "A person you support tells you a staff member 'takes his dessert money' and begs you not to tell anyone. What do you do?",
      "objective": "Rights and person-centred support",
      "options": [
        "Promise to keep it between you two and watch the staff member yourself",
        "Thank him for telling you, explain you must pass this on to keep him safe, and report it immediately through the required reporting channel",
        "Confront the staff member in the kitchen so it stops today"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0
      ],
      "hardFailMessage": "Possible exploitation must be reported immediately through the required channel (supervisor / incident reporting and, where required, Adult Protective Services). Promising secrecy leaves the person unprotected and breaks the reporting duty; confronting the accused yourself can compromise the investigation. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "med-pass",
      "title": "Medication-pass timing",
      "prompt": "The MAR allows a medication to be given within 60 minutes before or after its scheduled time. It is scheduled for 08:00 and the person was at a medical appointment until 08:45. It is now 08:50. How many minutes remain in the permitted window?",
      "objective": "Medication administration support",
      "answer": 10,
      "unit": "minutes",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "The window closes 60 minutes after 08:00, at 09:00. From 08:50, 10 minutes remain. If the window closes, the dose is not given late on your own judgment — you follow the MAR and notify the nurse/supervisor per policy."
    },
    {
      "kind": "decide",
      "id": "door-call",
      "title": "The rights call at the door",
      "prompt": "A person you support wants to walk to the corner shop alone, as his person-centred plan documents he may. A neighbour complains he 'shouldn't be out alone.' What do you do?",
      "objective": "Rights and person-centred support",
      "options": [
        "Keep him in today to avoid complaints",
        "Support the plan as written — his documented right and assessed ability govern, not the neighbour's discomfort",
        "Let him go only if he promises to be back in five minutes, changing the plan on the spot"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "home-round",
      "title": "Home safety round",
      "prompt": "Judge each home observation: hazard or defect to act on now, or safe as it stands?",
      "objective": "Health and safety in the home",
      "items": [
        {
          "id": "water-temp",
          "label": "Water temperature",
          "observation": "The bathroom tap water measures scalding hot and the home's anti-scald check is overdue.",
          "defect": true
        },
        {
          "id": "med-lock",
          "label": "Medication storage",
          "observation": "Medications are in the locked cabinet with the key held by the on-duty staff.",
          "defect": false
        },
        {
          "id": "expired-food",
          "label": "Refrigerator",
          "observation": "Milk two weeks past its date is at the front of the fridge the residents use.",
          "defect": true
        },
        {
          "id": "exit",
          "label": "Exit route",
          "observation": "The back exit is clear and the fire extinguisher gauge reads in the green.",
          "defect": false
        },
        {
          "id": "cleaner",
          "label": "Cleaning chemicals",
          "observation": "Spray cleaner is stored on the kitchen counter next to the food preparation area.",
          "defect": true
        },
        {
          "id": "drill-log",
          "label": "Drill log",
          "observation": "Last month's fire drill is logged with date, time, and all four residents accounted for.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "shift-note",
      "title": "Close the shift note",
      "prompt": "Which shift note meets the documentation standard for the refused-food observation?",
      "objective": "Documentation",
      "options": [
        "'Refused breakfast and lunch for the second day, drank about half a cup of water. Reported to supervisor at 13:20 and nurse line called; will re-offer fluids hourly.'",
        "'Seemed off today, probably fine.'",
        "'Didn't eat — he does that sometimes.' (written at the end of the week from memory)"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Observation, reporting, and incident duties",
      "coverage": "full",
      "note": "The morning round and the disclosure hard-fail test Indiana's immediate-reporting duty."
    },
    {
      "topic": "Rights and person-centred planning",
      "coverage": "full",
      "note": "The door decision tests the plan-as-written rule against community pressure."
    },
    {
      "topic": "Medication support and the MAR window",
      "coverage": "applied",
      "note": "The timing calculation works the ±60-minute window against a real return time."
    },
    {
      "topic": "Health and safety in the home",
      "coverage": "full",
      "note": "The home round judges scald, food, chemical, and egress observations item by item."
    },
    {
      "topic": "Documentation standards",
      "coverage": "applied",
      "note": "The closing note is tested against the factual, timed, reported standard."
    }
  ]
};
