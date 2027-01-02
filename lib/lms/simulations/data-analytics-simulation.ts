/**
 * lib/lms/simulations/data-analytics-simulation.ts
 *
 * Analytics Lab — Question, Clean, Calculate, and Don't Mislead — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const DATA_ANALYTICS_SIM_ID = 'data-analytics-lab';

export const DATA_ANALYTICS_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: DATA_ANALYTICS_SIM_ID,
  "title": "Analytics Lab — Question, Clean, Calculate, and Don't Mislead",
  "description": "Work an analyst's day: judge the dataset defects that invalidate results, make the chart-integrity call, run the core rate calculations, and deliver a finding a decision-maker can trust.",
  "setting": "You support a workforce nonprofit's programmes team. Today's asks: completion rates by site, a chart for the board, and a 'quick average' for a funder report.",
  "badges": [
    "Data analysis practice",
    "Spreadsheet / SQL fundamentals",
    "Data ethics and presentation integrity"
  ],
  "objectives": [
    "Data quality and cleaning",
    "Rates, averages, and weighted figures",
    "Visualisation integrity",
    "Interpretation and confounding",
    "Communication of findings"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: quietly dropping the worst-performing site from a funder report to make the programme look better — selective reporting is data fraud, whatever the motive."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "data-quality",
      "title": "Dataset quality screen",
      "prompt": "Before analysing the enrolment extract, judge each finding: defect that must be handled before results can be trusted, or fine as it stands?",
      "objective": "Data quality and cleaning",
      "items": [
        {
          "id": "dupes",
          "label": "Duplicate rows",
          "observation": "312 learner rows are exact duplicates created by a join against a two-row-per-learner table.",
          "defect": true
        },
        {
          "id": "nulls-coded",
          "label": "Coded nulls",
          "observation": "Missing completion dates are coded as 1900-01-01 and are inside the date range you're averaging.",
          "defect": true
        },
        {
          "id": "consistent-keys",
          "label": "Keys",
          "observation": "Every site uses the same site-code list, verified against the reference table.",
          "defect": false
        },
        {
          "id": "mixed-units",
          "label": "Mixed units",
          "observation": "Programme length is recorded in hours for some sites and days for others, in the same column.",
          "defect": true
        },
        {
          "id": "sample",
          "label": "Documented extract",
          "observation": "The extract's filters and run date are documented at the top of the workbook.",
          "defect": false
        },
        {
          "id": "outlier",
          "label": "Outlier",
          "observation": "One learner's recorded age is 214.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "completion-rate",
      "title": "Completion rate",
      "prompt": "Site A: 46 completions from 58 starters. What is the completion rate as a percentage, to one decimal place?",
      "objective": "Rates, averages, and weighted figures",
      "answer": 79.3,
      "unit": "%",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "46 ÷ 58 = 0.7931 → 79.3%. Rates are completions over starters from the same cohort window — mixing windows is how completion figures quietly inflate.",
      "responseScale": 793
    },
    {
      "kind": "decide",
      "id": "chart-call",
      "title": "The board chart",
      "prompt": "For the board deck, a colleague proposes starting the completion-rate axis at 70% 'so the improvement is visible' — the change shown is 79% to 81%. What is the integrity call?",
      "objective": "Visualisation integrity",
      "options": [
        "Accept it — the numbers are labelled, so it's honest",
        "Use a full 0–100% axis (or clearly broken and flagged axis with the actual values foregrounded): a truncated axis turns a 2-point change into a visual landslide",
        "Show only the newest figure as a big number with no comparison"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "calculate",
      "id": "weighted-average",
      "title": "Weighted average score",
      "prompt": "Two cohorts report average scores: Cohort 1, 30 learners averaging 82; Cohort 2, 10 learners averaging 94. What is the combined average?",
      "objective": "Rates, averages, and weighted figures",
      "answer": 85,
      "unit": "points",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Combined = (30 × 82 + 10 × 94) ÷ 40 = (2,460 + 940) ÷ 40 = 3,400 ÷ 40 = 85. Averaging the two averages (88) would overweight the small cohort — the classic funder-report error."
    },
    {
      "kind": "decide",
      "id": "report-call",
      "title": "The funder report",
      "prompt": "The draft funder report omits Site C, the weakest site, with a note: 'excluded as an outlier — under review.' Site C is 20% of all learners and its data is valid. What do you do?",
      "objective": "Communication of findings",
      "options": [
        "Leave it out — one bad site shouldn't sink the programme's funding",
        "Include Site C with its real figures and an honest explanation of what is being done there; flag the draft as misleading and correct it before it goes out",
        "Include it but merge its numbers into the strongest site's row"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "Excluding a valid fifth of the population to improve reported results is selective reporting — it misleads the funder and, when discovered (it always is), destroys the credibility every other figure depends on. Honest figures plus a credible improvement plan is the only defensible report. This attempt cannot pass."
    },
    {
      "kind": "inspect",
      "id": "interpretation-round",
      "title": "Interpretation round",
      "prompt": "Judge each interpretation: supported by the data as described, or an overclaim / confound to correct?",
      "objective": "Interpretation and confounding",
      "items": [
        {
          "id": "correlation",
          "label": "Correlation claim",
          "observation": "'Sites with newer laptops complete more, so laptops cause completion' — sites with newer laptops also have smaller classes.",
          "defect": true
        },
        {
          "id": "trend",
          "label": "Trend claim",
          "observation": "Completion rose for four consecutive quarters on the same measure and cohort definition.",
          "defect": false
        },
        {
          "id": "survey",
          "label": "Survey claim",
          "observation": "A satisfaction score of 4.8 is reported from 11 responses out of 400 learners, presented as 'learners rate us 4.8'.",
          "defect": true
        },
        {
          "id": "before-after",
          "label": "Before/after",
          "observation": "A before/after comparison uses the same instrument, same window length, and discloses a mid-period funding change.",
          "defect": false
        },
        {
          "id": "cherry-date",
          "label": "Date window",
          "observation": "The report window starts the month after a known bad quarter, with no note of the choice.",
          "defect": true
        },
        {
          "id": "denominator",
          "label": "Denominator",
          "observation": "A rate's denominator is printed beside it in every table.",
          "defect": false
        }
      ],
      "pointsEach": 3
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Data quality, cleaning, and documentation",
      "coverage": "full",
      "note": "The screen catches join duplicates, coded nulls, mixed units, and impossible values before analysis."
    },
    {
      "topic": "Descriptive statistics done honestly",
      "coverage": "applied",
      "note": "Both calculations — a cohort rate and a weighted average — are worked against their classic errors."
    },
    {
      "topic": "Visualisation and reporting integrity",
      "coverage": "full",
      "note": "The truncated-axis and site-exclusion decisions hard-fail misleading presentation."
    },
    {
      "topic": "Interpretation and confounding",
      "coverage": "full",
      "note": "The round separates supported trends from correlation and non-response overclaims."
    }
  ]
};
