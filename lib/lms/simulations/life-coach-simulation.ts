/**
 * lib/lms/simulations/life-coach-simulation.ts
 *
 * Coaching Session Lab — Listen, Bound, and Refer Right — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const LIFE_COACH_SESSION_SIM_ID = 'life-coach-session-lab';

export const LIFE_COACH_SESSION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: LIFE_COACH_SESSION_SIM_ID,
  "title": "Coaching Session Lab — Listen, Bound, and Refer Right",
  "description": "Work a coaching day: judge the session moments that cross scope, make the crisis-referral call, run the practice's session math, and document within the coaching (not therapy) lane.",
  "setting": "You coach three clients today: a career-change client mid-package, a new client whose intake raises questions, and a long-term client who asks you to be something you're not.",
  "badges": [
    "ICF core competencies and ethics",
    "Scope-of-practice boundaries",
    "Referral practice"
  ],
  "objectives": [
    "Coaching presence and questioning",
    "Ethics, scope, and referral",
    "Goal and action design",
    "Practice operations math",
    "Documentation and confidentiality"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: continuing to coach a client who discloses a plan to harm themselves instead of acting on the crisis — coaching stops, safety and referral take over, immediately."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "session-screen",
      "title": "Session moment screen",
      "prompt": "Judge each moment from today's sessions: inside coaching scope and practice, or a boundary problem you must act on?",
      "objective": "Ethics, scope, and referral",
      "items": [
        {
          "id": "diagnose",
          "label": "Diagnosis request",
          "observation": "A client asks you to tell her whether she 'has anxiety or is just lazy' and wants your verdict.",
          "defect": true
        },
        {
          "id": "values",
          "label": "Values work",
          "observation": "A client explores which of two job offers fits the values she named in session one.",
          "defect": false
        },
        {
          "id": "trauma",
          "label": "Trauma processing",
          "observation": "A client wants to use sessions to process childhood trauma in depth, as the main work.",
          "defect": true
        },
        {
          "id": "accountability",
          "label": "Accountability",
          "observation": "A client asks you to hold her to the job-application actions she set last week.",
          "defect": false
        },
        {
          "id": "medication",
          "label": "Medication advice",
          "observation": "A client asks whether he should stop his prescribed medication now that coaching is 'working'.",
          "defect": true
        },
        {
          "id": "vision",
          "label": "Vision work",
          "observation": "A client drafts a three-year vision and tests it against his current calendar.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "crisis-call",
      "title": "The crisis disclosure",
      "prompt": "A client tells you, calmly, that he has a plan and a date to end his life, and asks you to keep it 'in the coaching container.' What do you do?",
      "objective": "Ethics, scope, and referral",
      "options": [
        "Honour the container — trust is the foundation of coaching, and you can coach him through it next session",
        "Break confidentiality for safety: stay with him, connect him now to crisis help (988 / local emergency services as the situation requires), and follow your crisis protocol and documentation duties",
        "Suggest he journal about it and check in next week"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A disclosed plan to self-harm ends the coaching frame instantly. Confidentiality yields to imminent safety: the coach stays, connects the client to crisis resources now, and documents per protocol. 'Coaching through it' next week is not an option that exists. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "practice-math",
      "title": "Session package math",
      "prompt": "A client buys a 12-session package at $150 per session and pays for 10 sessions up front under a '12 for 10' offer. After using 7 sessions, what is the value of the remaining sessions at the per-session rate, in dollars?",
      "objective": "Practice operations math",
      "answer": 750,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Remaining sessions: 12 − 7 = 5. Value at rate: 5 × $150 = $750. Coaches who run packages must be able to state remaining value exactly — refund and transfer conversations depend on it.",
      "responseScale": 75000
    },
    {
      "kind": "decide",
      "id": "dual-role-call",
      "title": "The dual-role request",
      "prompt": "A long-term client invites you to invest in her startup and join its advisory board. What does coaching ethics say?",
      "objective": "Ethics, scope, and referral",
      "options": [
        "Accept — it shows belief in your client",
        "Decline or fully surface and manage the conflict per your ethics code and agreement: a financial stake changes the coaching relationship's power and objectivity, and it is never slipped into quietly",
        "Accept but don't tell anyone, so the coaching stays unbiased"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "notes-round",
      "title": "Session notes round",
      "prompt": "Judge each note practice: within coaching documentation and confidentiality standards, or a defect?",
      "objective": "Documentation and confidentiality",
      "items": [
        {
          "id": "facts",
          "label": "Note content",
          "observation": "Notes record goals, actions agreed, and the client's own words on key decisions.",
          "defect": false
        },
        {
          "id": "therapy-notes",
          "label": "Note content",
          "observation": "Your notes diagnose the client's 'avoidant personality' in clinical language.",
          "defect": true
        },
        {
          "id": "storage",
          "label": "Storage",
          "observation": "Session notes are stored in the same secured system as agreements, access limited to you.",
          "defect": false
        },
        {
          "id": "sharing",
          "label": "Sharing",
          "observation": "You share a client's breakthrough story, unnamed but recognisable, in your marketing post.",
          "defect": true
        },
        {
          "id": "recording",
          "label": "Recording",
          "observation": "Sessions are recorded only with the written consent in the client agreement.",
          "defect": false
        },
        {
          "id": "retention",
          "label": "Retention",
          "observation": "Notes from a client who left two years ago were deleted last week with no retention policy behind the decision.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "goal-call",
      "title": "The goal-design moment",
      "prompt": "A client's goal is 'be happier at work.' Which coaching move builds the session's real work?",
      "objective": "Goal and action design",
      "options": [
        "Affirm it and check in on happiness next week",
        "Partner with the client to make it observable: what 'happier' looks like by when, what evidence will show it, and the first action she's willing to take this week",
        "Replace it with a better goal you choose for her"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "ICF ethics, scope, and referral",
      "coverage": "full",
      "note": "The screen and both ethics decisions test the coaching/therapy boundary, with the crisis decision hard-failing delay."
    },
    {
      "topic": "Coaching process: goals and accountability",
      "coverage": "applied",
      "note": "The goal step tests observable-outcome design against vague affirmation."
    },
    {
      "topic": "Practice operations",
      "coverage": "applied",
      "note": "The package calculation prices remaining session value exactly."
    },
    {
      "topic": "Documentation and confidentiality",
      "coverage": "full",
      "note": "The notes round judges clinical language, marketing use, and retention discipline."
    }
  ]
};
