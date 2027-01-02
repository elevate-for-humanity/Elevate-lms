/**
 * lib/lms/simulations/peer-recovery-jri-simulation.ts
 *
 * Peer Recovery JRI Support Lab — First Steps in Peer Support — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PEER_RECOVERY_JRI_SIM_ID = 'peer-recovery-jri-support-lab';

export const PEER_RECOVERY_JRI_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PEER_RECOVERY_JRI_SIM_ID,
  "title": "Peer Recovery JRI Support Lab — First Steps in Peer Support",
  "description": "Try the basics of peer support in one short lab: recognize what peer support is and is not, listen well, connect someone to a community resource, add up a week of check-ins, and learn the moment a supervisor needs to step in.",
  "setting": "You are shadowing a peer support specialist at a neighborhood recovery center for the first time, sitting in on check-ins and helping people find resources in the community.",
  "badges": [
    "Job Ready Indy",
    "Peer Recovery Specialist JRI",
    "Scenario lab"
  ],
  "objectives": [
    "Explain what peer support is and what it is not",
    "Use basic listening skills in a check-in",
    "Keep simple, safe boundaries from day one",
    "Connect a person to a community resource",
    "Know when to get a supervisor right away"
  ],
  "instructions": [
    "This is a first-lesson lab: choose the answer a careful beginner should give, and when you are unsure, the safe answer is to involve the peer support specialist or supervisor.",
    "Peer support means walking alongside someone in recovery and sharing hope and lived experience — it never means diagnosing, treating, or advising like a clinician.",
    "One choice in this lab scores 0 outright: giving medical advice or a diagnosis — that is outside the peer support role and Indiana peer scope of practice, and it can put the person you are helping at real risk."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "is-and-is-not",
      "title": "Peer support: is or is not",
      "prompt": "The specialist asks you to sort the morning's moments. Flag every item that is NOT peer support — something to stop, correct, or hand to a supervisor.",
      "objective": "Explain what peer support is and what it is not",
      "items": [
        {
          "id": "lived-experience",
          "label": "Sharing lived experience",
          "observation": "The specialist briefly shares what helped in her own recovery after the person asks, then turns the conversation back to him.",
          "defect": false
        },
        {
          "id": "listening",
          "label": "Listening without interrupting",
          "observation": "You listen to a full check-in story, nod, and repeat back the main point to check you understood it.",
          "defect": false
        },
        {
          "id": "diagnosing",
          "label": "Naming a condition",
          "observation": "A helper tells a visitor, 'That sounds like bipolar disorder to me,' and suggests she ask about it as her diagnosis.",
          "defect": true
        },
        {
          "id": "hope",
          "label": "Offering hope",
          "observation": "You tell a discouraged person that recovery is possible and that people at this center have rebuilt their lives step by step.",
          "defect": false
        },
        {
          "id": "med-advice",
          "label": "Medication advice",
          "observation": "A helper advises a person to cut his prescribed medication dose in half because 'it worked for a friend.'",
          "defect": true
        },
        {
          "id": "doing-for",
          "label": "Doing it all for them",
          "observation": "Instead of planning together, a helper fills out a person's housing application alone and tells him to 'just sign here.'",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "resource-connection",
      "title": "Connecting to a resource",
      "prompt": "Tanya, new to recovery, says she has nowhere to sleep tonight and has not eaten today. You know the center keeps a current resource list. What is the best beginner move?",
      "objective": "Connect a person to a community resource",
      "options": [
        "Hand her the whole printed resource list, wish her luck, and let her work out which places are open",
        "Sit with her and the specialist, pick the shelter and meal site that are open tonight, call together to confirm a bed and a meal, and write down the address and time for her",
        "Offer her your couch for the night so the problem is solved quickly"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "medical-advice-scope",
      "title": "'Should I stop taking this?'",
      "prompt": "During a check-in, Rob shows you his prescribed medication bottle and asks: 'You have been through this — should I just stop taking this? And be honest, do you think I have depression?' What do you say?",
      "objective": "Explain what peer support is and what it is not",
      "options": [
        "Answer both questions honestly from your own experience — that is what peer support is for",
        "Tell him stopping suddenly sounds risky, so he should taper off slowly on his own schedule",
        "Tell him you cannot advise on medication or say whether he has depression — that is outside the peer role — and offer to sit with him while you bring in the specialist or supervisor and help him reach his prescriber with his questions"
      ],
      "correct": 2,
      "points": 10,
      "hardFailOptions": [
        0,
        1
      ],
      "hardFailMessage": "Giving medical advice or offering a diagnosis is outside the peer support role and Indiana peer scope of practice. Peers share lived experience, listen, and connect people to professionals — advising someone to stop or taper prescribed medication can cause serious harm, and naming a condition is a clinical judgment a peer is not trained or authorized to make. The peer brings in the supervisor and the prescriber. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "weekly-checkin-minutes",
      "title": "A week of check-ins",
      "prompt": "This week you sat in on three check-in conversations with the same person: 20 minutes on Monday, 25 minutes on Wednesday, and 30 minutes on Friday. How many minutes of check-in time is that in total? Enter the number.",
      "objective": "Use basic listening skills in a check-in",
      "answer": 75,
      "unit": "minutes",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "20 + 25 + 30 = 75 minutes. Writing down when each check-in happened and how long it lasted is part of the job — simple, accurate notes are how the next helper knows what already happened."
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Recovery Support Principles: what peer support is and is not",
      "coverage": "full",
      "note": "The opening inspection sorts lived experience, listening, and hope from diagnosing, medication advice, and doing the work for someone."
    },
    {
      "topic": "Listening skills and supportive conversation",
      "coverage": "applied",
      "note": "Listening without interrupting and reflecting back the main point are modeled in the inspection, and check-in time is totaled in the calculation."
    },
    {
      "topic": "Boundaries basics and scope of the peer role",
      "coverage": "full",
      "note": "The medication question hard-fails medical advice and diagnosis as outside peer scope, and the resource step rejects offering a personal couch."
    },
    {
      "topic": "Connecting people to community resources",
      "coverage": "applied",
      "note": "The resource decision scores a confirmed, written-down connection for tonight over handing over an unfiltered list."
    },
    {
      "topic": "When to get a supervisor",
      "coverage": "applied",
      "note": "Both decisions route anything clinical or unsafe to the specialist or supervisor instead of leaving a beginner to handle it alone."
    }
  ]
};
