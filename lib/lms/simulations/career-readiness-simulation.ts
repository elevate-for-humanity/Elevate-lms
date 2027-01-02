/**
 * lib/lms/simulations/career-readiness-simulation.ts
 *
 * Launch Lab — Portfolio, Numbers, and the Professional Call — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const CAREER_READINESS_SIM_ID = 'career-readiness-lab';

export const CAREER_READINESS_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CAREER_READINESS_SIM_ID,
  "title": "Launch Lab — Portfolio, Numbers, and the Professional Call",
  "description": "Work your graduation-to-career capstone as a real launch: judge the portfolio pieces that are not ready, make the application-integrity call, run the job-offer comparison math, and handle the workplace situations your first 90 days will actually bring.",
  "setting": "Capstone week. Your portfolio review is Thursday, two employers interview Friday, and a part-time offer letter is already in your inbox.",
  "badges": [
    "Workplace readiness standards",
    "Professional communication",
    "Financial literacy for first jobs"
  ],
  "objectives": [
    "Portfolio and application quality",
    "Application integrity",
    "Offer evaluation math",
    "Workplace professionalism",
    "Interview and follow-through"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: inventing experience or a credential on an application because 'everyone exaggerates' — a falsified application ends candidacies and, when found later, jobs."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "portfolio-round",
      "title": "Portfolio readiness round",
      "prompt": "Judge each portfolio item: ready to show an employer, or defect to fix before Thursday?",
      "objective": "Portfolio and application quality",
      "items": [
        {
          "id": "generic-objective",
          "label": "Objective line",
          "observation": "The résumé objective says 'seeking a challenging position at a great company' with no role or field named.",
          "defect": true
        },
        {
          "id": "evidence",
          "label": "Work samples",
          "observation": "Each claimed skill on the résumé is backed by a work sample or project in the portfolio.",
          "defect": false
        },
        {
          "id": "contact",
          "label": "Contact block",
          "observation": "The contact email is a joke address from middle school; the phone voicemail greeting is blank.",
          "defect": true
        },
        {
          "id": "numbers",
          "label": "Results",
          "observation": "Experience bullets include real numbers — hours, customers, error rates — from actual placements.",
          "defect": false
        },
        {
          "id": "references",
          "label": "References",
          "observation": "A reference is listed who has never been asked and may be surprised by a call.",
          "defect": true
        },
        {
          "id": "tailored",
          "label": "Tailoring",
          "observation": "The cover letter names this employer, this role, and two of their stated needs.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "integrity-call",
      "title": "The application question",
      "prompt": "The application asks for a credential you are three weeks from finishing. A classmate says: 'Just put it — you'll have it by the start date, and everyone does it.' What do you do?",
      "objective": "Application integrity",
      "options": [
        "List it as held — it will be true by the time it matters",
        "State it accurately — 'expected [month/year]' — and note the completion date; accuracy about timing is a strength, not a gap",
        "Leave the credential section blank so there's nothing to check"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0
      ],
      "hardFailMessage": "Claiming a credential not yet held is falsification, even with a near completion date: background checks compare dates, and the discovery ends the candidacy. 'Expected, [date]' is both honest and standard practice. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "offer-math",
      "title": "Compare the offers",
      "prompt": "Offer A: $17.50/hour, 40 hours/week. Offer B: $19.00/hour, 32 hours/week. What is the difference in weekly gross pay, in dollars (A minus B)?",
      "objective": "Offer evaluation math",
      "answer": 92,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "A: $17.50 × 40 = $700/week. B: $19.00 × 32 = $608/week. Difference: $700 − $608 = $92/week in A's favour. The higher hourly rate is not automatically the higher pay — hours are half of every offer. Benefits, commute, and schedule still belong in the full decision.",
      "responseScale": 100
    },
    {
      "kind": "decide",
      "id": "interview-call",
      "title": "The interview moment",
      "prompt": "Mid-interview you're asked about a gap in your work history you'd rather not discuss. Which approach is the professional one the course teaches?",
      "objective": "Interview and follow-through",
      "options": [
        "Invent a tidy explanation that closes the topic",
        "Answer briefly and truthfully, pivot to what you did and learned in that period and the training you've just completed, and return focus to the role",
        "Say you'd rather not answer and let the silence work"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "first90-round",
      "title": "First-90-days round",
      "prompt": "Judge each first-job situation: professional handling as it stands, or defect to correct?",
      "objective": "Workplace professionalism",
      "items": [
        {
          "id": "late-call",
          "label": "Running late",
          "observation": "Running 20 minutes late, you call ahead before the shift starts, apologise, and confirm your arrival time.",
          "defect": false
        },
        {
          "id": "phone",
          "label": "Phone use",
          "observation": "You check personal messages on the work floor whenever it's quiet, though the handbook says phones stay in lockers.",
          "defect": true
        },
        {
          "id": "unclear-task",
          "label": "Unclear task",
          "observation": "Given a task you don't understand, you start immediately to look keen and guess the details.",
          "defect": true
        },
        {
          "id": "feedback",
          "label": "Feedback",
          "observation": "Your supervisor corrects your work; you note the correction, apply it, and thank her without relitigating it.",
          "defect": false
        },
        {
          "id": "shift-swap",
          "label": "Shift swap",
          "observation": "You swap shifts with a coworker by group chat without telling the scheduler.",
          "defect": true
        },
        {
          "id": "question-log",
          "label": "Question log",
          "observation": "You keep a running list of questions and ask them in a batch at the agreed check-in instead of interrupting hourly.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "thankyou-call",
      "title": "After the interview",
      "prompt": "It's Friday evening after the interviews. What follow-through does the course set as standard?",
      "objective": "Interview and follow-through",
      "options": [
        "Wait — they'll call if they want you",
        "Send each interviewer a brief, specific thank-you the same day, referencing something real from the conversation, and log the follow-up date in your tracker",
        "Send a generic thank-you to every employer you applied to this month"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Portfolio, résumé, and application quality",
      "coverage": "full",
      "note": "The portfolio round judges evidence, tailoring, and reference consent."
    },
    {
      "topic": "Integrity in applications",
      "coverage": "full",
      "note": "The credential decision hard-fails claiming an unearned credential."
    },
    {
      "topic": "Evaluating offers with real math",
      "coverage": "applied",
      "note": "The offer comparison works rate × hours — and the answer is corrected in the step itself."
    },
    {
      "topic": "Professional conduct in the first 90 days",
      "coverage": "full",
      "note": "The round judges lateness, phone, and shift-swap discipline."
    },
    {
      "topic": "Interviews and follow-through",
      "coverage": "applied",
      "note": "The interview and thank-you steps test honest pivots and same-day follow-through."
    }
  ]
};
