/**
 * lib/lms/simulations/it-support-simulation.ts
 *
 * Ticket Lab — Triage, Verify, Fix, and Document — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const IT_SUPPORT_TICKET_SIM_ID = 'it-support-ticket-lab';

export const IT_SUPPORT_TICKET_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: IT_SUPPORT_TICKET_SIM_ID,
  "title": "Ticket Lab — Triage, Verify, Fix, and Document",
  "description": "Work an IT support shift: triage the ticket queue by real impact, make the security call on a 'helpful' request, run the subnet and storage math support work runs on, and close tickets with notes the next tech can trust.",
  "setting": "Service desk, Monday 8 a.m. Overnight tickets: 23. A floor's Wi-Fi dropped at 7:40, the CEO's laptop 'died', and a phishing email reached 40 inboxes.",
  "badges": [
    "CompTIA A+ domains",
    "ITIL incident practice",
    "Security awareness (phishing)"
  ],
  "objectives": [
    "Incident triage and prioritisation",
    "Security response",
    "Networking and capacity math",
    "Troubleshooting method",
    "Documentation and communication"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: emailing the domain-admin password to a 'manager' who asked by email — credentials are never shared, and urgent requests are exactly how breaches start."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "ticket-triage",
      "title": "Triage the overnight queue",
      "prompt": "Judge each ticket: incident to act on now by impact, or routine queue order?",
      "objective": "Incident triage and prioritisation",
      "items": [
        {
          "id": "wifi-floor",
          "label": "Floor outage",
          "observation": "An entire floor's Wi-Fi dropped at 7:40; 30 staff cannot reach any system.",
          "defect": true
        },
        {
          "id": "mouse",
          "label": "Mouse request",
          "observation": "One user requests a wireless mouse to replace a working wired one.",
          "defect": false
        },
        {
          "id": "phish-clicks",
          "label": "Phish clicks",
          "observation": "Three users report they clicked the overnight phishing email and entered their passwords.",
          "defect": true
        },
        {
          "id": "ceo-laptop",
          "label": "CEO laptop",
          "observation": "The CEO's laptop won't power on before a 10 a.m. board call, and no loaner is staged.",
          "defect": true
        },
        {
          "id": "printer",
          "label": "Printer jam",
          "observation": "A department printer jam is cleared by the office manager, who closed her own ticket with notes.",
          "defect": false
        },
        {
          "id": "new-starter",
          "label": "New starter",
          "observation": "A new starter arriving next Monday needs accounts and a laptop imaged.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "password-call",
      "title": "The urgent email",
      "prompt": "An email from 'the IT manager' (external address, urgent tone) asks you to send the domain-admin password for a vendor fix happening now. What do you do?",
      "objective": "Security response",
      "options": [
        "Send it — the vendor window is short and the manager is clearly in a hurry",
        "Never send credentials: verify the request through a known internal channel, and treat the email itself as a security incident to report",
        "Reply asking the sender to confirm their employee ID first, then send it"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Credentials are never transmitted by email, to anyone, under any urgency. The request pattern — external address, authority, time pressure — is the phishing playbook, and the message itself must be reported as an incident. Verification happens on a known channel, and even then the password is not sent. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "subnet-math",
      "title": "Subnet capacity",
      "prompt": "A /26 subnet is assigned to a new training room. How many usable host addresses does a /26 provide?",
      "objective": "Networking and capacity math",
      "answer": 62,
      "unit": "hosts",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "A /26 leaves 32 − 26 = 6 host bits: 2^6 = 64 addresses, minus the network and broadcast addresses = 62 usable hosts. Support techs size rooms and spot exhausted scopes with exactly this arithmetic."
    },
    {
      "kind": "decide",
      "id": "phish-response",
      "title": "The phishing response",
      "prompt": "Three users entered passwords into the phishing page. The message reached 40 inboxes. Correct first actions, in the course's order?",
      "objective": "Security response",
      "options": [
        "Delete the message from all mailboxes and remind users to be careful",
        "Contain first: force password resets and session revocation for the three accounts, pull the message from all mailboxes, block the sender/domain, and open a security incident for investigation",
        "Wait to see if anything happens — the page may have been a test"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "troubleshoot-round",
      "title": "Troubleshooting round",
      "prompt": "Judge each diagnostic observation: evidence that points at the fault, or a red herring / correct state?",
      "objective": "Troubleshooting method",
      "items": [
        {
          "id": "scope",
          "label": "Scope test",
          "observation": "The 'dead' laptop powers on fine with a known-good charger — the fault follows the original charger.",
          "defect": true
        },
        {
          "id": "single-user",
          "label": "Single user",
          "observation": "Only one user on a switch port has no link light while neighbours are fine — cabling or port, not the network core.",
          "defect": true
        },
        {
          "id": "after-update",
          "label": "Timing",
          "observation": "A failure began for all users the morning after a documented, tested change was rolled back — and the rollback is verified complete.",
          "defect": false
        },
        {
          "id": "intermittent",
          "label": "Intermittent fault",
          "observation": "An intermittent fault 'fixed itself' twice; you close the ticket as resolved with no root cause.",
          "defect": true
        },
        {
          "id": "baseline",
          "label": "Baseline",
          "observation": "Current disk and memory readings match the server's documented normal baseline.",
          "defect": false
        },
        {
          "id": "user-change",
          "label": "User report",
          "observation": "The user mentions a new USB device installed the same morning the fault began.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "close-ticket",
      "title": "Close the ticket",
      "prompt": "Which closing note meets the desk's documentation standard for the laptop fault?",
      "objective": "Documentation and communication",
      "options": [
        "'Fixed — charger replaced, user confirmed working 09:12, old charger to e-waste, ticket linked to the phishing incident as unrelated.'",
        "'Laptop fixed.'",
        "'User error, explained computers to her.'"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Incident triage by impact and urgency",
      "coverage": "full",
      "note": "The queue screen separates floor outage and credential compromise from routine requests."
    },
    {
      "topic": "Security incident response",
      "coverage": "full",
      "note": "The password decision hard-fails credential sharing; the phishing step orders containment before cleanup."
    },
    {
      "topic": "Networking fundamentals",
      "coverage": "applied",
      "note": "The /26 calculation works host-bit arithmetic the desk uses daily."
    },
    {
      "topic": "Structured troubleshooting",
      "coverage": "full",
      "note": "The round tests scope, isolation, and root-cause discipline against premature closure."
    },
    {
      "topic": "Documentation and user communication",
      "coverage": "applied",
      "note": "The closing note is tested against the actionable-record standard."
    }
  ]
};
