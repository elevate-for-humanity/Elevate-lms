/**
 * lib/curriculum/blueprints/nha-ekg-technician.ts
 *
 * Blueprint for the EKG Technician program, aligned to the NHA Certified
 * EKG Technician (CET) examination domains: role/scope, cardiovascular
 * anatomy and conduction, patient preparation, ECG equipment and lead
 * placement, 12-lead performance, rhythm analysis, arrhythmias and heart
 * blocks, artifact troubleshooting, stress testing and ambulatory
 * monitoring, and an instructor-verified practicum (10 successful ECGs).
 * Content is authored in curriculum_lessons (course slug
 * 'ekg-technician-nha-cet', published in production 2027-01-02).
 */
import type { CredentialBlueprint } from './types';

export const nhaEkgTechnicianBlueprint: CredentialBlueprint = {
  "id": "nha-ekg-technician-v1",
  "version": "1.0.0",
  "credentialSlug": "nha-ekg-technician",
  "credentialTitle": "Certified EKG Technician (CET)",
  "credentialCode": "CET",
  "state": "federal",
  "programSlug": "nha-ekg-technician",
  "trackVariants": [
    "standard"
  ],
  "status": "active",
  "expectedModuleCount": 10,
  "expectedLessonCount": 38,
  "contentSource": "curriculum_lessons",
  "generationRules": {
    "allowRemediation": true,
    "allowExpansionLessons": false,
    "maxTotalLessons": 48,
    "requiresFinalExam": true,
    "requiresUniversalReview": true,
    "generatorMode": "flexible"
  },
  "assessmentRules": [
    {
      "assessmentType": "module",
      "scope": "all",
      "minQuestions": 5,
      "maxQuestions": 10,
      "passingThreshold": 0.8
    },
    {
      "assessmentType": "final",
      "scope": "nha-cet-exam",
      "minQuestions": 20,
      "maxQuestions": 30,
      "passingThreshold": 0.8
    }
  ],
  "finalExam": {
    "questionCount": 24,
    "passingScore": 80
  },
  "modules": [
    {
      "slug": "ekg-m01-role-scope",
      "title": "Module 1: The EKG Technician \u2014 Role, Scope and Professional Practice",
      "description": "Role and scope of practice, the care team, professional standards, and the medical terminology you will use every day.",
      "orderIndex": 1,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m01-role-scope",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m01-role-scope-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "The Role and Scope of the EKG Technician",
        "Medical Terminology for Cardiology",
        "Patient Rights, Consent and Legal-Ethical Practice",
        "Module 1 Checkpoint: Role, Terms and Rights"
      ],
      "lessons": [
        {
          "slug": "ekg-role-scope",
          "title": "The Role and Scope of the EKG Technician",
          "order": 1,
          "learningObjectives": [
            "Describe the EKG technician's role on the care team",
            "State tasks inside and outside the EKG technician's scope of practice",
            "Explain when and how to escalate a finding to a licensed provider"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-medical-terminology",
          "title": "Medical Terminology for Cardiology",
          "order": 2,
          "learningObjectives": [
            "Break cardiology terms into prefix, root, and suffix",
            "Define the core rate, rhythm, and anatomy terms used in ECG work",
            "Use standard abbreviations accurately in documentation"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-patient-rights-legal",
          "title": "Patient Rights, Consent and Legal-Ethical Practice",
          "order": 3,
          "learningObjectives": [
            "State the patient's rights during ECG testing",
            "Explain consent and the right to refuse",
            "Apply privacy and confidentiality rules to tracings and records"
          ],
          "durationMinutes": 40
        },
        {
          "slug": "ekg-m01-checkpoint",
          "title": "Module 1 Checkpoint: Role, Terms and Rights",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of scope, terminology, and patient rights"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m02-anatomy-conduction",
      "title": "Module 2: Cardiovascular Anatomy, Physiology and the Conduction System",
      "description": "Heart structure, blood flow, the cardiac cycle, and the electrical conduction system that creates the ECG waveform.",
      "orderIndex": 2,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m02-anatomy-conduction",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m02-anatomy-conduction-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Anatomy of the Heart and Blood Flow",
        "The Cardiac Conduction System",
        "The Cardiac Cycle and the ECG Waveform",
        "Module 2 Checkpoint: Anatomy and Conduction"
      ],
      "lessons": [
        {
          "slug": "ekg-heart-anatomy",
          "title": "Anatomy of the Heart and Blood Flow",
          "order": 1,
          "learningObjectives": [
            "Trace blood flow through the four chambers in order",
            "Name the heart's layers and major vessels",
            "Explain what the coronary circulation supplies"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-conduction-system",
          "title": "The Cardiac Conduction System",
          "order": 2,
          "learningObjectives": [
            "List the conduction pathway in order with normal firing rates",
            "Explain the AV nodal delay",
            "Relate each conduction step to the ECG waveform it produces"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-cardiac-cycle-waveform",
          "title": "The Cardiac Cycle and the ECG Waveform",
          "order": 3,
          "learningObjectives": [
            "Explain depolarisation and repolarisation",
            "Match P, QRS, and T to the mechanical events of the cycle",
            "Describe one complete cardiac cycle in sequence"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-m02-checkpoint",
          "title": "Module 2 Checkpoint: Anatomy and Conduction",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of heart anatomy and conduction"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m03-patient-prep",
      "title": "Module 3: Patient Preparation and Communication",
      "description": "Identifying, educating, positioning, and preparing patients so the tracing is accurate and the patient is comfortable and safe.",
      "orderIndex": 3,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m03-patient-prep",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m03-patient-prep-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Patient Identification, Education and Communication",
        "Positioning and Skin Preparation",
        "Patient History, Medications and Pre-Test Screening",
        "Module 3 Checkpoint: Preparation and Communication"
      ],
      "lessons": [
        {
          "slug": "ekg-patient-id-communication",
          "title": "Patient Identification, Education and Communication",
          "order": 1,
          "learningObjectives": [
            "Identify every patient using two identifiers",
            "Explain an ECG in plain language a patient can understand",
            "Adapt communication for anxious, older, and non-English-speaking patients"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-positioning-skin-prep",
          "title": "Positioning and Skin Preparation",
          "order": 2,
          "learningObjectives": [
            "Position a patient correctly for a resting ECG",
            "Prepare skin so electrodes adhere and conduct",
            "Document any position change or limitation"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-history-screening",
          "title": "Patient History, Medications and Pre-Test Screening",
          "order": 3,
          "learningObjectives": [
            "Collect the history items that change ECG performance or interpretation",
            "Screen for implanted devices, wounds, and limitations",
            "Report relevant medications and symptoms to the provider"
          ],
          "durationMinutes": 40
        },
        {
          "slug": "ekg-m03-checkpoint",
          "title": "Module 3 Checkpoint: Preparation and Communication",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of patient preparation"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m04-equipment-leads",
      "title": "Module 4: ECG Equipment, Leads and Electrode Placement",
      "description": "How the electrocardiograph works, the 12-lead system, and exact electrode placement for limb and precordial leads.",
      "orderIndex": 4,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m04-equipment-leads",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m04-equipment-leads-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "The Electrocardiograph: Controls, Paper and Settings",
        "Limb Leads and the Einthoven Triangle",
        "Precordial (Chest) Leads V1\u2013V6: Exact Placement",
        "Module 4 Checkpoint: Equipment and Leads"
      ],
      "lessons": [
        {
          "slug": "ekg-equipment-controls",
          "title": "The Electrocardiograph: Controls, Paper and Settings",
          "order": 1,
          "learningObjectives": [
            "State the standard paper speed and gain",
            "Verify calibration before recording",
            "Check supplies and machine function at the start of a shift"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-limb-leads",
          "title": "Limb Leads and the Einthoven Triangle",
          "order": 2,
          "learningObjectives": [
            "Place the four limb electrodes correctly",
            "Explain how leads I, II, III, aVR, aVL, and aVF are formed",
            "State why lead II is the usual monitoring lead"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-precordial-leads",
          "title": "Precordial (Chest) Leads V1\u2013V6: Exact Placement",
          "order": 3,
          "learningObjectives": [
            "Locate every precordial position by anatomical landmark",
            "Place V1\u2013V6 in the correct sequence",
            "Adapt placement for breast tissue, wounds, and dextrocardia with documentation"
          ],
          "durationMinutes": 55
        },
        {
          "slug": "ekg-m04-checkpoint",
          "title": "Module 4 Checkpoint: Equipment and Leads",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of equipment settings and lead placement"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m05-performing-ecg",
      "title": "Module 5: Performing the Standard 12-Lead ECG",
      "description": "The complete resting 12-lead procedure, 3- and 5-lead monitoring setups, tracing verification, and a supervised lab.",
      "orderIndex": 5,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": true,
      "isCritical": true,
      "domainKey": "ekg-m05-performing-ecg",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 2
        },
        {
          "lessonType": "lab",
          "requiredCount": 1
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m05-performing-ecg-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "3-Lead and 5-Lead Monitoring Setups",
        "The Standard 12-Lead ECG: Complete Procedure",
        "Lab: Perform a 12-Lead ECG to Standard",
        "Module 5 Checkpoint: Performing the ECG"
      ],
      "lessons": [
        {
          "slug": "ekg-3-5-lead",
          "title": "3-Lead and 5-Lead Monitoring Setups",
          "order": 1,
          "learningObjectives": [
            "Apply 3-lead and 5-lead monitoring correctly",
            "State what each setup can and cannot show",
            "Verify signal quality before leaving the patient"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-12lead-procedure",
          "title": "The Standard 12-Lead ECG: Complete Procedure",
          "order": 2,
          "learningObjectives": [
            "Perform a complete resting 12-lead ECG in the correct sequence",
            "Verify tracing quality against a checklist",
            "Label and transmit or file the tracing correctly"
          ],
          "durationMinutes": 55
        },
        {
          "slug": "ekg-12lead-lab",
          "title": "Lab: Perform a 12-Lead ECG to Standard",
          "order": 3,
          "learningObjectives": [
            "Perform a complete 12-lead ECG on a simulated patient without prompting",
            "Achieve a clean, correctly labelled tracing on the first or second attempt",
            "Self-check your tracing against the verification checklist"
          ],
          "durationMinutes": 60
        },
        {
          "slug": "ekg-m05-checkpoint",
          "title": "Module 5 Checkpoint: Performing the ECG",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of ECG performance"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m06-rhythm-analysis",
      "title": "Module 6: Rhythm Strip Analysis \u2014 Rate, Rhythm, Intervals and Segments",
      "description": "A systematic method for measuring heart rate, regularity, waves, intervals, and segments on any rhythm strip.",
      "orderIndex": 6,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m06-rhythm-analysis",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m06-rhythm-analysis-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "ECG Paper, Boxes and Measurement Basics",
        "Calculating Heart Rate and Judging Rhythm",
        "Intervals and Segments: PR, QRS, QT and ST",
        "Module 6 Checkpoint: Rhythm Analysis"
      ],
      "lessons": [
        {
          "slug": "ekg-paper-measurements",
          "title": "ECG Paper, Boxes and Measurement Basics",
          "order": 1,
          "learningObjectives": [
            "Convert boxes to seconds and millivolts at standard settings",
            "Measure wave and interval durations with calipers or counting",
            "Use the isoelectric line as the measurement reference"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-rate-rhythm",
          "title": "Calculating Heart Rate and Judging Rhythm",
          "order": 2,
          "learningObjectives": [
            "Calculate rate by the large-box, small-box, and 6-second methods",
            "Choose the correct method for regular and irregular rhythms",
            "Judge regularity using R-R and P-P intervals"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-intervals-segments",
          "title": "Intervals and Segments: PR, QRS, QT and ST",
          "order": 3,
          "learningObjectives": [
            "State the normal ranges for PR, QRS, and QT",
            "Measure each interval on a practice strip",
            "Recognise ST elevation and depression against the baseline"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-m06-checkpoint",
          "title": "Module 6 Checkpoint: Rhythm Analysis",
          "order": 4,
          "learningObjectives": [
            "Check your measurement and interval knowledge"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m07-rhythms-arrhythmias",
      "title": "Module 7: Basic Rhythms and Life-Threatening Arrhythmias",
      "description": "Sinus rhythms, atrial and ventricular rhythms, heart blocks, and the ECG patterns of myocardial infarction.",
      "orderIndex": 7,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m07-rhythms-arrhythmias",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m07-rhythms-arrhythmias-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Sinus Rhythms: Normal, Bradycardia, Tachycardia and Arrhythmia",
        "Atrial and Ventricular Rhythms",
        "Heart Blocks and Myocardial Infarction Patterns",
        "Module 7 Checkpoint: Rhythms and Arrhythmias"
      ],
      "lessons": [
        {
          "slug": "ekg-sinus-rhythms",
          "title": "Sinus Rhythms: Normal, Bradycardia, Tachycardia and Arrhythmia",
          "order": 1,
          "learningObjectives": [
            "Identify the four sinus rhythms by rate and P-QRS relationship",
            "State common causes of sinus bradycardia and tachycardia",
            "Decide which sinus findings require escalation"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-atrial-ventricular",
          "title": "Atrial and Ventricular Rhythms",
          "order": 2,
          "learningObjectives": [
            "Recognise atrial fibrillation and flutter patterns",
            "Distinguish PVCs from normal beats and state when they are concerning",
            "Identify VT, VF, and asystole as immediate emergencies and state your actions"
          ],
          "durationMinutes": 55
        },
        {
          "slug": "ekg-blocks-mi",
          "title": "Heart Blocks and Myocardial Infarction Patterns",
          "order": 3,
          "learningObjectives": [
            "Distinguish first-, second-, and third-degree AV block by their strip patterns",
            "Recognise ST elevation as a possible STEMI requiring immediate escalation",
            "State the technician's role when an MI pattern appears"
          ],
          "durationMinutes": 55
        },
        {
          "slug": "ekg-m07-checkpoint",
          "title": "Module 7 Checkpoint: Rhythms and Arrhythmias",
          "order": 4,
          "learningObjectives": [
            "Check your rhythm recognition"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m08-artifact",
      "title": "Module 8: Artifact Recognition and Troubleshooting",
      "description": "Identifying and eliminating the common artifacts that corrupt tracings, and systematic troubleshooting when quality fails.",
      "orderIndex": 8,
      "minLessons": 3,
      "maxLessons": 3,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m08-artifact",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 2
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m08-artifact-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Recognising Artifact: Wandering Baseline, Tremor, Interference and Loose Leads",
        "Systematic Troubleshooting and Lead-Reversal Recognition",
        "Module 8 Checkpoint: Artifact and Troubleshooting"
      ],
      "lessons": [
        {
          "slug": "ekg-artifact-types",
          "title": "Recognising Artifact: Wandering Baseline, Tremor, Interference and Loose Leads",
          "order": 1,
          "learningObjectives": [
            "Classify artifact by its appearance",
            "Match each artifact type to its likely cause",
            "State why artifact must be corrected rather than submitted"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-troubleshooting",
          "title": "Systematic Troubleshooting and Lead-Reversal Recognition",
          "order": 2,
          "learningObjectives": [
            "Work a fixed troubleshooting sequence without skipping steps",
            "Recognise arm-electrode reversal from its tracing pattern",
            "Decide when to repeat, replace equipment, or escalate"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-m08-checkpoint",
          "title": "Module 8 Checkpoint: Artifact and Troubleshooting",
          "order": 3,
          "learningObjectives": [
            "Check your artifact recognition"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m09-ambulatory-stress",
      "title": "Module 9: Stress Testing, Holter and Event Monitoring, and Telemetry",
      "description": "Exercise and pharmacologic stress testing support, ambulatory monitoring, and telemetry basics.",
      "orderIndex": 9,
      "minLessons": 4,
      "maxLessons": 4,
      "quizRequired": true,
      "practicalRequired": false,
      "isCritical": true,
      "domainKey": "ekg-m09-ambulatory-stress",
      "requiredLessonTypes": [
        {
          "lessonType": "lesson",
          "requiredCount": 3
        },
        {
          "lessonType": "checkpoint",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m09-ambulatory-stress-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Stress Testing: Preparation, Monitoring and Safety",
        "Holter and Event Monitoring",
        "Telemetry Basics and Monitor Surveillance",
        "Module 9 Checkpoint: Stress, Holter and Telemetry"
      ],
      "lessons": [
        {
          "slug": "ekg-stress-testing",
          "title": "Stress Testing: Preparation, Monitoring and Safety",
          "order": 1,
          "learningObjectives": [
            "Prepare a patient for exercise stress testing",
            "Monitor ECG, blood pressure, and symptoms during a test",
            "State termination criteria and the technician's emergency role"
          ],
          "durationMinutes": 55
        },
        {
          "slug": "ekg-holter-event",
          "title": "Holter and Event Monitoring",
          "order": 2,
          "learningObjectives": [
            "Apply a Holter monitor and instruct the patient completely",
            "Explain event-recorder use and diary keeping",
            "Troubleshoot common ambulatory-monitoring problems"
          ],
          "durationMinutes": 50
        },
        {
          "slug": "ekg-telemetry-basics",
          "title": "Telemetry Basics and Monitor Surveillance",
          "order": 3,
          "learningObjectives": [
            "Describe the telemetry workflow from transmitter to central station",
            "Maintain signal quality on monitored patients",
            "Respond correctly to alarms and signal loss"
          ],
          "durationMinutes": 45
        },
        {
          "slug": "ekg-m09-checkpoint",
          "title": "Module 9 Checkpoint: Stress, Holter and Telemetry",
          "order": 4,
          "learningObjectives": [
            "Check your understanding of extended monitoring"
          ],
          "durationMinutes": 30
        }
      ]
    },
    {
      "slug": "ekg-m10-practicum-career",
      "title": "Module 10: Practicum, Mock CET Exam and Career Next Steps",
      "description": "Instructor-verified practicum, the full mock NHA CET examination, and your path to certification and employment.",
      "orderIndex": 10,
      "minLessons": 3,
      "maxLessons": 3,
      "quizRequired": true,
      "practicalRequired": true,
      "isCritical": true,
      "domainKey": "ekg-m10-practicum-career",
      "requiredLessonTypes": [
        {
          "lessonType": "lab",
          "requiredCount": 1
        },
        {
          "lessonType": "exam",
          "requiredCount": 1
        },
        {
          "lessonType": "lesson",
          "requiredCount": 1
        }
      ],
      "competencies": [
        {
          "competencyKey": "ekg-m10-practicum-career-competency",
          "isCritical": true,
          "minimumTouchpoints": 1
        }
      ],
      "suggestedLessonSkeleton": [
        "Practicum Lab: The 10-ECG Verified Practice Record",
        "Final Mock NHA CET Examination",
        "Certification and Career Next Steps"
      ],
      "lessons": [
        {
          "slug": "ekg-practicum-lab",
          "title": "Practicum Lab: The 10-ECG Verified Practice Record",
          "order": 1,
          "learningObjectives": [
            "Complete successful ECGs to the programme's verified practice standard",
            "Maintain an accurate practice record with instructor sign-offs",
            "Correct your own errors identified during verification"
          ],
          "durationMinutes": 90
        },
        {
          "slug": "ekg-final-mock-cet",
          "title": "Final Mock NHA CET Examination",
          "order": 2,
          "learningObjectives": [
            "Demonstrate readiness for the NHA Certified EKG Technician examination across all domains"
          ],
          "durationMinutes": 90
        },
        {
          "slug": "ekg-career-next-steps",
          "title": "Certification and Career Next Steps",
          "order": 3,
          "learningObjectives": [
            "State the steps to sit the NHA CET examination",
            "Prepare an accurate application and job-search materials",
            "Plan continuing education to maintain your credential"
          ],
          "durationMinutes": 30
        }
      ]
    }
  ]
};
