/**
 * lib/simulations/registry.ts
 *
 * Generic catalog of hands-on simulation modules that a Course Builder
 * author can attach to a lesson as a `simulation` activity (see
 * BuilderLesson activities in lib/course-builder/schema.ts). The builder
 * picker and the publish checklist read from here — nothing is hardcoded
 * to a single simulation.
 *
 * Registering a new simulation = adding one registerSimulation() call for
 * it in this file (or in the module that ships it, imported by the builder
 * at load). Example — the HVAC manifold-gauge / refrigerant-charging
 * simulator registers exactly this way when its branch lands:
 *
 *   registerSimulation({
 *     id: 'hvac-manifold-gauge-charging',
 *     title: 'Manifold Gauge & Refrigerant Charging Simulator',
 *     trade: 'hvac',
 *     component: 'HvacManifoldGaugeSimulator',
 *     description: '...',
 *   });
 */
export interface SimulationModule {
  /** Stable id stored on the lesson activity (simulationId). */
  id: string;
  title: string;
  /** Trade/category key, e.g. 'hvac', 'cosmetology', 'business'. */
  trade?: string;
  /** Learner-side component key the course player resolves to render it. */
  component: string;
  description?: string;
}

const modules = new Map<string, SimulationModule>();

export function registerSimulation(module: SimulationModule): SimulationModule {
  if (!module.id?.trim()) throw new Error('Simulation module requires an id');
  if (!module.component?.trim())
    throw new Error(`Simulation module ${module.id} requires a component key`);
  modules.set(module.id, module);
  return module;
}

export function listSimulations(): SimulationModule[] {
  return [...modules.values()].sort((a, b) => a.title.localeCompare(b.title));
}

export function getSimulation(id: string | null | undefined): SimulationModule | null {
  if (!id) return null;
  return modules.get(id) ?? null;
}

// ── Modules available in the system today ────────────────────────────────────

// Interactive HVAC equipment simulation already live in the LMS
// (components/lms/HVACSimulation.tsx, scenarios in lib/lms/hvac-simulations.ts,
// surfaced to learners through components/lms/HvacSystemLab.tsx).
registerSimulation({
  id: 'hvac-equipment-simulation',
  title: 'HVAC Equipment Simulation',
  trade: 'hvac',
  component: 'HVACSimulation',
  description:
    'Interactive HVAC equipment simulation: components, refrigerant cycle, and system operation scenarios.',
});

// Business of Retail scenario simulation lab already live in the LMS
// (components/lms/BusinessRetailWorkbookLab.tsx) — case-based decisions with
// numeric self-checks, used by the Business & Entrepreneurship course.
registerSimulation({
  id: 'business-retail-scenario-lab',
  title: 'Business of Retail — Scenario Simulation Lab',
  trade: 'business',
  component: 'BusinessRetailWorkbookLab',
  description:
    'Retail case scenarios (Cases A/B/C): read the facts, make the decision, and check the numbers.',
});

// Manifold gauge + refrigerant charging lab for the EPA 608 course
// (components/lms/ManifoldGaugeSimulator.tsx, scenario + server-side scorer
// in lib/lms/manifold-gauge-simulation.ts). Attempts are scored through the
// learner interactions API and recorded in interaction_progress; venting
// refrigerant hard-fails the attempt under Clean Air Act §608.
registerSimulation({
  id: 'hvac-manifold-gauge-charging',
  title: 'Manifold Gauge & Refrigerant Charging Simulator',
  trade: 'hvac',
  component: 'HvacManifoldGaugeSimulator',
  description:
    'Hands-on manifold gauge lab: connect the gauges, calculate superheat and subcooling from the PT chart, and charge an undercharged R-410A TXV system to its subcooling target — recover, never vent.',
});

// Scenario-engine labs (lib/lms/scenario-simulation.ts): inspection,
// decision, and calculation scenarios scored server-side through the
// learner interactions API and recorded in interaction_progress, rendered
// by components/lms/ScenarioSimulator.tsx.
registerSimulation({
  id: 'ai-engineering-workflow-lab',
  title: 'AI Workflow Lab — Brief It, Test It, Verify It, Ship It Safely',
  trade: 'ai-engineering',
  component: 'ScenarioSimulator',
  description:
    'The AI Engineering capstone rehearsal: narrow-AI judgment, structured prompting, test-set iteration math, outside verification, the never-paste list (hard fail), and API key custody.',
});

