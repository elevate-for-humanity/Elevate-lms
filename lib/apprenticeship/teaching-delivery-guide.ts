/** Supplemental teaching/mentoring guide only. Never used in enrollment,
 * availability, grading, completion or hour-credit calculations. */
export type TeachingBlock = {
  subject: string;
  hours: number;
  instructor: string;
  assignment: string;
  host: string;
  evidence: string;
};
type TeachingMethod = Omit<TeachingBlock, 'subject' | 'hours'>;
type Outline = { title: string; hours: number }[];
type Standard = { occupationTitle: string; rapidsCode: string; relatedInstructionHours: number; relatedInstruction: readonly {title:string; hours:number}[] };
const method = (instructor:string, assignment:string, host:string, evidence:string):TeachingMethod => ({instructor,assignment,host,evidence});
const methods: Record<string, readonly TeachingMethod[]> = {
 '0030CB': [
  method('Teach the registered pathway, professional roles, privacy and service conduct; discuss a scope-of-practice scenario.', 'Write a study and supervised-work plan; explain how RTI differs from OJL.', 'Model a consultation and professional greeting; review shop policies and the assigned mentor.', 'Look for accurate role descriptions, respectful communication and separate training records.'),
  method('Teach body systems relevant to barbering, skin and nail structure, common disorders, contraindications and non-diagnostic referral.', 'Label a body-system diagram and analyze three fictional skin or nail observations, including when to stop and refer.', 'Review a simulated pre-service consultation; identify when a service must be deferred. Do not diagnose.', 'Check correct terminology, observation versus diagnosis, documented referral and safe decision.'),
  method('Teach hair and scalp structure, growth, texture, porosity, conditions and product selection; relate chemical theory to manufacturer directions.', 'Compare hair/scalp cases and justify a treatment or referral choice using product instructions.', 'Demonstrate approved scalp observation and product selection on an appropriate training model under supervision.', 'Assess correct condition recognition, product selection, manufacturer guidance and safe limits.'),
  method('Teach cross-contamination, infection control, bloodborne-pathogen response, PPE, chemical labels and workstation procedures.', 'Sequence a workstation and tool processing checklist; respond to a simulated contamination or exposure event.', 'Observe workstation setup, tool cleaning and disinfection, clean/used separation and safe closure.', 'Require all critical safety steps, correct product contact time and immediate correction of unsafe work.'),
  method('Teach tool selection, guards, sectioning, haircutting and shaving theory, draping, ergonomics and technique evaluation.', 'Annotate haircut diagrams, identify tools and explain the safe sequence for an assigned service.', 'Demonstrate supervised mannequin cutting, blending, beard design or contour work appropriate to the approved training plan.', 'Observe consultation, protective covering, safe tool control, sectioning, finish, sanitation and corrective feedback.'),
  method('Review dated official Indiana licensing and scope rules and the distinction between completion, exam eligibility and licensure.', 'Locate the relevant official rule and explain a fictional eligibility or practice-scope decision.', 'Review licensing documents and the shop supervision rules without promising eligibility.', 'Require current cited authority, accurate scope and no unsupported licensing claims.'),
  method('Teach client records, ethical retail, pricing, payment reconciliation, inventory and supervisory responsibilities.', 'Complete a fictional service ticket, inventory reorder and payment reconciliation; explain confidentiality.', 'Role-play a service record and retail recommendation using fictional customer details.', 'Check accurate totals, record completeness, privacy and truthful product recommendations.'),
  method('Review the official exam outline, revisit weak topics and coach practical mock-exam preparation.', 'Complete a distinct knowledge review and identify remediation topics; prepare a mock-practical checklist.', 'Observe a supervised mock practical within the approved scope and debrief errors.', 'Record quiz and observed performance separately; correct gaps before recommending exam readiness.'),
 ],
 '2089CB': [
  method('Teach esthetics history, ethics, scope, consent and professional practice.', 'Compare two fictional client requests and write an ethical scope decision.', 'Model consent and respectful privacy during intake.', 'Correct scope, consent and confidentiality; no unsupported medical claims.'),
  method('Teach relevant anatomy, physiology, skin structure and disorders with referral boundaries.', 'Label skin structures and classify fictional warning signs as observe, defer or refer.', 'Review a simulated client skin observation without diagnosis.', 'Check accurate anatomy, contraindications and referral decisions.'),
  method('Teach skin types and conditions, ingredients, sensitivity and safe product choice.', 'Design a simple home-care recommendation for three fictional cases and justify the choices.', 'Demonstrate hygienic product selection and explain manufacturer instructions.', 'Check rationale, sensitivity precautions and appropriate limits.'),
  method('Demonstrate facial sequence and equipment principles using the approved service plan.', 'Sequence a facial service and explain equipment checks.', 'Observe safe supervised facial setup, cleansing and closure on an appropriate practice subject.', 'Verify preparation, consent, equipment checks, technique and sanitation.'),
  method('Teach safety, sanitation, exposure control and boundaries for exfoliation, waxing and chemical services.', 'Write an infection-control checklist and decide when a service must be stopped or referred.', 'Demonstrate safe workstation setup and simulated contraindication decisions; no unsupervised chemical procedure.', 'All critical safety steps pass; refer or defer when indicated.'),
  method('Teach color selection, face shapes, hygienic makeup application and inclusive consultation.', 'Create a fictional client makeup plan with a hygienic tool and product checklist.', 'Supervise selected makeup techniques on an appropriate practice subject.', 'Check hygiene, informed selection, technique and client comfort.'),
  method('Use dated official state laws and licensing requirements; distinguish training from licensure.', 'Find the official rule for a scope scenario and cite it.', 'Review scope and supervision policy with the apprentice.', 'Require the correct official authority and safe scope decision.'),
  method('Teach client care, retail ethics, records, pricing and business communication.', 'Complete a fictional appointment, service record and product recommendation.', 'Role-play intake and checkout using fictional details.', 'Check accurate records, respectful communication and truthful sales advice.'),
  method('Review required state exam topics and observed practical readiness.', 'Complete a written practice review and list weak areas for coaching.', 'Observe a mock practical within the registered scope.', 'Track theory review and actual observed skills separately.'),
 ],
 '2090CB': [
  method('Introduce sanitation, safe setup and apprentice scope.', 'Create a clean-to-used workstation checklist.', 'Model workspace preparation and cleanup.', 'Verify clean/used separation, processing and every critical hygiene step before practice.'),
  method('Teach the history and occupational roles of nail technology.', 'Describe the apprentice, mentor and instructor responsibilities.', 'Review the individual plan and supervision requirements.', 'Correct role and training record distinctions.'),
  method('Teach disinfection, cross-contamination, PPE and dated state rules.', 'Solve sanitation and exposure scenarios; cite a relevant official rule.', 'Observe tool processing and workstation procedures.', 'Correct manufacturer instructions, contact time and scope; stop unsafe practice.'),
  method('Teach nail anatomy, surrounding skin, disorders and referral.', 'Label a nail diagram and explain when a service must be deferred.', 'Role-play pre-service observation and referral without diagnosis.', 'Accurate anatomy, tissue protection and referral.'),
  method('Demonstrate selection and inspection of nail tools; explain safe controls.', 'Match tools to tasks and identify unsafe tool conditions.', 'Observe appropriate tool handling on a training hand.', 'Correct tool choice and control without injury.'),
  method('Teach manicure and pedicure sequence, preparation and living-tissue protection.', 'Sequence a safe service for a fictional client.', 'Observe supervised practice on an appropriate training subject.', 'Check preparation, consent, gentle technique, sanitation and comfort.'),
  method('Teach nail art and enhancement theory, manufacturer guidance, exposure and repair decisions.', 'Plan a design and explain product choice and safe removal.', 'Observe approved nail art or enhancement practice on a training hand under supervision.', 'Check design execution, safe handling, surface protection and cleanup.'),
  method('Teach professional conduct, career readiness, attendance and communication.', 'Build a realistic learning plan and practice a professional response.', 'Coach punctuality, feedback and professional client conduct.', 'Clear communication and accurate training plan.'),
  method('Teach inventory, ethical sales, pricing and salon records.', 'Complete a fictional inventory and price calculation.', 'Role-play an honest product recommendation and record.', 'Check totals, privacy and truthful product claims.'),
  method('Teach client consultation, consent, comfort and follow-up.', 'Write a service plan and response to a fictional complaint.', 'Observe a consent-based consultation.', 'Respectful communication, scope and clear follow-up.'),
  method('Teach résumé and portfolio preparation, consent and privacy.', 'Create a fictional portfolio entry and a résumé outline.', 'Review appropriate documentation of supervised practice.', 'Accurate descriptions; no unauthorized customer images or credential claims.'),
  method('Review the approved written and practical objectives and correct weak areas.', 'Complete practice review, self-assess and prepare a mock-practical checklist.', 'Observe a supervised mock practical; document coaching and any corrections.', 'Keep theory score and observed practical verification separate; no automatic completion.'),
 ],
};

