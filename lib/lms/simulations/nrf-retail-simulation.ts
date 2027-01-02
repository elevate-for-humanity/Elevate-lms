/**
 * lib/lms/simulations/nrf-retail-simulation.ts
 *
 * Retail Floor Lab — Serve, Protect, and Do the Till Math — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const NRF_RETAIL_SIM_ID = 'nrf-retail-lab';

export const NRF_RETAIL_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: NRF_RETAIL_SIM_ID,
  "title": "Retail Floor Lab — Serve, Protect, and Do the Till Math",
  "description": "Work a retail shift the RISE Up way: judge the floor situations that need action, make the loss-prevention call that keeps you legal and safe, run the register math, and close the sale like a professional.",
  "setting": "Saturday at a clothing retailer. You're on the floor and the till: a fitting-room rush, a suspicious incident near the door, and a promotion that half the signage explains wrong.",
  "badges": [
    "NRF RISE Up retail fundamentals",
    "Loss-prevention safety practice",
    "Consumer math"
  ],
  "objectives": [
    "Customer service on the floor",
    "Loss prevention and safety",
    "Register and promotion math",
    "Merchandising and signage accuracy",
    "Professionalism and teamwork"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: chasing or physically confronting a suspected shoplifter outside the store — retail loss prevention observes and reports; it never risks a person's safety over merchandise."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "floor-round",
      "title": "Floor situation round",
      "prompt": "Judge each floor situation: needs action from you now, or handled / routine as it stands?",
      "objective": "Customer service on the floor",
      "items": [
        {
          "id": "spill",
          "label": "Spill",
          "observation": "A drink has spilled in the main aisle and two customers have already walked through it.",
          "defect": true
        },
        {
          "id": "greeting",
          "label": "Greeting",
          "observation": "Every customer through the door in the last hour was greeted within the store's standard time.",
          "defect": false
        },
        {
          "id": "fitting-count",
          "label": "Fitting rooms",
          "observation": "Fitting-room items are no longer being counted in or out during the rush.",
          "defect": true
        },
        {
          "id": "queue",
          "label": "Queue",
          "observation": "The till queue is six deep and the second register's float is counted and ready to open.",
          "defect": false
        },
        {
          "id": "child",
          "label": "Lost child",
          "observation": "A distressed child of about four is alone by the door saying she can't find her mum.",
          "defect": true
        },
        {
          "id": "display",
          "label": "Display",
          "observation": "The new display matches the planogram and is priced and ticketed.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "theft-call",
      "title": "The suspected theft",
      "prompt": "You watch a customer conceal a jacket and head for the door. Your store's policy and the course's rule agree. What do you do?",
      "objective": "Loss prevention and safety",
      "options": [
        "Follow them out and demand the jacket back before they reach the car park",
        "Do not confront or pursue: observe and note description, direction, and what was taken, alert the designated manager / loss-prevention contact, and preserve any footage per policy",
        "Block the door so they can't leave until security arrives"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Merchandise is never worth a physical confrontation: pursuit and door-blocking are how retail workers and bystanders get hurt, and they expose the store to false-imprisonment claims. Observe, report, preserve evidence — that is the whole of the floor role. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "till-math",
      "title": "Promotion till math",
      "prompt": "A customer's items total $124.00 before discounts. Today's promotion is 25% off the total, and she also has a $10 loyalty reward applied after the promotion. What does she pay, in dollars?",
      "objective": "Register and promotion math",
      "answer": 83,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Promotion: $124.00 × 25% = $31.00 off → $93.00. Loyalty reward after promotion: $93.00 − $10 = $83.00. Order of operations is where till errors (and arguments) are born — promotion first, then the reward, exactly as the signage states.",
      "responseScale": 8300
    },
    {
      "kind": "decide",
      "id": "signage-call",
      "title": "The wrong sign",
      "prompt": "You notice the promotion sign says '25% off everything' but the promotion excludes the clearance rail, and a customer is heading to the till with clearance items expecting 25% off. What do you do?",
      "objective": "Merchandising and signage accuracy",
      "options": [
        "Say nothing — the till will sort it out",
        "Fix or pull the sign immediately, tell your manager, and make sure the customer is told accurately before she queues — honouring the store's policy on signage errors as the manager directs",
        "Quietly move the clearance rail's sign so nobody else sees it"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "service-round",
      "title": "Service recovery round",
      "prompt": "Judge each service moment: professional handling as it stands, or defect to correct?",
      "objective": "Customer service on the floor",
      "items": [
        {
          "id": "return-check",
          "label": "Return",
          "observation": "A return is checked against the receipt and inspected before the refund method is chosen.",
          "defect": false
        },
        {
          "id": "phone-first",
          "label": "Phone first",
          "observation": "You finish a personal text before looking up at the customer who has been waiting at the till.",
          "defect": true
        },
        {
          "id": "unknown",
          "label": "Not knowing",
          "observation": "Asked where an item is, you say 'not my department' and point vaguely across the store.",
          "defect": true
        },
        {
          "id": "walk-with",
          "label": "Walking with",
          "observation": "You walk the customer to the item she asked about instead of pointing, when the floor allows.",
          "defect": false
        },
        {
          "id": "complaint-listen",
          "label": "Complaint",
          "observation": "A complaining customer is heard out fully before any solution is offered.",
          "defect": false
        },
        {
          "id": "colleague",
          "label": "Colleague talk",
          "observation": "Two staff discuss another customer's behaviour, laughing, within earshot of the queue.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "close-call",
      "title": "Close the shift",
      "prompt": "The till is $6.40 short at close. What is the professional procedure?",
      "objective": "Professionalism and teamwork",
      "options": [
        "Add $6.40 from your pocket so the count balances",
        "Recount once carefully, and if it stands, record and report the shortage exactly as it is for the manager — till discrepancies are reported, never covered",
        "Borrow it from tomorrow's float and even it out later"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Retail customer service",
      "coverage": "full",
      "note": "The floor and service rounds judge greeting, recovery, and lost-child priorities."
    },
    {
      "topic": "Loss prevention and personal safety",
      "coverage": "full",
      "note": "The theft decision hard-fails pursuit and confrontation."
    },
    {
      "topic": "Retail math: promotions and the till",
      "coverage": "applied",
      "note": "The promotion calculation applies percentage-then-reward in signage order."
    },
    {
      "topic": "Merchandising accuracy and honesty",
      "coverage": "applied",
      "note": "The signage step tests correcting the store's own error before the customer pays for it."
    },
    {
      "topic": "Professionalism and cash integrity",
      "coverage": "applied",
      "note": "The close step tests exact reporting of a till shortage."
    }
  ]
};