registerSimulation({
  id: 'business-operations-lab',
  title: 'Small Business Operations Lab — Price It, Break Even, Mind the Cash',
  trade: 'business',
  component: 'ScenarioSimulator',
  description:
    'ESB financials in action: cost classification, a break-even computation, margin versus markup, the true cost of a discount, and cash-flow timing judgments.',
});

registerSimulation({
  id: 'bookkeeping-month-end-lab',
  title: 'Month-End Bookkeeping Lab — Entries, Reconciliation, and the File Check',
  trade: 'bookkeeping',
  component: 'ScenarioSimulator',
  description:
    'Close a month: double-entry direction, a bank reconciliation computed from timing items, book-versus-bank adjustments, trial-balance limits, and a month-end file audit.',
});

registerSimulation({
  id: 'esthetician-treatment-room-lab',
  title: 'Treatment Room Lab — Consult, Turn Over, Treat, Refer, Record',
  trade: 'esthetics',
  component: 'ScenarioSimulator',
  description:
    'One wax appointment: contraindication screening (consent never overrides it), room turnover, mid-service stop judgment, lesion observation and referral without diagnosis, and the confidential record.',
});

registerSimulation({
  id: 'nail-station-lab',
  title: 'Nail Station Lab — Sanitation, Observation, and the Service Decision',
  trade: 'nail-technology',
  component: 'ScenarioSimulator',
  description:
    'Station sanitation and chemical safety, observation before service — enhancing over a painful, lifted, discolored nail hard-fails — living-tissue protection, consented charges, and expiry discipline.',
});

registerSimulation({
  id: 'financial-household-money-lab',
  title: 'Household Money Lab — Budget, Safety Net, and Debt Decisions',
  trade: 'financial-literacy',
  component: 'ScenarioSimulator',
  description:
    'One household month with the course\'s fictional figures: take-home budgeting, net worth, emergency-fund placement, a scam call that hard-fails on code-sharing, and debt payoff order.',
});

registerSimulation({
  id: 'hipaa-privacy-scenario-lab',
  title: 'Privacy Scenario Lab — Disclosures, Access, and Incidents',
  trade: 'healthcare',
  component: 'ScenarioSimulator',
  description:
    'A clinic shift of privacy decisions: verify before disclosing, minimum necessary (and its treatment exception), role-based access, workspace safeguards, and incident reporting — disclosing to an unverified caller or concealing an incident hard-fails.',
});

registerSimulation({
  id: 'osha-hazard-inspection-lab',
  title: 'Hazard Inspection Lab — Walk the Space, Rank the Risk, Choose the Control',
  trade: 'workplace-safety',
  component: 'ScenarioSimulator',
  description:
    'A full walkthrough inspection: hazard recognition (including the safety-versus-privacy distinction), reporting order by risk, hierarchy-of-controls choices, and PPE judgment — running an unguarded machine hard-fails.',
});

registerSimulation({
  id: 'cosmetology-salon-client-lab',
  title: 'Salon Client Lab — Consultation, Color, and Infection Control',
  trade: 'cosmetology',
  component: 'ScenarioSimulator',
  description:
    'A full color-client visit: station reset to infection-control standard, consultation, hair and scalp analysis, the skin-test versus strand-test decision, a label mixing calculation, and documentation — proceeding on an irritated scalp hard-fails.',
});

registerSimulation({
  id: 'barbering-client-lab',
  title: 'Barbershop Client Lab — Consultation, Tools, and the Razor',
  trade: 'barbering',
  component: 'ScenarioSimulator',
  description:
    'One barbershop visit: tool processing (clean, disinfect per label, sharps discipline), the consultation, a scalp finding that pauses the service, razor preparation, price confirmation, and the client record.',
});

registerSimulation({
  id: 'welding-weld-booth-lab',
  title: 'Weld Booth Lab — Set Up, Weld, and Inspect a Coupon',
  trade: 'welding',
  component: 'ScenarioSimulator',
  description:
    'Booth job end to end: PPE and booth check, the hot-work fire call, GMAW machine setup, the diagonal squareness proof, bead reading, and a finished-coupon visual inspection with a crack disposition that hard-fails if accepted or concealed.',
});

