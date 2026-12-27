import type { ProgramSchema } from '@/lib/programs/program-schema';

export const AI_ENGINEERING: ProgramSchema = {
  slug: 'ai-engineering',
  title: 'AI Engineering',
  subtitle: 'Build an AI application with Python, check its answers against source documents and present a working capstone. The online course includes 30 lessons across 150 hours.',
  sector: 'technology',
  category: 'Technology',
  programType: 'certification',
  heroImage: '/images/pages/admin-ai-studio-hero.webp',
  heroImageAlt: 'Developer working at a multi-screen workstation',
  deliveryMode: 'online',
  deliveredBy: 'Elevate',
  // Suggested pacing for 150 self-paced hours. The LMS records the actual hours.
  durationWeeks: 10,
  hoursPerWeekMin: 15,
  hoursPerWeekMax: 15,
  hoursBreakdown: {
    modules: [
      { label: 'AI & Machine Learning Foundations', hours: 20 },
      { label: 'Python for AI Engineering', hours: 25 },
      { label: 'Data Handling & Evaluation', hours: 20 },
      { label: 'Prompt Engineering & LLM Application Development', hours: 25 },
      { label: 'Retrieval Systems & Vector Data', hours: 15 },
      { label: 'Agents, Tooling & Workflow Automation', hours: 20 },
      { label: 'AI Safety, Verification & Responsible Deployment', hours: 15 },
      { label: 'Capstone Project & Portfolio', hours: 10 },
    ],
  },
  schedule: 'Self-paced online study. Plan for about 10 weeks at 15 hours a week.',
  cohortSize: 'Open enrollment',
  fundingStatement: 'Self-pay tuition is $4,500. Workforce funding is not approved for this course.',
  selfPayCost: '$4,500',
  fundingOptions: ['self_pay'],
  credentials: [
    {
      name: 'Elevate AI Engineering Certificate of Completion',
      issuer: 'Elevate for Humanity',
      description: 'Complete the coursework, required assessments and capstone project.',
    },
    {
      name: 'AWS Certified AI Practitioner (optional external exam)',
      issuer: 'Amazon Web Services',
      description: 'Separate certification through AWS. Exam registration and fees are outside tuition.',
    },
    {
      name: 'Microsoft Azure AI Fundamentals (optional external exam)',
      issuer: 'Microsoft',
      description: 'Separate certification through Microsoft. Exam registration and fees are outside tuition.',
    },
  ],
  outcomes: [
    { statement: 'Explain how models learn from data and make predictions.', assessedAt: 'Module 1' },
    { statement: 'Clean a dataset with Python and test an API call.', assessedAt: 'Module 2' },
    { statement: 'Measure precision and recall and evaluate generated answers.', assessedAt: 'Module 3' },
    { statement: 'Validate structured responses and handle failed model requests.', assessedAt: 'Module 4' },
    { statement: 'Retrieve relevant documents and check that an answer cites supporting evidence.', assessedAt: 'Module 5' },
    { statement: 'Use a simulation to decide when an automated task needs human review.', assessedAt: 'Module 6' },
    { statement: 'Test for unsupported claims and document risks before deployment.', assessedAt: 'Module 7' },
    { statement: 'Build, test and present an AI workflow in a portfolio.', assessedAt: 'Module 8' },
  ],
  careerPathway: [
    {
      title: 'AI Workflow Assistant (business operations)',
      timeframe: 'After program completion',
      requirements: 'Elevate AI Engineering completion record and capstone project',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Entry-Level AI Support and Automation Assistant',
      timeframe: 'After program completion',
      requirements: 'Completion record; AI support and automation tasks performed under supervision',
      salaryRange: 'Varies by employer',
    },
  ],
  weeklySchedule: [
    {
      week: 'Module 1',
      title: 'AI & Machine Learning Foundations',
      competencyMilestone: 'Explain how models learn from data and make predictions.',
    },
    {
      week: 'Module 2',
      title: 'Python for AI Engineering',
      competencyMilestone: 'Clean a dataset with Python and test an API call.',
    },
    {
      week: 'Module 3',
      title: 'Data Handling & Evaluation',
      competencyMilestone: 'Measure precision and recall and evaluate generated answers.',
    },
    {
      week: 'Module 4',
      title: 'Prompt Engineering & LLM Application Development',
      competencyMilestone: 'Validate structured responses and handle failed model requests.',
    },
    {
      week: 'Module 5',
      title: 'Retrieval Systems & Vector Data',
      competencyMilestone: 'Retrieve relevant documents and check that an answer cites supporting evidence.',
    },
    {
      week: 'Module 6',
      title: 'Agents, Tooling & Workflow Automation',
      competencyMilestone: 'Use a simulation to decide when an automated task needs human review.',
    },
    {
      week: 'Module 7',
      title: 'AI Safety, Verification & Responsible Deployment',
      competencyMilestone: 'Test for unsupported claims and document risks before deployment.',
    },
    {
      week: 'Module 8',
      title: 'Capstone Project & Portfolio',
      competencyMilestone: 'Build, test and present an AI workflow in a portfolio.',
    },
  ],
  curriculum: [
    {
      title: 'AI & Machine Learning Foundations',
      topics: [
        'What AI Systems Are: Models, Data, and Inference',
        'How Large Language Models Work: Tokens, Training, and Prediction',
        'Learning Paradigms: Supervised, Unsupervised, and Reinforcement Learning',
        'Checkpoint: AI & Machine Learning Foundations',
      ],
    },
    {
      title: 'Python for AI Engineering',
      topics: [
        'Python Core for AI Work: Data Structures, Functions, and Environments',
        'Working with Data in Python: NumPy and pandas',
        'Calling APIs and Writing Structured, Tested Python',
        'Checkpoint: Python for AI Engineering',
      ],
    },
    {
      title: 'Data Handling & Evaluation',
      topics: [
        'Data Pipelines and Data Quality: Garbage In, Measured',
        'Train/Test Splits and Classification Metrics: Precision, Recall, F1',
        'Evaluating LLM Output: Test Sets, Rubrics, and Error Analysis',
        'Checkpoint: Data Handling & Evaluation',
      ],
    },
    {
      title: 'Prompt Engineering & LLM Application Development',
      topics: [
        'Prompt Patterns: Instructions, Few-Shot Examples, and Structured Output',
        'Building LLM Features: API Integration, Streaming, and Cost Control',
        'Reliability in LLM Applications: Validation, Retries, and Fallbacks',
        'Checkpoint: Prompt Engineering & LLM Application Development',
      ],
    },
    {
      title: 'Retrieval Systems & Vector Data',
      topics: [
        'Embeddings and Vector Search: Meaning as Geometry',
        'RAG Architecture: Chunking, Retrieval, and Grounded Generation',
        'Checkpoint: Retrieval Systems & Vector Data',
      ],
    },
    {
      title: 'Agents, Tooling & Workflow Automation',
      topics: [
        'Simulation Lab: AI Engineering Workflow Decisions',
        'Agents and Tool Use: Planning, Function Calling, and Control Loops',
        'Workflow Automation Design: Autonomy Levels and Human Checkpoints',
        'Checkpoint: Agents, Tooling & Workflow Automation',
      ],
    },
    {
      title: 'AI Safety, Verification & Responsible Deployment',
      topics: [
        'Verification and Hallucination Control: Trust Nothing the Model Says',
        'Risk Management and Responsible Deployment: NIST AI RMF in Practice',
        'Checkpoint: AI Safety, Verification & Responsible Deployment',
      ],
    },
    {
      title: 'Capstone Project & Portfolio',
      topics: [
        'Capstone Practical: Build and Document an AI Workflow End to End',
        'Portfolio and Evidence: Presenting Engineering Work',
        'Checkpoint: Capstone Readiness Review',
        'Final Exam: AI Engineering (Comprehensive)',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: 'NIST AI Risk Management Framework (AI RMF 1.0)',
      description:
        'Safety, ethics, and workplace-policy content is aligned to the NIST AI Risk Management Framework (Govern, Map, Measure, Manage), published by the National Institute of Standards and Technology.',
    },
    {
      standard: 'NCES CIP 11.0102 — Artificial Intelligence',
      description:
        'Program classified under CIP code 11.0102 (Artificial Intelligence), NCES CIP 2020.',
    },
  ],
  laborMarket: {
    medianSalary: 0,
    salaryRange: 'Varies by employer',
    growthRate: 'Contact admissions for current local labor-market information',
    source: 'No labor-market source is recorded for this program yet',
    sourceYear: 2026,
    region: 'National',
  },
  careers: [
    { title: 'AI Workflow Assistant', salary: 'Varies by employer' },
    { title: 'AI Support and Automation Assistant', salary: 'Varies by employer' },
  ],
  cta: {
    applyHref: '/enroll/ai-engineering',
    enrollHref: '/enroll/ai-engineering',
    requestInfoHref: '/programs/ai-engineering/request-info',
    advisorHref: '/contact',
  },
  programDescription: [
    'Build an AI application with Python, check its answers against source documents and present a working capstone. The online course includes 30 lessons across 150 hours.',
    'Practice data preparation, model evaluation, prompt design, retrieval and safe automation. Use a workflow simulation, document the results of your capstone project and complete a final exam.',
  ],
  admissionRequirements: [
    'Basic computer literacy',
    'Comfort reading and writing plain English',
    'No prior coding experience required',
  ],
  modality: 'Online through the Elevate learning platform',
  employerPartners: ['Contact admissions for current employer partners'],
  pricingIncludes: [
    '30 online lessons across eight modules',
    'Workflow simulation and assessments',
    'Capstone project and portfolio exercises',
    'Elevate completion certificate upon successful completion',
  ],
  paymentTerms: 'Self-pay tuition is $4,500. Review the full payment and installment options at enrollment.',
  faqs: [
    { question: 'How long is the course?', answer: 'Allow 150 hours. At 15 hours per week, that works out to about 10 weeks.' },
    { question: 'What will I build?', answer: 'You will build, test and document an AI workflow for your portfolio.' },
    { question: 'How much is tuition?', answer: 'Self-pay tuition is $4,500. External certification exams are separate.' },
    { question: 'Is workforce funding available?', answer: 'This program is not currently approved for WIOA funding.' },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'AI Engineering' },
  ],
  metaTitle: 'AI Engineering | Elevate for Humanity',
  metaDescription: 'Build an AI application with Python, check its answers against source documents and present a working capstone. The online course includes 30 lessons across 150 hours.',
  funding: {
    fssa_eligible: false,
    wioa_eligible: false,
    wrg_eligible: false,
    jobReadyIndyEligible: false,
    fundingNotes: 'Self-pay only.',
  },
  lmsCourseSlug: 'ai-engineering-v2-20261224',
};
