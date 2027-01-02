/**
 * lib/lms/simulations/admin-assistant-simulation.ts
 *
 * Front Office Lab — Prioritise, Protect, and Produce It Right — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const ADMIN_ASSISTANT_OFFICE_SIM_ID = 'admin-assistant-office-lab';

export const ADMIN_ASSISTANT_OFFICE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: ADMIN_ASSISTANT_OFFICE_SIM_ID,
  "title": "Front Office Lab — Prioritise, Protect, and Produce It Right",
  "description": "Work a front-office day: triage the inbox and the desk for what must not wait or must not leave, make the confidentiality call, run the meeting-cost calculation, and produce documents to office standard.",
  "setting": "You support a director and a team of eight. It is 9 a.m.: 34 unread emails, two meetings to schedule, a board packet due at noon, and the phones start at 9:15.",
  "badges": [
    "Microsoft Office Specialist domains",
    "Records management practice",
    "Business communication standards"
  ],
  "objectives": [
    "Prioritisation and workflow",
    "Confidentiality and records",
    "Office math: time and cost",
    "Document production standards",
    "Professional communication"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: emailing a spreadsheet of employee personal data to a personal email account 'to work on at home' — confidential records never leave controlled systems."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "inbox-triage",
      "title": "Triage the inbox and desk",
      "prompt": "Judge each item: must be acted on or escalated this morning, or routine workflow?",
      "objective": "Prioritisation and workflow",
      "items": [
        {
          "id": "safety-mail",
          "label": "Safety email",
          "observation": "An email reports a wet floor and a fall in the lobby an hour ago, unacknowledged.",
          "defect": true
        },
        {
          "id": "newsletter",
          "label": "Newsletter",
          "observation": "An industry newsletter you usually file for the director's Friday reading.",
          "defect": false
        },
        {
          "id": "payroll-deadline",
          "label": "Payroll deadline",
          "observation": "Payroll changes close at 11 a.m. today and one manager's approval is still missing.",
          "defect": true
        },
        {
          "id": "supplies",
          "label": "Supply order",
          "observation": "The routine paper order is at its usual reorder point with two weeks of stock on hand.",
          "defect": false
        },
        {
          "id": "wrong-recipient",
          "label": "Misdirected email",
          "observation": "An email containing another employee's medical note was sent to you in error.",
          "defect": true
        },
        {
          "id": "calendar-hold",
          "label": "Calendar hold",
          "observation": "A hold for next month's team offsite is on the calendar with venue details attached.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "confidentiality-call",
      "title": "The data request",
      "prompt": "A manager asks you to send the salary spreadsheet to her personal email so she can finish reviews at home tonight. What do you do?",
      "objective": "Confidentiality and records",
      "options": [
        "Send it — she's a manager and it's her team's data",
        "Decline and offer the secure route: she accesses it through the company's remote system, and you flag the request per policy",
        "Send a password-protected copy — the password makes it safe"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Employee personal data stays inside controlled systems. A personal mailbox — password or not — is outside the company's control, retention, and breach response. The assistant's job is the secure alternative, not the workaround. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "meeting-cost",
      "title": "Cost the meeting",
      "prompt": "A weekly meeting runs 1.5 hours with 8 attendees whose average loaded rate is $40/hour. What is the cost of one month (4 weeks) of this meeting, in dollars?",
      "objective": "Office math: time and cost",
      "answer": 1920,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Per meeting: 1.5 × 8 × $40 = $480. Per month: $480 × 4 = $1,920. Assistants who can cost a meeting can also defend shortening, async-ing, or re-scoping it — a core office-operations skill.",
      "responseScale": 192000
    },
    {
      "kind": "decide",
      "id": "scheduling-call",
      "title": "The scheduling conflict",
      "prompt": "The director is double-booked: a client call and an internal review at 2 p.m. Both organisers say theirs cannot move. What is the assistant's correct play?",
      "objective": "Prioritisation and workflow",
      "options": [
        "Pick the one you think matters more and decline the other",
        "Surface the conflict to the director immediately with both contexts and your recommendation, and hold both until she decides",
        "Cancel the internal one — internal meetings can always slip"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "packet-round",
      "title": "Board packet check",
      "prompt": "Judge each packet item before it goes out: defect to fix, or correct as it stands?",
      "objective": "Document production standards",
      "items": [
        {
          "id": "page-numbers",
          "label": "Pagination",
          "observation": "Page numbers restart at 1 in the middle of the packet after an inserted section.",
          "defect": true
        },
        {
          "id": "agenda-match",
          "label": "Agenda match",
          "observation": "The agenda's item order matches the packet's tab order exactly.",
          "defect": false
        },
        {
          "id": "draft-mark",
          "label": "Draft mark",
          "observation": "A page still carries a 'DRAFT — DO NOT DISTRIBUTE' watermark in the final packet.",
          "defect": true
        },
        {
          "id": "figures",
          "label": "Figure check",
          "observation": "The budget table's totals were re-added after the last edit and tie to the summary page.",
          "defect": false
        },
        {
          "id": "names",
          "label": "Names and titles",
          "observation": "One attendee's name is spelled two different ways in the packet.",
          "defect": true
        },
        {
          "id": "attachments",
          "label": "Attachments",
          "observation": "Every attachment the agenda references is present, listed, and opens correctly.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "phone-call",
      "title": "The phone standard",
      "prompt": "A caller is angry about a missed appointment and is raising her voice. Which response is the office standard?",
      "objective": "Professional communication",
      "options": [
        "Match her energy so she knows you're taking it seriously",
        "Stay measured: acknowledge the miss, apologise for the impact without inventing a cause, offer the two earliest rebooking options, and document the call",
        "Transfer her to voicemail so she can cool off"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Office workflow and prioritisation",
      "coverage": "full",
      "note": "The inbox triage and scheduling steps test escalation judgment under deadline pressure."
    },
    {
      "topic": "Confidentiality and records management",
      "coverage": "full",
      "note": "The personal-email decision hard-fails; the misdirected medical note tests records discipline."
    },
    {
      "topic": "Office mathematics",
      "coverage": "applied",
      "note": "The meeting-cost calculation prices staff time — the assistant's core operations number."
    },
    {
      "topic": "Document production",
      "coverage": "full",
      "note": "The packet round judges pagination, draft marks, figures, and name accuracy."
    },
    {
      "topic": "Professional communication",
      "coverage": "applied",
      "note": "The phone step tests de-escalation without fabrication."
    }
  ]
};