// Forklift pre-operation inspection + safe load handling lab for the
// Forklift and Manufacturing Operations course
// (components/lms/ForkliftSimulator.tsx, scenario + server-side scorer in
// lib/lms/forklift-simulation.ts). Attempts are scored through the learner
// interactions API and recorded in interaction_progress; operating a truck
// with known safety defects, lifting past rated capacity, or travelling
// with the load raised hard-fails the attempt under OSHA 29 CFR 1910.178.
registerSimulation({
  id: 'forklift-inspection-load-lab',
  title: 'Forklift Inspection & Safe Load Handling Simulator',
  trade: 'forklift',
  component: 'ForkliftSimulator',
  description:
    'Hands-on forklift lab: work a ten-item pre-operation inspection with planted defects, make the tag-out decision, calculate derated capacity from the data plate, judge three loads, and finish with safe travel and shutdown — per OSHA 1910.178.',
});

// Beauty chemical-technique labs (Dec 2026 v2 build-out): the technique
// layer — formulas, ratios, timing, neutralization — that the original
// beauty courses taught only as recognition rules. Scenario engine,
// server-side scorer in lib/lms/scenario-simulation.ts.
registerSimulation({
  id: 'barber-chemical-texture-lab',
  title: 'Chemical Texture Lab — Relaxer Service, Full Procedure',
  trade: 'barbering',
  component: 'ScenarioSimulator',
  description:
    'A complete relaxer retouch: station inspection, hair and scalp analysis with a postpone decision, new-growth measurement, strength selection, new-growth-only application order, timing and smoothing inside the manufacturer ceiling, and pH-verified neutralization — overlap and broken-skin choices hard-fail.',
});

registerSimulation({
  id: 'cosmetology-color-formulation-lab',
  title: 'Color Formulation Lab — Levels, Developer, and Ratios',
  trade: 'cosmetology',
  component: 'ScenarioSimulator',
  description:
    'Color as working math: levels of lift, developer volume selection, 1:1.5 mixing by weight, gray-coverage formulation, complementary-tone neutralization, and a lightener-overlap refusal that hard-fails.',
});

registerSimulation({
  id: 'esthetician-peel-protocol-lab',
  title: 'Peel Protocol Lab — Selection, Timing, and Neutralization',
  trade: 'esthetics',
  component: 'ScenarioSimulator',
  description:
    'Chemical exfoliation end to end: contraindication screening (isotretinoin, cold sore, fresh waxing, sunburn), acid selection by skin and Fitzpatrick type, series spacing math, response-over-clock neutralization, and post-peel homecare — proceeding over a contraindication hard-fails.',
});

registerSimulation({
  id: 'nail-gel-system-lab',
  title: 'Gel System Lab — Selection, Cure, and Safe Removal',
  trade: 'nail-technology',
  component: 'ScenarioSimulator',
  description:
    'Gel as a matched system: soft vs hard gel by client, lamp/wavelength matching with full-cure discipline, cure-time scheduling math, e-file speed and grit control, and soak-off removal — prying, MMA, and under-cure choices hard-fail.',
});

// Beauty 3D station labs (Dec 2026 v2 build-out): one full service worked
// at each program's 3D workstation (components/lms/WorkbookStation3D.tsx),
// player components/lms/BeautyStationSimulation.tsx, config + server-side
// scorer in lib/lms/beauty-station-simulation.ts.
registerSimulation({
  id: 'barber-station-3d',
  title: '3D Barber Station — The Fade, Start to Finish',
  trade: 'barbering',
  component: 'BeautyStationSimulation',
  description:
    'A complete fade at the 3D barber station: crown growth read, a scalp finding that refers out, guard verification, nape guideline, parietal blend, sideburn outline, finish product, and station close-out.',
});

registerSimulation({
  id: 'cosmetology-station-3d',
  title: '3D Styling Station — Color Service Setup and Thermal Finish',
  trade: 'cosmetology',
  component: 'BeautyStationSimulation',
  description:
    'Color service setup at the 3D styling station: four-section parting, nape-first application, developer verification, crown-whorl planning, and thermal-finish temperature discipline — max heat on lightened hair hard-fails.',
});

registerSimulation({
  id: 'esthetician-station-3d',
  title: '3D Treatment Room — The Facial, Room to Close-Out',
  trade: 'esthetics',
  component: 'BeautyStationSimulation',
  description:
    'A full facial in the 3D treatment room: draping, magnifying-lamp analysis, a lesion referral, T-zone work, analysis-led product selection, a retinoid peel contraindication, and room turnover.',
});

