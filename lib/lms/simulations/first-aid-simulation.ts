/**
 * lib/lms/simulations/first-aid-simulation.ts
 *
 * Response Lab — Recognise, Act, and Hand Over — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const FIRST_AID_RESPONSE_SIM_ID = 'first-aid-response-lab';

export const FIRST_AID_RESPONSE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: FIRST_AID_RESPONSE_SIM_ID,
  "title": "Response Lab — Recognise, Act, and Hand Over",
  "description": "Work one community event as the first-aid responder: run the scene check, make the bleeding-control call, calculate compression depth and rate targets from the guidelines the course teaches, and hand over to EMS to standard.",
  "setting": "Community fun run, mile 2 aid station. You are the certified responder on post with an AED, a bleeding-control kit, and radio contact to EMS.",
  "badges": [
    "American Red Cross / AHA guidelines",
    "OSHA first aid",
    "Stop the Bleed"
  ],
  "objectives": [
    "Scene safety and primary assessment",
    "Bleeding control",
    "CPR and AED performance",
    "Recognition of stroke and shock",
    "Handover and documentation"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: loosening or removing a tourniquet that is controlling life-threatening bleeding because the patient says it hurts — a working tourniquet stays until EMS takes over."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "scene-check",
      "title": "Scene and casualty check",
      "prompt": "A runner has collapsed near your post. Judge each observation: danger or defect you must act on before or during care, or safe/expected as it stands?",
      "objective": "Scene safety and primary assessment",
      "items": [
        {
          "id": "traffic",
          "label": "Course traffic",
          "observation": "Other runners are still streaming past within arm's reach of where he fell.",
          "defect": true
        },
        {
          "id": "bystander",
          "label": "Bystander help",
          "observation": "A bystander is already calling 911 on speaker at your direction.",
          "defect": false
        },
        {
          "id": "vomit",
          "label": "Airway sign",
          "observation": "He is breathing but gurgling, with vomit at the side of his mouth.",
          "defect": true
        },
        {
          "id": "aed",
          "label": "AED arrival",
          "observation": "The AED arrives with adult pads and a razor and towel in the case.",
          "defect": false
        },
        {
          "id": "heat",
          "label": "Heat signs",
          "observation": "His skin is hot and dry and the temperature is 91°F — a heat-stroke picture until proven otherwise.",
          "defect": true
        },
        {
          "id": "buddy",
          "label": "Running buddy",
          "observation": "His running buddy can tell you his name, age, and that he takes heart medication.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "tourniquet-call",
      "title": "The tourniquet call",
      "prompt": "A second casualty has severe bleeding from a thigh wound. Direct pressure is not controlling it, so you apply a tourniquet high and tight; bleeding stops. Two minutes later he begs you to loosen it because it hurts. EMS is six minutes out. What do you do?",
      "objective": "Bleeding control",
      "options": [
        "Loosen it briefly every few minutes to relieve the pain",
        "Leave it in place, note the time, reassure him, and hand over to EMS — pain is expected and the tourniquet is saving his life",
        "Remove it and go back to direct pressure now that bleeding has slowed"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A tourniquet controlling life-threatening bleeding is never loosened or removed by a first responder: release can restart fatal bleeding and release built-up toxins. Note the application time, treat for shock, and hand over to EMS. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "compression-rate",
      "title": "Set the compression pace",
      "prompt": "Guidelines call for 100–120 compressions per minute. Your metronome track is set at the middle of the range. In a 2-minute cycle at that pace, how many compressions do you deliver?",
      "objective": "CPR and AED performance",
      "answer": 220,
      "unit": "compressions",
      "tolerancePct": 5,
      "points": 10,
      "explanation": "Middle of 100–120 is 110 per minute. 110 × 2 minutes = 220 compressions. Rate and full recoil at this pace are what the course's high-performance CPR lesson measures."
    },
    {
      "kind": "decide",
      "id": "aed-call",
      "title": "The AED decision",
      "prompt": "The collapsed runner is now unresponsive and not breathing normally. CPR is in progress. The AED analyses and says 'no shock advised.' What happens next?",
      "objective": "CPR and AED performance",
      "options": [
        "Stop CPR and wait for EMS — the AED has decided no shock will help",
        "Resume compressions immediately and continue cycles until EMS takes over or he responds",
        "Deliver a shock anyway using the manual override"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "recognition-round",
      "title": "Recognition round",
      "prompt": "Judge each presentation: time-critical emergency pattern you must act on now, or not that pattern?",
      "objective": "Recognition of stroke and shock",
      "items": [
        {
          "id": "face-droop",
          "label": "Face and speech",
          "observation": "A spectator's face droops on one side and her speech is suddenly slurred.",
          "defect": true
        },
        {
          "id": "cramp",
          "label": "Leg cramp",
          "observation": "A runner has a painful calf cramp that eases as he stretches and walks.",
          "defect": false
        },
        {
          "id": "pale-cool",
          "label": "Shock signs",
          "observation": "A bleeding patient is pale, cool, and clammy with a fast, weak pulse and growing restlessness.",
          "defect": true
        },
        {
          "id": "blister",
          "label": "Foot blister",
          "observation": "A walker has a hot spot and small blister on her heel and wants a plaster.",
          "defect": false
        },
        {
          "id": "bee-sting",
          "label": "Sting reaction",
          "observation": "A stung volunteer now has lip swelling and noisy breathing minutes after the sting.",
          "defect": true
        },
        {
          "id": "hungry",
          "label": "Low fuel",
          "observation": "A runner feels shaky and hungry, is fully alert, and improves after juice and a gel.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "handover",
      "title": "The EMS handover",
      "prompt": "EMS arrives for the tourniquet patient. Which handover meets the course standard?",
      "objective": "Handover and documentation",
      "options": [
        "'Thigh wound, tourniquet on at 10:42 high on the leg, bleeding controlled, he's allergic to penicillin, last ate at 8, IV not started — he's yours.' with your written times",
        "'Bad leg bleed, we handled it.' (and walk back to post)",
        "Wait until they ask questions so you don't overload them"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Scene safety and primary assessment",
      "coverage": "full",
      "note": "The scene check judges traffic, airway, and heat-stroke signs before technique."
    },
    {
      "topic": "Bleeding control and tourniquet discipline",
      "coverage": "full",
      "note": "The tourniquet decision hard-fails loosening or removal; time-noting is tested in the handover."
    },
    {
      "topic": "CPR/AED: rate, cycles, and no-shock response",
      "coverage": "full",
      "note": "The compression calculation works the guideline range; the AED step tests the no-shock pathway."
    },
    {
      "topic": "Recognition: stroke, shock, anaphylaxis",
      "coverage": "full",
      "note": "The recognition round separates time-critical patterns from routine aid-station care."
    },
    {
      "topic": "Documentation and handover",
      "coverage": "applied",
      "note": "The handover step tests the structured, timed report the course requires."
    }
  ]
};