export const GUIDE_PROGRAM_SLUGS = [
 'barber-apprenticeship','cosmetology-apprenticeship','esthetician-apprenticeship','esthetics-apprenticeship',
 'nail-technician-apprenticeship','nail-tech-apprenticeship','manicurist-apprenticeship',
 'culinary-apprenticeship','youth-culinary-apprenticeship','building-services-technician',
 'emt-apprenticeship','electrical','plumbing','hvac-technician','automotive-technician','diesel-mechanic',
 'industrial-maintenance','building-maintenance','janitorial','janitorial-apprenticeship','housekeeping',
] as const;

export function isApprenticeshipTeachingGuide(slug: unknown): boolean {
 const value = typeof slug === 'string' ? slug : '';
 return GUIDE_PROGRAM_SLUGS.some(p=>value===p || value.startsWith(p+'-v2-') || value.startsWith(p+'-complete-') || value.startsWith(p+'-curriculum-development'));
}

export function buildTeachingBlocks(standard: Standard | null): TeachingBlock[] {
 if(!standard) return [];
 const teaching = methods[standard.rapidsCode];
 if(!teaching || teaching.length !== standard.relatedInstruction.length) return [];
 const total = standard.relatedInstruction.reduce((sum, row)=>sum+row.hours,0);
 if(total !== standard.relatedInstructionHours || standard.relatedInstruction.some(row=>!Number.isInteger(row.hours)||row.hours<=0)) return [];
 return standard.relatedInstruction.map((row,i)=>({subject:row.title,hours:row.hours,...teaching[i]}));
}