registerSimulation({
  id: 'nail-station-3d',
  title: '3D Nail Station — Enhancement Service, Plate to Close-Out',
  trade: 'nail-technology',
  component: 'BeautyStationSimulation',
  description:
    'An enhancement service at the 3D nail station: plate assessment, a Pseudomonas referral, cuticle scope discipline, gel/lamp matching, and station reset — cutting living cuticle tissue and sealing an infected nail hard-fail.',
});

// Platform thin-course build-out labs (Dec 2026 v2): scenario-engine
// configs authored for the programs whose courses carried no simulation
// at all. Server-side scorer in lib/lms/scenario-simulation.ts.
registerSimulation({
  id: 'emt-patient-assessment-lab',
  title: 'Patient Assessment Lab — Size-Up to Transport Decision',
  trade: 'ems',
  component: 'ScenarioSimulator',
  description:
    'One full EMT assessment: scene size-up with planted hazards, primary assessment in ABC order, a computed GCS, shock recognition from a vital-sign set, and the load-and-go transport call — delaying an airway intervention hard-fails.',
});

registerSimulation({
  id: 'cna-resident-care-lab',
  title: 'Resident Care Lab — Observe, Record, Report',
  trade: 'healthcare',
  component: 'ScenarioSimulator',
  description:
    'A morning of CNA judgment: competing call lights, a change of condition reported with measured facts, an intake/output calculation, dignity during personal care, and a fall-risk room round — administering medication hard-fails.',
});

registerSimulation({
  id: 'cdl-pre-trip-inspection-lab',
  title: 'Pre-Trip Inspection Lab — Work the Sequence, Make the Calls',
  trade: 'transportation',
  component: 'ScenarioSimulator',
  description:
    'An ELDT pre-trip worked in order: engine-compartment defect hunt, the air brake test judged by its psi limits, an out-of-service refusal under dispatch pressure, coupling proof by tug test and visual check, and a full light check.',
});

registerSimulation({
  id: 'culinary-food-safety-lab',
  title: 'Food Safety Lab — Temperatures, Time, and the Right Refusals',
  trade: 'culinary',
  component: 'ScenarioSimulator',
  description:
    'ServSafe rules as decisions: walk-in storage order, the 4-hour danger-zone discard, two-stage cooling math, a 165°F poultry verification, and a severe-allergen ticket handled with the full protocol.',
});

registerSimulation({
  id: 'tax-preparation-practice-lab',
  title: 'Tax Practice Lab — Due Diligence and the Right Refusals',
  trade: 'tax-preparation',
  component: 'ScenarioSimulator',
  description:
    'A filing-season day: Form 8867 due diligence on an unsubstantiated EITC claim, a worked Schedule SE computation, a ghost-preparation refusal, a duplicate-SSN reject resolved by tie-breaker rules, and a closing file audit.',
});

registerSimulation({
  id: 'dental-assistant-operatory-lab',
  title: 'Operatory Lab — Set Up, Assist, Protect, and Turn Over',
  trade: 'dental-assisting',
  component: 'ScenarioSimulator',
  description:
    'Work one restorative appointment the way the course teaches it: turn the operatory over to infection-control standard, verify the setup against the procedure tray, make the radiography safety call, calculate a material mix, read the patient finding that changes the plan, and close the chart.',
});

registerSimulation({
  id: 'pharmacy-technician-fill-lab',
  title: 'Fill Counter Lab — Verify, Calculate, Fill, and Counsel Within Scope',
  trade: 'pharmacy',
  component: 'ScenarioSimulator',
  description:
    'Work a morning at the fill counter: screen the queue for the orders that must stop, verify a days-supply calculation, make the controlled-substance call, judge look-alike/sound-alike risks, and hand off counselling the way the law requires.',
});

registerSimulation({
  id: 'medical-assistant-clinic-lab',
  title: 'Clinic Lab — Room the Patient, Run the Numbers, Protect the Record',
  trade: 'medical-assisting',
  component: 'ScenarioSimulator',
  description:
    'Work a clinic morning as the medical assistant: room patients and judge what must be escalated, convert and calculate the measurements the chart depends on, make the injection-safety call, and protect the record at checkout.',
});

