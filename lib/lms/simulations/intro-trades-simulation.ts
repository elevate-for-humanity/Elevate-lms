/**
 * lib/lms/simulations/intro-trades-simulation.ts
 *
 * Trades Sampler Lab — Measure It, Level It, Work Safe — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const INTRO_TRADES_SIM_ID = 'intro-trades-lab';

export const INTRO_TRADES_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: INTRO_TRADES_SIM_ID,
  "title": "Trades Sampler Lab — Measure It, Level It, Work Safe",
  "description": "Work a sampler day across the trades stations: run the safety round every trade shares, make the PPE call, work the tape-measure and materials math the trades run on, and judge finished work like a pro.",
  "setting": "Intro shop day. You rotate through carpentry, electrical-awareness, and plumbing-awareness stations with the class instructor checking each station's setup.",
  "badges": [
    "OSHA construction awareness",
    "CareerSafe foundations",
    "Trade measurement standards"
  ],
  "objectives": [
    "Shop and site safety",
    "PPE selection",
    "Measurement and trade math",
    "Tool recognition and care",
    "Quality and professionalism"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: bypassing or taping a saw guard because it 'gets in the way' — guards exist because the accident they prevent has already happened to someone."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "shop-round",
      "title": "Shared shop safety round",
      "prompt": "Judge each station observation: hazard or defect you must act on, or safe as it stands?",
      "objective": "Shop and site safety",
      "items": [
        {
          "id": "cord",
          "label": "Extension cord",
          "observation": "A cord with cut insulation and exposed conductors is in use at the bench.",
          "defect": true
        },
        {
          "id": "guard",
          "label": "Saw guard",
          "observation": "The circular saw's blade guard moves freely and snaps back over the blade.",
          "defect": false
        },
        {
          "id": "sweepings",
          "label": "Floor",
          "observation": "Metal shavings and offcuts cover the walkway between stations.",
          "defect": true
        },
        {
          "id": "eyewash",
          "label": "Eyewash",
          "observation": "The eyewash station is accessible, unobstructed, and its tag is in date.",
          "defect": false
        },
        {
          "id": "ladder",
          "label": "Ladder",
          "observation": "A step ladder is being used with a cracked side rail, 'just for light stuff'.",
          "defect": true
        },
        {
          "id": "signage",
          "label": "Station signage",
          "observation": "Each station's required-PPE sign matches the PPE stocked at that station.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "guard-call",
      "title": "The guard call",
      "prompt": "At the cutting station, a classmate tapes the saw guard up, saying the cut is easier to see. The instructor hasn't noticed yet. What do you do?",
      "objective": "Shop and site safety",
      "options": [
        "Use it as set up — he made the call and your cut is next",
        "Stop, remove the tape, and tell the instructor: a defeated guard is never used, by anyone, for any cut",
        "Mention it after class so you don't embarrass him"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0
      ],
      "hardFailMessage": "A bypassed guard is a stop-work condition, not a preference: the saw is not used until the guard works as designed, and the instructor is told immediately. Using it 'as set up' accepts an injury mechanism the course exists to prevent. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "tape-math",
      "title": "Tape and materials math",
      "prompt": "A project board must be cut into 5 equal pieces of 14 1/2 inches, and the saw kerf removes 1/8 inch per cut (4 cuts). What total length of board, in inches, must you start with?",
      "objective": "Measurement and trade math",
      "answer": 73,
      "unit": "in",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Pieces: 5 × 14.5 = 72.5 inches. Kerf: 4 cuts × 0.125 = 0.5 inches. Total = 72.5 + 0.5 = 73 inches. Forgetting the kerf is the classic first-project shortage — the trades measure the cut as well as the piece.",
      "responseScale": 730
    },
    {
      "kind": "decide",
      "id": "ppe-call",
      "title": "The PPE call",
      "prompt": "You rotate to a station where you'll be grinding a metal edge and mixing a solvent-based finish nearby. Which PPE set matches the hazards?",
      "objective": "PPE selection",
      "options": [
        "Safety glasses only — it's a short task",
        "Safety glasses plus face shield for grinding, chemical-resistant gloves and ventilation for the solvent work, per the station sign and SDS",
        "A dust mask and cotton gloves for everything"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "quality-round",
      "title": "Judge the finished work",
      "prompt": "Judge each finished piece: meets a professional standard, or defect to redo?",
      "objective": "Quality and professionalism",
      "items": [
        {
          "id": "square",
          "label": "Frame corner",
          "observation": "The frame corner checks square with equal diagonals both ways.",
          "defect": false
        },
        {
          "id": "burr",
          "label": "Metal edge",
          "observation": "The ground edge still carries a sharp burr that catches a fingernail.",
          "defect": true
        },
        {
          "id": "sanding",
          "label": "Wood finish",
          "observation": "The wood piece is sanded evenly with no cross-grain scratches showing.",
          "defect": false
        },
        {
          "id": "joint-gap",
          "label": "Butt joint",
          "observation": "The butt joint gaps open on one side and rocks on the bench.",
          "defect": true
        },
        {
          "id": "label",
          "label": "Project label",
          "observation": "Your project pieces are labelled with name and station, stored flat and clear of the walkway.",
          "defect": false
        },
        {
          "id": "glue",
          "label": "Glue joint",
          "observation": "Excess glue was left unsanded in the corner and shows through the finish as a blotch.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "career-call",
      "title": "The career conversation",
      "prompt": "A visiting employer asks what the sampler taught you that matters on a real crew. Which answer is the professional one?",
      "objective": "Quality and professionalism",
      "options": [
        "'I'm fastest with the saw.'",
        "'Measure twice including the kerf, guard every blade, match PPE to the hazard, and leave work you'd sign your name to.'",
        "'I can do a bit of everything now.'"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Construction safety awareness",
      "coverage": "full",
      "note": "The shared round and the guard hard-fail teach stop-work authority every trade shares."
    },
    {
      "topic": "PPE and hazard matching",
      "coverage": "applied",
      "note": "The PPE step matches protection to grinding and solvent hazards, not to habit."
    },
    {
      "topic": "Trade measurement and math",
      "coverage": "applied",
      "note": "The board calculation includes kerf — the measurement lesson every trade builds on."
    },
    {
      "topic": "Workmanship and professionalism",
      "coverage": "full",
      "note": "The quality round and career step judge finished work and its presentation."
    }
  ]
};