export function suggestedTeachingWeeks(blocks: readonly TeachingBlock[], hoursPerWeek=10) {
 if(!Number.isInteger(hoursPerWeek)||hoursPerWeek<=0) throw Error('Invalid suggested weekly hours');
 const weeks:{week:number;hours:number;subjects:{subject:string;hours:number}[]}[]=[];
 for(const block of blocks) {
  let remaining=block.hours;
  if(!Number.isInteger(remaining)||remaining<=0) throw Error('Invalid teaching block hours');
  while(remaining>0) {
   if(!weeks.length || weeks[weeks.length-1].hours===hoursPerWeek) weeks.push({week:weeks.length+1,hours:0,subjects:[]});
   const week=weeks[weeks.length-1], hrs=Math.min(remaining,hoursPerWeek-week.hours);
   week.hours+=hrs; week.subjects.push({subject:block.subject,hours:hrs}); remaining-=hrs;
  }
 }
 return weeks;
}

type SupplementalBlock=TeachingMethod & {subject:string};
const supplemental=(subject:string,instructor:string,assignment:string,host:string,evidence:string):SupplementalBlock=>({subject,...method(instructor,assignment,host,evidence)});
/** Topic-level support while signed hours/complete lesson plans are being verified.
 * These are not occupational requirements, released lessons or new clinical/technical authority. */