registerSimulation({
  id: 'phlebotomy-draw-lab',
  title: 'Draw Station Lab — Identify, Order, Draw, and Label It Right',
  trade: 'phlebotomy',
  component: 'ScenarioSimulator',
  description:
    'Work a morning draw list: verify the orders that must stop, follow the order of draw, make the patient-identification call, calculate the paediatric volume limit, and label and transport to standard.',
});

registerSimulation({
  id: 'dsp-support-lab',
  title: 'Support Lab — Dignity, Observation, and the Right Escalation',
  trade: 'direct-support',
  component: 'ScenarioSimulator',
  description:
    'Work a support shift in a group home: judge the morning observations that must be reported, make the rights call at the door, calculate medication-pass timing from the MAR, and close the shift note to standard.',
});

registerSimulation({
  id: 'chw-field-lab',
  title: 'Field Lab — Visit, Screen, Connect, and Follow Through',
  trade: 'community-health',
  component: 'ScenarioSimulator',
  description:
    'Work a CHW field day: prioritise the home-visit findings, make the confidentiality call in a shared household, calculate a screening result, and connect a family to resources without overstepping scope.',
});

registerSimulation({
  id: 'first-aid-response-lab',
  title: 'Response Lab — Recognise, Act, and Hand Over',
  trade: 'first-aid',
  component: 'ScenarioSimulator',
  description:
    'Work one community event as the first-aid responder: run the scene check, make the bleeding-control call, calculate compression depth and rate targets from the guidelines the course teaches, and hand over to EMS to standard.',
});

registerSimulation({
  id: 'electrical-service-lab',
  title: 'Service Lab — De-Energise, Calculate, Wire, and Test',
  trade: 'electrical',
  component: 'ScenarioSimulator',
  description:
    'Work a residential service day: prove the panel safe before touching it, make the lockout call, run the load calculation the NEC method teaches, judge the defects in a rough-in, and test before you energise.',
});

registerSimulation({
  id: 'plumbing-service-lab',
  title: 'Service Call Lab — Make It Safe, Size It, Fit It, Prove It',
  trade: 'plumbing',
  component: 'ScenarioSimulator',
  description:
    'Work a plumbing service day: make the water-heater call safe, judge the defects in a DWV rough-in, run the fixture-unit calculation, and prove the finished work before you leave.',
});

registerSimulation({
  id: 'diesel-diagnostics-lab',
  title: 'Diagnostics Lab — Safety First, Then Follow the Evidence',
  trade: 'diesel',
  component: 'ScenarioSimulator',
  description:
    'Work a diesel diagnostics bay day: make the truck safe to work on, follow the no-start evidence in order, run the voltage-drop calculation, and make the repair-versus-replace call with the customer.',
});

registerSimulation({
  id: 'building-maintenance-rounds-lab',
  title: 'Rounds Lab — Walk It, Rank It, Fix It Right',
  trade: 'building-maintenance',
  component: 'ScenarioSimulator',
  description:
    'Work a building maintenance rounds shift: walk the plant and judge what you find, make the life-safety call, run the work-order math, and close out documentation the next shift can trust.',
});

registerSimulation({
  id: 'solar-install-lab',
  title: 'Install Lab — Assess, Calculate, Mount, and Commission Safely',
  trade: 'solar',
  component: 'ScenarioSimulator',
  description:
    'Work a residential rooftop install day: assess the site findings that change the design, make the fall-protection call, run the string-sizing calculation, and commission the system to standard.',
});

registerSimulation({
  id: 'intro-trades-lab',
  title: 'Trades Sampler Lab — Measure It, Level It, Work Safe',
  trade: 'skilled-trades',
  component: 'ScenarioSimulator',
  description:
    'Work a sampler day across the trades stations: run the safety round every trade shares, make the PPE call, work the tape-measure and materials math the trades run on, and judge finished work like a pro.',
});

registerSimulation({
  id: 'admin-assistant-office-lab',
  title: 'Front Office Lab — Prioritise, Protect, and Produce It Right',
  trade: 'administrative',
  component: 'ScenarioSimulator',
  description:
    'Work a front-office day: triage the inbox and the desk for what must not wait or must not leave, make the confidentiality call, run the meeting-cost calculation, and produce documents to office standard.',
});

