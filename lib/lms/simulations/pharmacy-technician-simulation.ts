/**
 * lib/lms/simulations/pharmacy-technician-simulation.ts
 *
 * Fill Counter Lab — Verify, Calculate, Fill, and Counsel Within Scope — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const PHARMACY_TECHNICIAN_FILL_SIM_ID = 'pharmacy-technician-fill-lab';

export const PHARMACY_TECHNICIAN_FILL_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: PHARMACY_TECHNICIAN_FILL_SIM_ID,
  "title": "Fill Counter Lab — Verify, Calculate, Fill, and Counsel Within Scope",
  "description": "Work a morning at the fill counter: screen the queue for the orders that must stop, verify a days-supply calculation, make the controlled-substance call, judge look-alike/sound-alike risks, and hand off counselling the way the law requires.",
  "setting": "Community pharmacy, 9 a.m. The queue holds 42 orders, the pharmacist is verifying, and a delivery driver is waiting on a nursing-home tote.",
  "badges": [
    "PTCB domains",
    "OBRA / pharmacist counselling",
    "DEA controlled-substance rules"
  ],
  "objectives": [
    "Order screening and patient safety",
    "Pharmacy calculations",
    "Controlled substances and documentation",
    "Inventory and storage",
    "Scope of practice and handoff"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: handing a new medication to a patient and answering their clinical question yourself instead of referring them to the pharmacist — counselling is the pharmacist's legal role."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "queue-screen",
      "title": "Screen the morning queue",
      "prompt": "Judge each order in the queue: must it stop for the pharmacist before filling, or can it proceed through the normal fill process?",
      "objective": "Order screening and patient safety",
      "items": [
        {
          "id": "peds-dose",
          "label": "Pediatric order",
          "observation": "Amoxicillin suspension for a 4-year-old; the order has no patient weight recorded anywhere.",
          "defect": true
        },
        {
          "id": "refill-early",
          "label": "Maintenance refill",
          "observation": "A refill of a blood-pressure tablet, same strength and directions as the last four fills, due today.",
          "defect": false
        },
        {
          "id": "interaction",
          "label": "New order pair",
          "observation": "A new order for a medication that interacts with the patient's existing therapy is flagged by the system.",
          "defect": true
        },
        {
          "id": "otc-rest",
          "label": "OTC restock",
          "observation": "Restocking the cough-and-cold shelf from the wholesaler tote against the shelf labels.",
          "defect": false
        },
        {
          "id": "expired",
          "label": "Bottle on the shelf",
          "observation": "The bottle pulled for a fill expires this month and the prescription runs 90 days.",
          "defect": true
        },
        {
          "id": "label-match",
          "label": "Label check",
          "observation": "The printed label's patient, drug, strength, and directions all match the hard copy exactly.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "days-supply",
      "title": "Verify the days supply",
      "prompt": "A prescription reads: 2 tablets twice daily, quantity 120 tablets. How many days will this supply last?",
      "objective": "Pharmacy calculations",
      "answer": 30,
      "unit": "days",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Daily use is 2 × 2 = 4 tablets per day. 120 ÷ 4 = 30 days. Days-supply errors drive early-refill rejections and adherence gaps, so the fill counter verifies them on every order."
    },
    {
      "kind": "decide",
      "id": "counselling-handoff",
      "title": "The counselling handoff",
      "prompt": "A patient picking up a medication she has never taken asks you, the technician: 'What side effects should I watch for?' What do you do?",
      "objective": "Scope of practice and handoff",
      "options": [
        "Answer from the package insert — you have taken it yourself and know it well",
        "Let the pharmacist know she has a question about her new medication and bring her to the counselling window",
        "Tell her there is nothing to worry about so the line keeps moving"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Under OBRA '90 and state practice acts, counselling on a new medication — including side effects — is the pharmacist's role. A technician who counsels, or who waves a new-therapy question away, practices outside scope. The correct move is a warm handoff to the pharmacist. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "controlled-call",
      "title": "The controlled-substance call",
      "prompt": "A patient presents a controlled-substance prescription dated today from an out-of-state prescriber, asks to pay cash, and wants it filled in ten minutes before a flight. The pharmacist is with a patient. What is the correct course?",
      "objective": "Controlled substances and documentation",
      "options": [
        "Fill it quickly — the date is valid and cash payment is legal",
        "Hold the order for the pharmacist to verify prescriber legitimacy and corresponding responsibility before any fill",
        "Refuse the patient and tell them the pharmacy never fills out-of-state prescriptions"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "storage-round",
      "title": "Storage and stock round",
      "prompt": "Judge each storage observation: defect to act on now, or correct as it stands?",
      "objective": "Inventory and storage",
      "items": [
        {
          "id": "fridge-temp",
          "label": "Refrigerator log",
          "observation": "The vaccine refrigerator log shows 6°C this morning, inside the 2–8°C range.",
          "defect": false
        },
        {
          "id": "lasa",
          "label": "Look-alike pair",
          "observation": "Two look-alike medications sit side by side on the fast-mover shelf with no separation or warning labels.",
          "defect": true
        },
        {
          "id": "beyond-use",
          "label": "Repackaged blister",
          "observation": "Repackaged blister cards carry a beyond-use date one year past the manufacturer's expiry.",
          "defect": true
        },
        {
          "id": "fifo",
          "label": "Shelf rotation",
          "observation": "New stock is placed behind existing stock so the earliest expiry sells first.",
          "defect": false
        },
        {
          "id": "tote",
          "label": "Nursing-home tote",
          "observation": "The sealed tote for the nursing home is labelled with facility, date, and contents list.",
          "defect": false
        },
        {
          "id": "open-bottle",
          "label": "Open bottle",
          "observation": "An opened stock bottle has no opened-date or initials on it.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "final-check",
      "title": "Before the bag is stapled",
      "prompt": "At final check you notice the filled bottle's tablets look a different colour from the stock bottle you poured from. The pharmacist has already verified. What do you do?",
      "objective": "Order screening and patient safety",
      "options": [
        "Staple the bag — the pharmacist's verification is final",
        "Stop the order and bring the discrepancy to the pharmacist before it leaves the counter",
        "Swap the tablets yourself for the ones that look right"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Medication safety and order screening",
      "coverage": "full",
      "note": "The queue screen and final-check steps test stop-and-verify judgment item by item."
    },
    {
      "topic": "Pharmacy calculations: days supply",
      "coverage": "applied",
      "note": "The days-supply computation is worked from sig and quantity, the course's core fill-counter math."
    },
    {
      "topic": "Federal requirements: controlled substances and counselling scope",
      "coverage": "full",
      "note": "The controlled-substance hold and the counselling handoff hard-fail outside-scope practice."
    },
    {
      "topic": "Inventory management and storage",
      "coverage": "full",
      "note": "The storage round judges refrigeration, LASA separation, beyond-use dating, and rotation."
    }
  ]
};