const supplements: Record<string, readonly SupplementalBlock[]> = {
 'cosmetology-apprenticeship': [
  supplemental('Orientation, professional ethics and safety','Teach the actual handbook, scope, attendance/RTI separation and salon hygiene.','Complete a scope and workstation safety scenario.','Review consent, assigned supervisor, safe station and tool preparation.','Verify professional communication, scope and all safety steps.'),
  supplemental('Hair and scalp, haircutting and styling','Teach assigned hair science, consultation, tool selection and hairstyle concepts.','Compare fictional hair profiles and prepare a style plan.','Coach safe supervised practice on an appropriate training model.','Observe preparation, technique, comfort, finish and sanitation.'),
  supplemental('Chemical texture, thermal styling and color theory','Teach conceptual product choice, incompatibilities and manufacturer directions; include contraindication/referral decisions.','Analyze fictional service requests and safety checkpoints.','Demonstrate approved procedures only under qualified supervision; defer unsafe requests.','Record safety judgment, product instructions, technique and corrective feedback.'),
  supplemental('Skin care, makeup and nail care','Teach the assigned skin/nail topics, hygiene and scope distinctions.','Develop a fictional client consultation and appropriate service plan.','Observe permitted practice on appropriate training models.','Verify consent, hygiene, service boundaries and client comfort.'),
  supplemental('Salon business and exam preparation','Teach ethical retail, client records, professional responsibilities and current exam topics.','Complete a fictional service receipt and practice knowledge review.','Coach mock practical preparation and review workplace records.','Separate actual observed performance, quiz scores and state exam readiness.'),
 ],
 'culinary-apprenticeship': [
  supplemental('Kitchen safety and sanitation','Use approved food-safety materials, allergen awareness and hygiene.','Analyze a fictional cross-contamination scenario and create a station checklist.','Observe authorized kitchen setup and safe sanitation practices.','Require critical hygiene and allergy safety checks; record correction.'),
  supplemental('Production workflow, recipes and costing','Teach recipe reading, scaling, measurement and safe mise en place from assigned content.','Scale a fictional recipe and prepare an ingredient and cost list.','Demonstrate approved kitchen stations and supervise preparation.','Verify calculation accuracy, cleanliness, organization and instructor feedback.'),
  supplemental('Food service and professional readiness','Teach communication, teamwork and documentation under the approved kitchen plan.','Create a mock production schedule and customer/allergen communication scenario.','Observe supervised teamwork and end-of-shift cleanup.','Record observed work and competency evidence separately from course assessments.'),
 ],
 'building-services-technician': [
  supplemental('Worksite safety and inspection','Teach hazard recognition, incident reporting, PPE and limits of authorization.','Create a fictional building inspection checklist and escalation log.','Observe an authorized safety walkthrough, without hazardous repairs.','Identify hazards correctly, prevent unauthorized work and document escalation.'),
  supplemental('Routine building care and work orders','Teach preventive maintenance documentation, inventory and service communication.','Prepare a mock work order and supply inventory.','Supervise only the approved routine tasks and demonstrate documentation.','Check work-order accuracy, safety, quality and supervisor feedback.'),
  supplemental('Service quality and professional records','Teach inspection, corrective action, customer communication and completion evidence.','Review a fictional work order and identify quality gaps.','Mentor the apprentice through an authorized inspection and debrief.','Record actual observations and separate task evidence from training credit.'),
 ],
 'emt-apprenticeship': [
  supplemental('Professional role and clinical safety','Use an authorized EMT training provider’s approved curriculum and equipment.','Complete a fictional ethics, privacy and scene-safety case study.','No patient care without required authority and qualified supervision.','Qualified instructor verifies the approved clinical scope and evidence; no certification from simulation.'),
  supplemental('Classroom simulation and documentation','Review assigned scenarios only through the approved licensed training arrangement.','Document a fictional training scenario and explain when to seek qualified help.','Practice only in approved simulation/lab or clinical placement.','Require qualified instructor review and the approved practical assessment process.'),
 ],
 'electrical': [
  supplemental('Electrical safety and theory','Teach foundational concepts with approved training materials and de-energized simulation.','Interpret a fictional basic circuit diagram and identify safety boundaries.','Use approved de-energized training equipment; never authorize energized work.','Verify conceptual accuracy, safe boundaries and qualified-supervisor review.'),
  supplemental('Tools, measurement and documentation','Teach identification, recordkeeping and safe interpretation of measurements.','Complete a mock inspection record and explain escalation for unsafe findings.','Observe authorized supervised practice only.','Check correct records and safe escalation; no independent work authorization.'),
 ],
 'plumbing': [
  supplemental('Worksite safety and system identification','Teach assigned system concepts, safe tools and escalation.','Label a training diagram and identify potential worksite hazards.','Demonstrate approved mock-up activities under supervision.','Assess correct identification, safe practice and documentation.'),
  supplemental('Service planning and inspection','Teach approved materials, work-order documentation and quality checks.','Prepare a fictional service plan and parts list.','Observe authorized supervised mock-up or worksite tasks.','Check accuracy and safety; do not infer licensing authority.'),
 ],
 'hvac-technician': [
  supplemental('HVAC fundamentals and safety','Teach approved refrigeration-cycle, electrical safety and tools theory.','Label a fictional system and explain its operating principles.','Supervise authorized lab activities only; no unlicensed refrigerant or electrical work.','Use approved rubrics; separate simulations from observed qualified practical evidence.'),
  supplemental('Diagnostics and certification readiness','Use assigned diagnostic lessons and current exam objectives.','Analyze a fictional symptom scenario and document a safe escalation plan.','Review approved simulation or lab observations and corrections.','Record assessment and qualified practical verification separately.'),
 ],
 'automotive-technician': [
  supplemental('Shop safety and service documentation','Teach approved vehicle service scope, tool safety and work-order records.','Complete a fictional intake and safety inspection checklist.','Observe only approved supervised tasks in a qualified shop.','Require safe handling, accurate documentation and supervisor feedback.'),
  supplemental('Systems theory and guided diagnostics','Use assigned course diagrams and manufacturer-authorized training references.','Explain fictional symptoms and identify appropriate qualified diagnostic steps.','Demonstrate approved training equipment and supervised lab practice.','Check reasoning and scope; no independence or credential claim from classroom work.'),
 ],
 'diesel-mechanic': [
  supplemental('Diesel shop safety and systems orientation','Teach approved systems theory, hazards and PPE from assigned course materials.','Identify systems in a training diagram and write a safety checklist.','Supervise only authorized shop activities with qualified personnel.','Verify hazard recognition and scope of authorized practice.'),
  supplemental('Maintenance documentation and diagnostics theory','Use approved manufacturer training materials for maintenance concepts.','Complete a fictional maintenance record and diagnostic case explanation.','Observe approved supervised training and document actual observations.','Evaluate records, reasoning and safe escalation.'),
 ],
 'industrial-maintenance': [
  supplemental('Industrial safety and preventive maintenance','Teach hazard recognition, approved maintenance documentation and escalation.','Prepare a fictional preventive maintenance checklist and work-order priority.','Observe authorized tasks only with required qualified supervision.','Require safety, documentation and quality checks.'),
 ],
 'janitorial': [
  supplemental('Cleaning safety and quality','Teach manufacturer-directed product use, PPE, surface care and work-order documentation.','Plan a fictional room turnover and identify unsafe product combinations.','Observe approved supervised cleanup and quality inspection.','Verify safety, service quality and accurate work records.'),
 ],
};

export function supplementalTeachingBlocks(slug:string): readonly SupplementalBlock[] {
 const key= slug==='youth-culinary-apprenticeship' ? 'culinary-apprenticeship' :
 slug==='building-maintenance' ? 'building-services-technician' :
 slug==='janitorial-apprenticeship'||slug==='housekeeping' ? 'janitorial' :
 Object.keys(supplements).find(k=>slug===k||slug.startsWith(k+'-v2-')||slug.startsWith(k+'-complete-')||slug.startsWith(k+'-curriculum-development'));
 return key ? supplements[key]??[] : [];
}