registerSimulation({
  id: 'customer-service-desk-lab',
  title: 'Service Desk Lab — Listen, Verify, Solve, and Log It',
  trade: 'customer-service',
  component: 'ScenarioSimulator',
  description:
    'Work a customer-service shift: judge the contacts that must escalate, make the verification call before touching an account, run the refund math, and close contacts with records the next agent can use.',
});

registerSimulation({
  id: 'insurance-needs-lab',
  title: 'Needs Analysis Lab — Ask, Calculate, Recommend Within the Law',
  trade: 'insurance',
  component: 'ScenarioSimulator',
  description:
    'Work a licensed agent\'s day: screen the client facts that change the recommendation, make the replacement call the regulations govern, run the needs calculation, and document suitability the way an examiner will read it.',
});

registerSimulation({
  id: 'real-estate-transaction-lab',
  title: 'Transaction Lab — Disclose, Calculate, Protect the Client',
  trade: 'real-estate',
  component: 'ScenarioSimulator',
  description:
    'Work a transaction day as the agent: screen the file for disclosure defects, make the dual-agency call, run the closing-cost and commission math, and protect earnest money the way the licence law requires.',
});

registerSimulation({
  id: 'tax-practice-office-lab',
  title: 'Tax Office Lab — Verify, Compute, File, and Refuse Right',
  trade: 'tax-preparation',
  component: 'ScenarioSimulator',
  description:
    'Work a filing-season day in a small tax office: screen the intake facts that change the return, make the due-diligence call, run the self-employment computation, and protect client data at every step.',
});

registerSimulation({
  id: 'it-support-ticket-lab',
  title: 'Ticket Lab — Triage, Verify, Fix, and Document',
  trade: 'it-support',
  component: 'ScenarioSimulator',
  description:
    'Work an IT support shift: triage the ticket queue by real impact, make the security call on a \'helpful\' request, run the subnet and storage math support work runs on, and close tickets with notes the next tech can trust.',
});

registerSimulation({
  id: 'cybersecurity-soc-lab',
  title: 'SOC Lab — Detect, Triage, Contain, and Report',
  trade: 'cybersecurity',
  component: 'ScenarioSimulator',
  description:
    'Work a SOC analyst shift: triage the alert queue by evidence, make the containment call, run the log math that sizes an incident, and write the report an incident commander can act on.',
});

registerSimulation({
  id: 'data-analytics-lab',
  title: 'Analytics Lab — Question, Clean, Calculate, and Don\'t Mislead',
  trade: 'data-analytics',
  component: 'ScenarioSimulator',
  description:
    'Work an analyst\'s day: judge the dataset defects that invalidate results, make the chart-integrity call, run the core rate calculations, and deliver a finding a decision-maker can trust.',
});

registerSimulation({
  id: 'web-dev-ship-lab',
  title: 'Ship-It Lab — Review, Secure, Test, and Release',
  trade: 'web-development',
  component: 'ScenarioSimulator',
  description:
    'Work a junior developer\'s release day: review the pull request for the defects that ship breaches, make the secrets call, run the performance budget math, and release only what testing actually proved.',
});

registerSimulation({
  id: 'career-readiness-lab',
  title: 'Launch Lab — Portfolio, Numbers, and the Professional Call',
  trade: 'career-readiness',
  component: 'ScenarioSimulator',
  description:
    'Work your graduation-to-career capstone as a real launch: judge the portfolio pieces that are not ready, make the application-integrity call, run the job-offer comparison math, and handle the workplace situations your first 90 days will actually bring.',
});

registerSimulation({
  id: 'life-coach-session-lab',
  title: 'Coaching Session Lab — Listen, Bound, and Refer Right',
  trade: 'life-coaching',
  component: 'ScenarioSimulator',
  description:
    'Work a coaching day: judge the session moments that cross scope, make the crisis-referral call, run the practice\'s session math, and document within the coaching (not therapy) lane.',
});

registerSimulation({
  id: 'nrf-retail-lab',
  title: 'Retail Floor Lab — Serve, Protect, and Do the Till Math',
  trade: 'retail',
  component: 'ScenarioSimulator',
  description:
    'Work a retail shift the RISE Up way: judge the floor situations that need action, make the loss-prevention call that keeps you legal and safe, run the register math, and close the sale like a professional.',
});

registerSimulation({
  id: 'reentry-navigation-lab',
  title: 'Reentry Navigation Lab — Plan, Prioritise, and Keep the Trust',
  trade: 'reentry',
  component: 'ScenarioSimulator',
  description:
    'Work a reentry specialist\'s week: triage a returning citizen\'s first-week needs by what unblocks everything else, make the confidentiality call, run the supervision-timeline math, and build a plan the client actually owns.',
});

