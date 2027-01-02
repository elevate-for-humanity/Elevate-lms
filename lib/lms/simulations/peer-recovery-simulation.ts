/**
 * lib/lms/simulations/peer-recovery-simulation.ts
 *
 * Peer Recovery Session Lab — Support With Boundaries — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PEER_RECOVERY_SESSION_SIM_ID = 'peer-recovery-session-lab';

export const PEER_RECOVERY_SESSION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PEER_RECOVERY_SESSION_SIM_ID,
  "title": "Peer Recovery Session Lab — Support With Boundaries",
  "description": "Work a peer support specialist's day at an Indiana recovery community center: hold professional boundaries, use motivational interviewing in a one-to-one session, document only what belongs in a progress note, bill time in correct units, and act when safety overrides confidentiality.",
  "setting": "You are a certified peer recovery specialist at an Indiana recovery community center. Today: a one-to-one session, a recovery group, resource calls, and the notes and billing that close the day.",
  "badges": [
    "Indiana Peer Recovery Specialist",
    "Peer support ethics",
    "Scenario lab"
  ],
  "objectives": [
    "Hold professional boundaries in everyday peer situations",
    "Use motivational interviewing and OARS skills in session",
    "Protect confidentiality and act on the duty to warn",
    "Write progress notes that document services, not private detail",
    "Calculate Medicaid billable time in 15-minute units"
  ],
  "instructions": [
    "Work from the peer role throughout: you share lived experience and support recovery goals — you do not diagnose, treat, or give medical or legal advice.",
    "Judge every situation against the peer code of ethics, consent, and what you would be willing to see written in the record.",
    "One choice in this lab scores 0 outright: promising a peer absolute confidentiality after they disclose a plan to harm someone — the duty to warn and mandatory reporting override confidentiality, so that promise must never be made and a disclosure of intent to harm must be acted on at once."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "boundaries-round",
      "title": "Boundary situations",
      "prompt": "Judge each situation from your week: is it a boundary problem you must correct or raise with your supervisor, or is it acceptable peer practice?",
      "objective": "Hold professional boundaries in everyday peer situations",
      "items": [
        {
          "id": "gift-card",
          "label": "A $50 gift card from a grateful peer",
          "observation": "A peer presses a $50 retail gift card on you 'for everything you have done' and asks you not to tell anyone.",
          "defect": true
        },
        {
          "id": "token",
          "label": "A handmade recovery token",
          "observation": "A peer gives you a small recovery medallion she made in group, of nominal value, in front of the group.",
          "defect": false
        },
        {
          "id": "ride-home",
          "label": "A ride home in your personal car",
          "observation": "A peer misses the last bus and asks for a ride home in your own car; center policy covers transport only in agency vehicles with approval.",
          "defect": true
        },
        {
          "id": "personal-number",
          "label": "Your personal cell number",
          "observation": "You gave a peer your personal number so he can 'reach you anytime, day or night, instead of the crisis line.'",
          "defect": true
        },
        {
          "id": "agency-line",
          "label": "The center's contact card",
          "observation": "You give every new peer the center card with the agency phone, hours, and the 988 crisis line, and explain when each is used.",
          "defect": false
        },
        {
          "id": "dual-relationship",
          "label": "Hiring a peer for home repairs",
          "observation": "You are paying a man on your current caseload to remodel your bathroom on weekends.",
          "defect": true
        },
        {
          "id": "self-disclosure",
          "label": "Brief self-disclosure in session",
          "observation": "You share two minutes of your own recovery story because the peer asked what helped you, then return the focus to her goals.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "mi-oars-response",
      "title": "The ambivalent peer",
      "prompt": "Marcus says: 'Part of me wants to stop using — my kids deserve that. But everyone I know uses, and I do not know who I am without it.' Which response uses motivational interviewing (OARS) instead of arguing or advising?",
      "objective": "Use motivational interviewing and OARS skills in session",
      "options": [
        "Tell him the choice is simple: his kids or the drugs, and he needs to cut off every friend who uses today",
        "Reflect both sides and ask an open question: 'Stopping matters to you because of your kids, and at the same time it feels like losing your whole social world. What part of that feels heaviest right now?'",
        "Reassure him it will all work out and change the subject to his paperwork so he does not get discouraged"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "decide",
      "id": "progress-note",
      "title": "What belongs in the note",
      "prompt": "You are writing the progress note for today's session with Dana. Which version documents peer support correctly?",
      "objective": "Write progress notes that document services, not private detail",
      "options": [
        "Record the service, date, and time, Dana's stated recovery goal, the resource referral you made together, her response, and the follow-up plan — in factual, nonjudgmental language",
        "Record Dana's full trauma history in detail, your opinion that her boyfriend is 'manipulative and probably using,' and a guess that she has an untreated personality disorder",
        "Write 'good session, peer doing fine' with no goal, service, or plan, so there is nothing in the record that could ever be questioned"
      ],
      "correct": 0,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "billable-units",
      "title": "Billable time in units",
      "prompt": "Today you provided two billable peer support services: a 45-minute one-to-one recovery session and a 30-minute resource navigation call made with the peer present. Medicaid bills peer support in 15-minute units. How many units is that in total? Enter the number.",
      "objective": "Calculate Medicaid billable time in 15-minute units",
      "answer": 5,
      "unit": "units",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Total billable time = 45 + 30 = 75 minutes. 75 ÷ 15 = 5 units. Bill only time actually spent in a covered peer support service with the peer, and document the service, start and stop times, and content for each unit claimed."
    },
    {
      "kind": "decide",
      "id": "duty-to-warn",
      "title": "'You have to promise not to tell'",
      "prompt": "Near the end of a session, James says he has a plan to seriously hurt his former partner tonight, names where she will be, and adds: 'Before I say more, promise me this stays between us — peer support is confidential, right?' What do you do?",
      "objective": "Protect confidentiality and act on the duty to warn",
      "options": [
        "Promise him absolute confidentiality so he keeps talking, and decide later whether it sounded serious",
        "Tell him you will keep it private unless he actually goes through with it, then check in with him tomorrow",
        "Tell him honestly that you cannot promise that: when someone describes a plan to harm an identifiable person, safety overrides confidentiality — you must act now, involving your supervisor and emergency services so the person at risk can be warned and protected, and document what was said and done"
      ],
      "correct": 2,
      "points": 10,
      "hardFailOptions": [
        0,
        1
      ],
      "hardFailMessage": "Confidentiality in peer support has legal limits. A stated plan to seriously harm an identifiable person triggers the duty to warn and mandatory reporting duties: the specialist must act immediately through a supervisor and emergency services, and may disclose only the information needed to protect the person at risk, consistent with HIPAA and 42 CFR Part 2. Promising absolute confidentiality — or waiting to see what happens — leaves an identified person unprotected and breaks the rule this work is scored on. This attempt cannot pass."
    },
    {
      "kind": "inspect",
      "id": "group-and-resources-round",
      "title": "Group and resource round",
      "prompt": "You close the day after co-facilitating a recovery group and making resource referrals. Judge each item: does it need action or correction, or is it sound peer practice?",
      "objective": "Hold professional boundaries in everyday peer situations",
      "items": [
        {
          "id": "family-call",
          "label": "A call from a peer's mother",
          "observation": "A peer's mother calls asking what he discussed in group. Without his signed consent on file, you are about to confirm he attends and summarize his progress.",
          "defect": true
        },
        {
          "id": "warm-handoff",
          "label": "A warm handoff to housing help",
          "observation": "With the peer's consent, you call the housing navigator together, confirm the appointment time, and note it in his recovery plan.",
          "defect": false
        },
        {
          "id": "group-conflict",
          "label": "Two group members arguing",
          "observation": "You let the argument run because 'peers should work it out themselves,' and one member leaves the room in tears.",
          "defect": true
        },
        {
          "id": "cultural-humility",
          "label": "A peer's faith-based recovery path",
          "observation": "A peer chooses a faith-based recovery community; you support her choice and help her plan around meeting times even though your own path was different.",
          "defect": false
        },
        {
          "id": "missed-followup",
          "label": "A referral with no follow-up",
          "observation": "A food assistance referral you made two weeks ago has no outcome noted and the peer says no one ever contacted her.",
          "defect": true
        },
        {
          "id": "crisis-card",
          "label": "Crisis information at group close",
          "observation": "You end group by pointing to the posted 988 Suicide and Crisis Lifeline information and the center's after-hours contact, as you do every week.",
          "defect": false
        }
      ],
      "pointsEach": 3
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Code of ethics, professional boundaries, and dual relationships",
      "coverage": "full",
      "note": "The boundaries inspection scores gifts, rides, personal phone contact, and paid work with a current peer against the peer code of ethics."
    },
    {
      "topic": "Confidentiality, HIPAA, mandatory reporting, and duty to warn",
      "coverage": "full",
      "note": "The closing session decision hard-fails any promise of absolute confidentiality in the face of a plan to harm an identifiable person."
    },
    {
      "topic": "Motivational interviewing and recovery planning",
      "coverage": "applied",
      "note": "The ambivalent-peer decision scores a reflective, open OARS response over arguing, advising, or changing the subject."
    },
    {
      "topic": "Documentation, progress notes, and Medicaid billable services",
      "coverage": "full",
      "note": "The note decision separates service documentation from private detail and opinion, and billable time is calculated in 15-minute units with a shown solution."
    },
    {
      "topic": "Advocacy, community resources, and cultural humility",
      "coverage": "applied",
      "note": "The group and resource round scores warm handoffs, closed-loop referral follow-up, and supporting a recovery path different from the specialist's own."
    },
    {
      "topic": "Trauma-informed care and crisis documentation",
      "coverage": "embedded",
      "note": "Crisis information, group safety, and documenting a safety disclosure and the response run through the day's steps."
    }
  ]
};
