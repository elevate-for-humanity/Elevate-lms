/**
 * lib/lms/simulations/customer-service-simulation.ts
 *
 * Service Desk Lab — Listen, Verify, Solve, and Log It — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const CUSTOMER_SERVICE_DESK_SIM_ID = 'customer-service-desk-lab';

export const CUSTOMER_SERVICE_DESK_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CUSTOMER_SERVICE_DESK_SIM_ID,
  "title": "Service Desk Lab — Listen, Verify, Solve, and Log It",
  "description": "Work a customer-service shift: judge the contacts that must escalate, make the verification call before touching an account, run the refund math, and close contacts with records the next agent can use.",
  "setting": "You are on phones and chat for an online retailer. Queue: 6 chats, callbacks pending, and a social-media complaint is gathering replies.",
  "badges": [
    "Customer service professional standards",
    "PCI / account-security practice",
    "FTC consumer rules awareness"
  ],
  "objectives": [
    "Contact triage and escalation",
    "Identity verification and account safety",
    "Billing and refund math",
    "De-escalation and communication",
    "Documentation and quality"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: resetting an account password for a caller who cannot verify identity because 'she sounds genuine' — account access is never granted on a voice and a story."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "queue-triage",
      "title": "Triage the contact queue",
      "prompt": "Judge each contact: must it be escalated or acted on immediately, or is it routine queue work?",
      "objective": "Contact triage and escalation",
      "items": [
        {
          "id": "safety-threat",
          "label": "Threat message",
          "observation": "A chat message threatens staff at a named store location with a time today.",
          "defect": true
        },
        {
          "id": "address-change",
          "label": "Address change",
          "observation": "A customer asks to update the delivery address on a future order, verified and in policy.",
          "defect": false
        },
        {
          "id": "fraud-report",
          "label": "Fraud report",
          "observation": "A customer reports two charges she does not recognise and a password reset she never requested.",
          "defect": true
        },
        {
          "id": "tracking",
          "label": "Tracking question",
          "observation": "A customer wants to know where a parcel is; tracking shows it out for delivery.",
          "defect": false
        },
        {
          "id": "vulnerable",
          "label": "Distress disclosure",
          "observation": "A caller discloses she is in crisis and mentions harming herself.",
          "defect": true
        },
        {
          "id": "coupon",
          "label": "Coupon help",
          "observation": "A customer's coupon code fails at checkout and she sends a screenshot of the offer terms.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "verification-call",
      "title": "The verification call",
      "prompt": "A caller wants a password reset and a refund to a new card. She gives the account email but cannot confirm the order number, the billing postcode, or any recent order detail — and becomes upset when asked. What do you do?",
      "objective": "Identity verification and account safety",
      "options": [
        "Proceed — her frustration shows she's the real customer",
        "Hold the line kindly: without successful verification there is no account access or reset; offer the secure self-service recovery route and the fraud team's number, and log the attempt",
        "Ask her security question answers and read back whether each is right until she gets them"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Verification is the lock on every account: it is passed whole or not at all, hints and retries-until-right defeat it, and a convincing manner is not a credential. Unverified callers get the secure recovery path, never the account. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "refund-math",
      "title": "Work the refund",
      "prompt": "An order totals $86.40 including a $6.95 delivery charge. The customer returns items worth $52.30; policy refunds returned items plus the delivery charge when the whole delivery was faulty — here only part was faulty, so delivery is not refunded. A $4.99 return-label fee is deducted. What is the refund, in dollars?",
      "objective": "Billing and refund math",
      "answer": 47.31,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Refund = items $52.30 − label fee $4.99 = $47.31. The delivery charge stays because the delivery itself was not wholly faulty under policy — stating each element is what makes the figure defensible to the customer.",
      "responseScale": 4731
    },
    {
      "kind": "decide",
      "id": "deescalation-call",
      "title": "The de-escalation",
      "prompt": "A customer whose delivery failed twice says: 'You're all useless — I've wasted two days waiting in.' Which reply follows the course's de-escalation method?",
      "objective": "De-escalation and communication",
      "options": [
        "'I understand you're angry, but our courier is a separate company.'",
        "'You've lost two days to us — that's on us, and I'm sorry. Here's what I can do right now: priority redelivery tomorrow with a named window, or a full refund today. Which works better for you?'",
        "'Please calm down and I'll see what I can do.'"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "log-round",
      "title": "Contact log round",
      "prompt": "Judge each contact log: record the next agent can rely on, or defect to fix before closing?",
      "objective": "Documentation and quality",
      "items": [
        {
          "id": "vague-log",
          "label": "Log entry",
          "observation": "'Customer angry, sorted it.' with no order number, action, or outcome.",
          "defect": true
        },
        {
          "id": "full-log",
          "label": "Log entry",
          "observation": "'Order 8412: redelivery booked 12 Jan, 9–11 window, customer confirmed by SMS; refund of $12 delivery charge applied, ref given.'",
          "defect": false
        },
        {
          "id": "promise-log",
          "label": "Log entry",
          "observation": "A promise of a manager callback 'within the hour' was logged but never scheduled.",
          "defect": true
        },
        {
          "id": "pii-log",
          "label": "Log entry",
          "observation": "The customer's full card number was pasted into the contact notes 'for reference'.",
          "defect": true
        },
        {
          "id": "outcome-log",
          "label": "Log entry",
          "observation": "'Password reset completed after verification passed; customer advised to enable two-factor; no account changes made.'",
          "defect": false
        },
        {
          "id": "owner-log",
          "label": "Log entry",
          "observation": "An open fraud case is logged as 'resolved' because the customer stopped replying.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "social-call",
      "title": "The public complaint",
      "prompt": "The social complaint is now at 40 replies, with other customers adding their own order problems. What is the platform-standard response?",
      "objective": "De-escalation and communication",
      "options": [
        "Reply publicly with the customer's order details to show you're on it",
        "Acknowledge publicly without any personal data, move the conversation to a private channel, and work the underlying issues — including the pattern other customers are reporting",
        "Delete the post before it spreads"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Contact triage and escalation",
      "coverage": "full",
      "note": "The queue screen separates threats, fraud, and crisis disclosures from routine contacts."
    },
    {
      "topic": "Identity verification and account security",
      "coverage": "full",
      "note": "The verification decision hard-fails unverified access; the log round catches card data in notes."
    },
    {
      "topic": "Billing and refund calculations",
      "coverage": "applied",
      "note": "The refund calculation applies policy element by element, including what is NOT refunded."
    },
    {
      "topic": "Communication and de-escalation",
      "coverage": "full",
      "note": "Both communication steps test ownership, options, and privacy in public."
    },
    {
      "topic": "Documentation and quality assurance",
      "coverage": "full",
      "note": "The log round judges records by whether the next agent can act on them."
    }
  ]
};