registerSimulation({
  id: 'phlebotomy-cpt-practicum-lab',
  title: 'Phlebotomy CPT Practicum Lab — Cultures, Timed Draws, and Specimens That Survive the Lab',
  trade: 'phlebotomy',
  component: 'ScenarioSimulator',
  description:
    'Work a timed CPT practicum round: collect blood cultures aseptically, hit a glucose tolerance draw time, judge the technique faults that haemolyse specimens, respond to a fainting patient, and decide which specimens the lab will reject.',
});

registerSimulation({
  id: 'ekg-12lead-recording-lab',
  title: 'EKG 12-Lead Recording Lab — Placement, Rate, Artifact, and the Tracing You Escalate',
  trade: 'ekg',
  component: 'ScenarioSimulator',
  description:
    'Run morning ECG cart rounds: verify V1–V6 and limb electrode placement by landmark, calculate a heart rate from the tracing, diagnose the artifact ruining a recording, troubleshoot patient prep, and make the escalation call when a patient reports chest pain.',
});

registerSimulation({
  id: 'billing-claims-workstation-lab',
  title: 'Billing Claims Workstation Lab — Scrub It, Read the EOB, Work the Denial, Bill Only What Is Documented',
  trade: 'medical-billing',
  component: 'ScenarioSimulator',
  description:
    'Work a biller\'s queue at a multi-provider clinic: scrub CMS-1500 claims for the errors a clearinghouse will reject, calculate the true patient balance from an EOB, find the root cause of a denial, make the eligibility and prior-authorisation call, and hold the line on compliance.',
});

registerSimulation({
  id: 'pct-care-round-lab',
  title: 'Care Round Lab — Report, Protect, and Stay in Scope',
  trade: 'patient-care',
  component: 'ScenarioSimulator',
  description:
    'Work a PCT morning care round on a medical-surgical unit: judge a full set of vital signs, work intake and output, move a fall-risk patient safely, protect a patient at aspiration risk, and check specimen, catheter, and ostomy care.',
});

registerSimulation({
  id: 'peer-recovery-session-lab',
  title: 'Peer Recovery Session Lab — Support With Boundaries',
  trade: 'peer-recovery',
  component: 'ScenarioSimulator',
  description:
    'Work a peer support specialist\'s day at an Indiana recovery community center: hold professional boundaries, use motivational interviewing in a one-to-one session, document only what belongs in a progress note, bill time in correct units, and act when safety overrides confidentiality.',
});

registerSimulation({
  id: 'peer-recovery-jri-support-lab',
  title: 'Peer Recovery JRI Support Lab — First Steps in Peer Support',
  trade: 'peer-recovery',
  component: 'ScenarioSimulator',
  description:
    'Try the basics of peer support in one short lab: recognize what peer support is and is not, listen well, connect someone to a community resource, add up a week of check-ins, and learn the moment a supervisor needs to step in.',
});

registerSimulation({
  id: 'automotive-diagnostic-bay-lab',
  title: 'Diagnostic Bay Lab — Prove It Before You Replace It',
  trade: 'automotive',
  component: 'ScenarioSimulator',
  description:
    'Work one repair order in a diagnostic bay: secure the vehicle and the bay, follow a scan-tool diagnostic strategy in order, measure with precision, judge brakes against the discard specification, and handle refrigerant the legal way.',
});

registerSimulation({
  id: 'manufacturing-production-lab',
  title: 'Production Lab — Safe Station, True Dimensions',
  trade: 'manufacturing',
  component: 'ScenarioSimulator',
  description:
    'Run a first shift on a bracket production line: make the workstation safe, read the blueprint for the dimension that controls the part, work the tolerance calculation, and triage defects the way a quality-minded technician does.',
});

registerSimulation({
  id: 'forklift-yard-lab',
  title: 'Forklift Yard Lab — Walk It, Weigh It, Then Move It',
  trade: 'forklift',
  component: 'ScenarioSimulator',
  description:
    'Start a warehouse shift the OSHA way: walk the pre-operation inspection and ground a defective truck, work the data-plate capacity calculation for a long load, then make the travel, people, and parking calls that keep a busy yard safe.',
});
