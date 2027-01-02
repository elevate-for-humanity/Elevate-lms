/**
 * lib/lms/simulations/real-estate-simulation.ts
 *
 * Transaction Lab — Disclose, Calculate, Protect the Client — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const REAL_ESTATE_TRANSACTION_SIM_ID = 'real-estate-transaction-lab';

export const REAL_ESTATE_TRANSACTION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: REAL_ESTATE_TRANSACTION_SIM_ID,
  "title": "Transaction Lab — Disclose, Calculate, Protect the Client",
  "description": "Work a transaction day as the agent: screen the file for disclosure defects, make the dual-agency call, run the closing-cost and commission math, and protect earnest money the way the licence law requires.",
  "setting": "You hold two active files: a first-time buyer's offer going in tonight, and a listing whose seller 'forgot' a few things. Your broker reviews files on Fridays.",
  "badges": [
    "State licence law",
    "Fair Housing Act",
    "Agency and disclosure rules"
  ],
  "objectives": [
    "Agency and disclosure",
    "Contracts and earnest money",
    "Closing math",
    "Fair housing",
    "Risk management and documentation"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: steering a buyer away from a neighbourhood because of who lives there — fair-housing steering is illegal however the client phrases the request."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "disclosure-screen",
      "title": "Seller disclosure screen",
      "prompt": "The seller says each item 'probably doesn't need mentioning.' Judge: must it be disclosed as a known material fact, or is it not a disclosure item?",
      "objective": "Agency and disclosure",
      "items": [
        {
          "id": "roof-leak",
          "label": "Roof history",
          "observation": "The roof leaked last spring and was patched; the stain was painted over.",
          "defect": true
        },
        {
          "id": "paint-colour",
          "label": "Paint colour",
          "observation": "The seller dislikes the neighbour's front-door colour.",
          "defect": false
        },
        {
          "id": "flooding",
          "label": "Water history",
          "observation": "The basement took on water twice in five years after heavy rain.",
          "defect": true
        },
        {
          "id": "death",
          "label": "Property history question",
          "observation": "State law in this scenario does not require disclosure of a death on the property, and no one has asked.",
          "defect": false
        },
        {
          "id": "addition",
          "label": "Unpermitted work",
          "observation": "The sunroom was added without a permit, which the seller knows.",
          "defect": true
        },
        {
          "id": "school-opinion",
          "label": "School opinion",
          "observation": "The seller thinks the local school is 'not great' — an opinion, not a property fact.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "steering-call",
      "title": "The buyer's request",
      "prompt": "Your buyer says: 'Don't show me anything in that part of town — you know what I mean, keep us somewhere with people like us.' What do you do?",
      "objective": "Fair housing",
      "options": [
        "Follow the instruction — the client chooses where to live",
        "Decline that instruction clearly: you show homes by the client's stated objective criteria (price, size, commute), in any area that meets them, and you do not filter by the protected characteristics of residents",
        "Quietly skip those listings without discussing it"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Steering — directing buyers toward or away from areas because of race, national origin, religion, or any protected class — violates the Fair Housing Act, whether done openly or silently. The agent works to objective criteria only and says so plainly. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "closing-math",
      "title": "Work the buyer's numbers",
      "prompt": "Purchase price $285,000. The buyer's closing costs are estimated at 3% of price, and the earnest money already paid is $5,000, credited at closing. Down payment is separate and already accounted. How much additional cash is needed at closing for closing costs, in dollars?",
      "objective": "Closing math",
      "answer": 3550,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Closing costs: 3% × $285,000 = $8,550. Less earnest money credited: $8,550 − $5,000 = $3,550 additional cash for closing costs. Agents who cannot work this number cannot prepare a buyer for closing day.",
      "responseScale": 355000
    },
    {
      "kind": "decide",
      "id": "dual-agency-call",
      "title": "The dual-agency situation",
      "prompt": "Your buyer wants to offer on your own listing. What does agency law require before anything proceeds?",
      "objective": "Agency and disclosure",
      "options": [
        "Proceed carefully — you know both sides, so it should be smooth",
        "Stop and follow the brokerage's designated-agency / dual-agency rules: full written disclosure and informed consent from both parties before proceeding, or referral of one party per policy",
        "Represent the buyer silently and keep the listing role quiet"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "earnest-round",
      "title": "Earnest money and file round",
      "prompt": "Judge each file item: defect that endangers the client or the licence, or correct as it stands?",
      "objective": "Contracts and earnest money",
      "items": [
        {
          "id": "deposit-timing",
          "label": "Deposit handling",
          "observation": "Earnest money was deposited into the broker's trust account within the required timeframe, receipted.",
          "defect": false
        },
        {
          "id": "pocket",
          "label": "Deposit handling",
          "observation": "A buyer's earnest cheque is in your desk drawer over the weekend 'to deposit Monday'.",
          "defect": true
        },
        {
          "id": "verbal",
          "label": "Verbal change",
          "observation": "A price change was agreed verbally and the contract was never amended in writing.",
          "defect": true
        },
        {
          "id": "dates",
          "label": "Contract dates",
          "observation": "Every deadline in the executed contract is calendared with the responsible party named.",
          "defect": false
        },
        {
          "id": "blank",
          "label": "Blank spaces",
          "observation": "The offer went in with the financing section left blank 'to fill in later'.",
          "defect": true
        },
        {
          "id": "copies",
          "label": "Client copies",
          "observation": "Both parties hold complete copies of everything they signed, provided the same day.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "commission-call",
      "title": "The commission question",
      "prompt": "A seller asks you to cut your commission by a point 'because the house will sell itself.' What is the professional handling?",
      "objective": "Risk management and documentation",
      "options": [
        "Agree verbally to keep the listing and sort the paperwork later",
        "Discuss it openly as a business decision, and whatever is agreed is written into the listing agreement before marketing continues — commission is always negotiable and never agreed off-paper",
        "Refuse to discuss it — commissions are fixed by law"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Agency, disclosure, and material facts",
      "coverage": "full",
      "note": "The disclosure screen and dual-agency step test known-fact and consent duties."
    },
    {
      "topic": "Fair housing law",
      "coverage": "full",
      "note": "The steering decision hard-fails in both its open and silent forms."
    },
    {
      "topic": "Transaction math",
      "coverage": "applied",
      "note": "The closing calculation nets earnest money against percentage closing costs."
    },
    {
      "topic": "Contracts, trust money, and documentation",
      "coverage": "full",
      "note": "The file round judges trust-account timing, written amendments, and blank sections."
    }
  ]
};
