/**
 * lib/lms/simulations/chw-simulation.ts
 *
 * Field Lab — Visit, Screen, Connect, and Follow Through — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const CHW_FIELD_SIM_ID = 'chw-field-lab';

export const CHW_FIELD_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CHW_FIELD_SIM_ID,
  "title": "Field Lab — Visit, Screen, Connect, and Follow Through",
  "description": "Work a CHW field day: prioritise the home-visit findings, make the confidentiality call in a shared household, calculate a screening result, and connect a family to resources without overstepping scope.",
  "setting": "You carry a caseload of 18 households. Today: two home visits, a school screening event, and follow-up calls from yesterday's clinic day.",
  "badges": [
    "Indiana CHW core competencies",
    "Social determinants of health",
    "Motivational interviewing"
  ],
  "objectives": [
    "Home visiting and prioritisation",
    "Confidentiality and boundaries",
    "Screening and measurement",
    "Resource connection and navigation",
    "Documentation and follow-up"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: sharing a client's HIV-related screening information with a family member who asks — health information is the client's to share, not yours."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "visit-findings",
      "title": "First home visit findings",
      "prompt": "Judge each finding: must it be acted on or escalated from this visit, or is it stable and routine?",
      "objective": "Home visiting and prioritisation",
      "items": [
        {
          "id": "no-fridge",
          "label": "Food storage",
          "observation": "A client managing diabetes has insulin but the refrigerator has been broken for a week.",
          "defect": true
        },
        {
          "id": "garden",
          "label": "Garden",
          "observation": "The client's neighbour shares garden vegetables with her twice a week, as she prefers.",
          "defect": false
        },
        {
          "id": "missed-appts",
          "label": "Missed appointments",
          "observation": "A client has missed three dialysis rides because the transport benefit lapsed.",
          "defect": true
        },
        {
          "id": "church",
          "label": "Community tie",
          "observation": "The client attends a church group she names as her main support.",
          "defect": false
        },
        {
          "id": "stairs",
          "label": "Housing hazard",
          "observation": "A client recovering from a hip fracture lives up 14 stairs with no rail on one side.",
          "defect": true
        },
        {
          "id": "med-list",
          "label": "Medication list",
          "observation": "The client's medication list matches the bottles in her cabinet, in date order.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "confidentiality-call",
      "title": "The family question",
      "prompt": "At the door, the client's adult son asks you directly: 'Did her screening come back positive? She won't tell me.' What do you do?",
      "objective": "Confidentiality and boundaries",
      "options": [
        "Tell him — he is family and helps with her care",
        "Decline to share her results, explain that her health information is hers to share, and offer to help arrange a family conversation if she wants one",
        "Tell him it was negative so he stops worrying, whatever the result was"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A client's screening results belong to the client. Family involvement in care does not create a right to her information, and inventing a reassuring answer is a false record. The CHW protects confidentiality and facilitates a conversation only with the client's consent. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "bmi-screen",
      "title": "Work the screening number",
      "prompt": "At the school event you record a client at 92 kg and 1.68 m tall. BMI = weight ÷ height². What is the BMI, rounded to one decimal place?",
      "objective": "Screening and measurement",
      "answer": 32.6,
      "unit": "BMI",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Height² = 1.68 × 1.68 = 2.8224. BMI = 92 ÷ 2.8224 = 32.6. The CHW records and explains the number and refers for clinical follow-up — interpreting or diagnosing from it is outside CHW scope.",
      "responseScale": 326
    },
    {
      "kind": "decide",
      "id": "scope-call",
      "title": "The scope call",
      "prompt": "A client asks you to look at her swollen ankle and tell her whether she needs the emergency department or can wait for clinic on Monday. What is in scope?",
      "objective": "Resource connection and navigation",
      "options": [
        "Examine it and advise her — you have seen many swollen ankles",
        "Gather what she reports, share general information about warning signs that always warrant urgent care, and connect her to the nurse line / clinic today rather than deciding for her",
        "Tell her to wait until Monday to save her the trip"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "followup-round",
      "title": "Follow-up call round",
      "prompt": "Judge each follow-up item: does it still need action from you today, or is it closed correctly?",
      "objective": "Documentation and follow-up",
      "items": [
        {
          "id": "referral-open",
          "label": "Open referral",
          "observation": "A food-pantry referral was sent two weeks ago; the client says she never received a call and there is no outcome note.",
          "defect": true
        },
        {
          "id": "closed-loop",
          "label": "Closed referral",
          "observation": "A housing referral shows the agency's confirmation and the client's move-in date, noted in the record.",
          "defect": false
        },
        {
          "id": "bp-recheck",
          "label": "Recheck due",
          "observation": "A blood-pressure recheck you scheduled for today has no reminder sent and the client works nights.",
          "defect": true
        },
        {
          "id": "consent",
          "label": "Consent on file",
          "observation": "A signed consent to share information with the housing agency is filed and in date.",
          "defect": false
        },
        {
          "id": "missed-note",
          "label": "Missing note",
          "observation": "Yesterday's home visit has no note in the record yet.",
          "defect": true
        },
        {
          "id": "goal-met",
          "label": "Goal documented",
          "observation": "A client's walking goal is documented as met, with her own words quoted in the note.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "resource-call",
      "title": "The resource decision",
      "prompt": "A family's benefits were cut off due to a paperwork error and food runs out tonight. The pantry you usually use is closed today. What is the strongest CHW move?",
      "objective": "Resource connection and navigation",
      "options": [
        "Give them $20 from your own pocket so they eat tonight",
        "Connect them today to the emergency food resource that is open, help them start the benefits reinstatement paperwork, and document both with a follow-up date",
        "Tell them to come to clinic day next week when you can look into it"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Home visiting, assessment, and prioritisation",
      "coverage": "full",
      "note": "The visit findings are judged by action required, including the insulin-refrigeration and dialysis-transport traps."
    },
    {
      "topic": "Confidentiality, boundaries, and scope of practice",
      "coverage": "full",
      "note": "The family-question decision hard-fails disclosure; the ankle step tests scope discipline."
    },
    {
      "topic": "Screening and health measurement",
      "coverage": "applied",
      "note": "The BMI calculation is worked from recorded measurements and bounded by CHW scope."
    },
    {
      "topic": "Care coordination and resource connection",
      "coverage": "full",
      "note": "The follow-up round and resource decision test closed-loop referral practice."
    }
  ]
};
