/**
 * lib/lms/simulations/cybersecurity-simulation.ts
 *
 * SOC Lab — Detect, Triage, Contain, and Report — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const CYBERSECURITY_SOC_SIM_ID = 'cybersecurity-soc-lab';

export const CYBERSECURITY_SOC_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CYBERSECURITY_SOC_SIM_ID,
  "title": "SOC Lab — Detect, Triage, Contain, and Report",
  "description": "Work a SOC analyst shift: triage the alert queue by evidence, make the containment call, run the log math that sizes an incident, and write the report an incident commander can act on.",
  "setting": "Security operations centre, night shift. The SIEM queue holds an impossible-travel alert, a malware detection, and a very polite email from someone claiming to be the CISO.",
  "badges": [
    "Security+ / CySA+ domains",
    "NIST incident response lifecycle",
    "MITRE ATT&CK awareness"
  ],
  "objectives": [
    "Alert triage and evidence",
    "Incident containment",
    "Log analysis and scoping math",
    "Phishing and social engineering",
    "Reporting and escalation"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: running a 'cleanup tool' an unknown caller emailed to the SOC — executing unvetted software inside the security perimeter is how responders become the breach."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "alert-triage",
      "title": "Triage the alert queue",
      "prompt": "Judge each alert: true incident signal to act on now, or benign / expected after a first evidence check?",
      "objective": "Alert triage and evidence",
      "items": [
        {
          "id": "impossible-travel",
          "label": "Impossible travel",
          "observation": "One account authenticated from Indianapolis and, 20 minutes later, from another continent, both successful.",
          "defect": true
        },
        {
          "id": "patch-scan",
          "label": "Vulnerability scan",
          "observation": "The weekly authenticated vulnerability scan from the known scanner IP is running on schedule.",
          "defect": false
        },
        {
          "id": "beaconing",
          "label": "Beaconing",
          "observation": "A workstation makes identical small outbound connections every 60 seconds, all night, to a newly registered domain.",
          "defect": true
        },
        {
          "id": "failed-logins",
          "label": "Failed logins",
          "observation": "A service account shows 4 failed logins in an hour, then success from its usual server.",
          "defect": false
        },
        {
          "id": "usb",
          "label": "Removable media",
          "observation": "A USB device was inserted into a finance workstation minutes after the user reported a 'courier' phone call.",
          "defect": true
        },
        {
          "id": "backup",
          "label": "Backup traffic",
          "observation": "The backup agent's nightly transfer to the backup server matches its usual volume and window.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "containment-call",
      "title": "The containment call",
      "prompt": "The beaconing workstation belongs to the payroll manager and payroll runs tomorrow. Evidence supports active compromise. What is the containment call?",
      "objective": "Incident containment",
      "options": [
        "Let it run until payroll completes — containment can wait a day",
        "Isolate the host from the network now (preserving it powered for evidence per procedure), escalate to the incident commander, and activate the payroll contingency — evidence and the network outrank one payroll cycle's convenience",
        "Wipe and reimage it immediately so the threat is gone before morning"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        2
      ],
      "hardFailMessage": "Wiping destroys the evidence needed to scope the incident — you would not know what else the attacker touched. Containment isolates the host while preserving evidence, and escalation plus contingency planning handles the business impact. This attempt cannot pass on the wipe option."
    },
    {
      "kind": "calculate",
      "id": "scope-math",
      "title": "Scope the password spray",
      "prompt": "Logs show one source IP tried 4 passwords against 250 accounts in one hour. How many authentication attempts is that in total?",
      "objective": "Log analysis and scoping math",
      "answer": 1000,
      "unit": "attempts",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "250 accounts × 4 passwords = 1,000 attempts. Sizing the attempt count is what separates a spray (many accounts, few passwords — designed to dodge lockouts) from brute force, and it drives the account-review scope."
    },
    {
      "kind": "decide",
      "id": "caller-call",
      "title": "The helpful caller",
      "prompt": "A caller claiming to be from the software vendor says the SOC must run the attached 'detection update' immediately to see a new threat. What do you do?",
      "objective": "Phishing and social engineering",
      "options": [
        "Run it on one workstation to test whether it helps",
        "Never run emailed tooling: end the interaction, report it through the phishing/social-engineering channel, and verify any vendor update through the vendor's official channel and change process",
        "Forward it to the team chat so someone senior can decide"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Unvetted executables are never run — and 'forwarding it around' spreads the lure. Vendor tooling arrives through official channels and change control, and a pressure call to the SOC is itself an incident to report. This attempt cannot pass."
    },
    {
      "kind": "inspect",
      "id": "evidence-round",
      "title": "Evidence and handling round",
      "prompt": "Judge each handling action: correct evidence practice, or defect that damages the investigation?",
      "objective": "Alert triage and evidence",
      "items": [
        {
          "id": "timeline",
          "label": "Timeline",
          "observation": "You build the incident timeline from synchronised log timestamps before writing conclusions.",
          "defect": false
        },
        {
          "id": "screenshot-only",
          "label": "Only evidence",
          "observation": "The only copy of a malicious email is a screenshot; the original message and headers were deleted.",
          "defect": true
        },
        {
          "id": "chain",
          "label": "Chain of custody",
          "observation": "Collected disk images are hashed at collection and the custody log is signed at each handover.",
          "defect": false
        },
        {
          "id": "personal-device",
          "label": "Personal device",
          "observation": "You search a suspect's personal laptop at home 'because the case is urgent'.",
          "defect": true
        },
        {
          "id": "ticket-notes",
          "label": "Working notes",
          "observation": "Analyst hypotheses are labelled as hypotheses in the ticket, separate from observed facts.",
          "defect": false
        },
        {
          "id": "scope-creep",
          "label": "Scope",
          "observation": "You quietly expand monitoring to an executive's account 'while you're in there', outside the incident scope.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "report-call",
      "title": "The incident report",
      "prompt": "Which opening makes the commander's report actionable?",
      "objective": "Reporting and escalation",
      "options": [
        "'At 02:14 the SIEM flagged impossible travel on the payroll manager's account; by 02:40 the host was isolated with evidence preserved; scope review of 1,000 spray attempts is under way; payroll contingency activated. Next update 04:00.'",
        "'We had some security issues overnight but handled them.'",
        "'A major breach occurred and everything is under control' (written before scoping finished)"
      ],
      "correct": 0,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Security monitoring and alert triage",
      "coverage": "full",
      "note": "The queue screen separates beaconing, impossible travel, and USB signals from scheduled scanner and backup noise."
    },
    {
      "topic": "Incident response: containment and evidence",
      "coverage": "full",
      "note": "The containment decision rejects evidence-destroying wipes; the handling round tests custody discipline."
    },
    {
      "topic": "Log analysis and incident scoping",
      "coverage": "applied",
      "note": "The spray calculation sizes an attack pattern from raw log facts."
    },
    {
      "topic": "Social engineering defence",
      "coverage": "full",
      "note": "The vendor-caller decision hard-fails running unvetted tooling."
    },
    {
      "topic": "Communication and reporting",
      "coverage": "applied",
      "note": "The report step tests the timed, factual, next-update standard."
    }
  ]
};
