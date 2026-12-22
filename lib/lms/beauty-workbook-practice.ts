/** Original formative rehearsals aligned to authored workbook section topics.
 * These decisions are not practical competency assessment or attendance evidence.
 */
export type BeautyStationVariant = 'barber' | 'cosmetology' | 'esthetics' | 'nail';
export type BeautyPractice = {
  id: string;
  variant: BeautyStationVariant;
  sectionNumber: number;
  title: string;
  targetId: string;
  targetPrompt: string;
  question: string;
  choices: readonly string[];
  correctIndex: number;
  explanation: string;
  assignment: string;
  rubric: readonly string[];
};
type AuthoredPractice = Omit<BeautyPractice, 'id' | 'variant' | 'sectionNumber'>;

const practice = (
  title: string,
  targetId: string,
  targetPrompt: string,
  question: string,
  choices: readonly string[],
  correctIndex: number,
  explanation: string,
  assignment: string,
  rubric: readonly string[],
): AuthoredPractice => ({
  title,
  targetId,
  targetPrompt,
  question,
  choices,
  correctIndex,
  explanation,
  assignment,
  rubric,
});

const cosmetology: Record<number, AuthoredPractice> = {
  5: practice(
    'Separate a contaminated tool',
    'used',
    'Select the used-tool container.',
    'A reusable comb falls onto a contaminated surface. What happens before its next use?',
    [
      'Return it to the clean tray after a quick wipe',
      'Separate it, then follow the approved cleaning and disinfection procedure',
      'Spray it while it remains beside clean tools',
    ],
    1,
    'Keep contaminated items away from clean equipment. Cleaning precedes compatible disinfection using the product label and site procedure.',
    'Write a station-turnover checklist for the dropped comb. Identify the label information and trainer observation needed before reuse.',
    [
      'Separates contaminated and clean items',
      'Distinguishes cleaning from disinfection',
      'Names label checks and trainer verification',
    ],
  ),
  10: practice(
    'Observe hair before planning',
    'crown',
    'Select the crown to inspect growth direction.',
    'A strong crown whorl changes how the hair lies. Which plan respects that observation?',
    [
      'Choose the same short crown length for every client',
      'Ignore growth direction because wet hair is straight',
      'Discuss the desired result and adjust the cutting plan with the trainer',
    ],
    2,
    'Growth direction affects the final shape. Observe the hair, consult the client and agree on a conservative plan before cutting.',
    'Describe how a crown whorl changes your sectioning and length plan. Include a client question and an instructor checkpoint.',
    [
      'Records growth-direction observation',
      'Connects observation to the proposed plan',
      'Includes consultation and supervision',
    ],
  ),
  12: practice(
    'Choose a controlled cutting section',
    'sections',
    'Select the top section on the mannequin.',
    'You lose sight of the guide while moving to a new section. What is the next action?',
    [
      'Pause and re-establish the guide and section control',
      'Cut a larger section to catch up',
      'Remove extra length until it appears even',
    ],
    0,
    'A visible guide and manageable sections make the result reproducible; guessing can remove unrecoverable length.',
    'Plan a mannequin cutting exercise with section size, guide checks and a stop condition. Record what the trainer must observe.',
    ['Identifies the guide', 'Explains section control', 'Defines a stop and review point'],
  ),
  13: practice(
    'Inspect a mannequin cutting result',
    'nape',
    'Select the nape section for a balance check.',
    'The nape looks uneven after a practice pass. What should the learner do?',
    [
      'Keep shortening both sides until the difference disappears',
      'Recheck position, tension and guide with the trainer before correcting',
      'Hide the area with styling product',
    ],
    1,
    'Inspect head position, tension and guide before making a conservative correction on a mannequin.',
    'Document the observed imbalance, likely causes and one conservative correction for trainer review.',
    [
      'Describes the visible result',
      'Checks position, tension and guide',
      'Requests review before further cutting',
    ],
  ),
  14: practice(
    'Prepare a blow-dry safely',
    'thermal',
    'Select the thermal tool.',
    'The client reports uncomfortable heat. Which action comes first?',
    [
      'Finish that section quickly',
      'Add more tension',
      'Stop the heat exposure and reassess settings and technique',
    ],
    2,
    'Client discomfort is a stop condition. Reassess heat, airflow, distance and hair condition with the qualified trainer.',
    'Write a blow-dry setup and comfort-check plan. Include the response to excess heat and the manufacturer information you need.',
    [
      'Checks tool instructions and hair condition',
      'Includes ongoing comfort checks',
      'Stops and reassesses excess heat',
    ],
  ),
  16: practice(
    'Check chemical-service readiness',
    'product',
    'Select the product bottle.',
    'A learner cannot verify the product instructions or prior chemical history. What is the appropriate decision?',
    [
      'Defer chemical application and obtain the missing information with the trainer',
      'Combine products to reduce processing time',
      'Use a remembered timing from another brand',
    ],
    0,
    'Chemical decisions depend on the specific product, history, condition and required tests. A virtual exercise does not authorize application.',
    'Create a chemical-readiness checklist covering history, label directions, required tests, incompatible services and stop conditions.',
    [
      'Uses product-specific directions',
      'Checks history and required tests',
      'Defers when essential information is missing',
    ],
  ),
  17: practice(
    'Choose thermal-tool controls',
    'thermal',
    'Select the thermal tool.',
    'A tool is set hotter than the hair can tolerate. What should happen before contact?',
    [
      'Apply it faster at the same heat',
      'Adjust the setting using the tool instructions, hair assessment and trainer plan',
      'Test on the client first',
    ],
    1,
    'Use manufacturer guidance and the assessed hair condition. Tool control includes a safe rest position and avoiding skin contact.',
    'Describe a trainer-approved thermal-tool setup, test method and stop condition for fragile hair.',
    [
      'Relates heat choice to hair assessment',
      'Checks manufacturer instructions',
      'Includes skin protection and a stop condition',
    ],
  ),
  20: practice(
    'Plan a single-process color service',
    'product',
    'Select the color product bottle.',
    'The desired color is known but the allergy-test requirement has not been checked. Which decision is sound?',
    [
      'Start because the client has used color before',
      'Substitute an unrelated product',
      'Check the product protocol and complete required readiness steps before service',
    ],
    2,
    'Prior use is not a substitute for current product instructions and required testing. The trainer approves the service plan.',
    'Prepare a color-service planning sheet with consultation, product protocol, required tests, monitoring and a stop response.',
    [
      'Verifies product-specific prerequisites',
      'Includes monitoring and stop response',
      'Obtains trainer review',
    ],
  ),
  25: practice(
    'Observe before a facial',
    'tzone',
    'Select the T-zone for observation.',
    'Unexpected irritation is visible before a cosmetic facial. What is the next step?',
    [
      'Pause and refer the observation to the qualified supervisor',
      'Diagnose the condition from appearance',
      'Cover the area and proceed',
    ],
    0,
    'Record observable facts, avoid diagnosis and obtain qualified direction before continuing a service.',
    'Write a factual observation and a proceed, modify or defer recommendation for trainer review.',
    ['Uses factual observations', 'Avoids diagnosis', 'Explains a safe referral or deferral'],
  ),
  32: practice(
    'Keep manicure tools separated',
    'clean',
    'Select the protected clean-tool tray.',
    'A used implement is placed in the clean tray. What should the learner do?',
    [
      'Assume the unused tools are still clean',
      'Separate affected items and follow the station contamination procedure',
      'Rinse only the used implement',
    ],
    1,
    'A contaminated clean area cannot be treated as ready for service. Follow the site procedure for affected items and surfaces.',
    'Draw or describe clean, used and waste zones for a manicure station and explain how you respond to cross-contamination.',
    [
      'Separates station zones',
      'Identifies affected tools and surfaces',
      'Checks the approved reprocessing procedure',
    ],
  ),
};

const esthetics: Record<number, AuthoredPractice> = {
  2: practice(
    'Choose the reusable-tool processing route',
    'clean',
    'Select the clean-tool tray that receives fully processed tools.',
    'A reusable implement has been cleaned, but the required compatible disinfection is incomplete. Where does it belong?',
    [
      'In the protected clean tray immediately',
      'Separated from ready-to-use items until its required processing is complete',
      'Mixed with single-use supplies',
    ],
    1,
    'Cleaning alone does not make a reusable implement ready when disinfection is required. Follow the compatible product instructions and site process before protected storage.',
    'Create a processing record for one reusable implement: suitability, cleaning, required disinfection, label checks and protected storage. Name the trainer verification point.',
    [
      'Checks implement and product compatibility',
      'Distinguishes cleaning from required disinfection',
      'Verifies processing before protected storage',
    ],
  ),
  1: practice(
    'Turn over a treatment room',
    'used',
    'Select the used-tool container.',
    'A reusable implement has residue and the next client is waiting. What is the correct sequence?',
    [
      'Disinfect over the residue to save time',
      'Clean first, then apply compatible disinfection for the labeled contact time',
      'Move it directly to the covered tray',
    ],
    1,
    'Visible residue must be removed before compatible disinfection. Keep the clean and used zones separated.',
    'Prepare a room-turnover sequence with product-label checks, contact-time control and a trainer inspection point.',
    [
      'Separates clean and used zones',
      'Cleans before disinfection',
      'Uses the correct product instructions',
    ],
  ),
  3: practice(
    'Protect the skin barrier',
    'tzone',
    'Select the T-zone for a comfort and skin observation.',
    'A client reports burning during cleansing. Which response comes first?',
    [
      'Increase massage pressure',
      'Continue until the planned time ends',
      'Stop application and follow the product and supervisor response protocol',
    ],
    2,
    'Unexpected burning is a stop condition. Communicate, follow the product protocol and seek qualified supervision without diagnosing.',
    'Write a gentle-cleansing plan with a comfort check, one observation and a clear stop response.',
    [
      'Chooses gentle technique within the lesson',
      'Includes comfort checks',
      'Stops and escalates unexpected irritation',
    ],
  ),
  4: practice(
    'Select a cosmetic product',
    'product',
    'Select the treatment products.',
    'The client history conflicts with a product precaution. What should the learner do?',
    [
      'Pause product use and review the precaution with the supervisor',
      'Use less product and ignore the precaution',
      'Mix it with another product',
    ],
    0,
    'Product selection must respect the label, history and scope. Uncertain suitability requires qualified review.',
    'Defend a product choice using the lesson, label directions and client information. Explain what would make you defer it.',
    [
      'Uses product instructions',
      'Links choice to client information',
      'Names a deferral condition',
    ],
  ),
  5: practice(
    'Make a conservative extraction decision',
    'tzone',
    'Select the observed skin area.',
    'An area is inflamed, painful or uncertain. Which decision is appropriate?',
    [
      'Increase pressure to clear the area',
      'Defer extraction and request qualified assessment',
      'Use a sharper implement',
    ],
    1,
    'Do not force an extraction or attempt to diagnose an uncertain lesion. Conservative deferral protects tissue.',
    'Use a diagram to distinguish an observation from a diagnosis. Explain your stop-and-refer decision and what the trainer must assess.',
    [
      'States observable features',
      'Avoids force and diagnosis',
      'Identifies a qualified review point',
    ],
  ),
  6: practice(
    'Sequence a cosmetic facial',
    'drape',
    'Select the client draping area.',
    'The learner is about to begin cleansing before securing the hair and confirming comfort. What is next?',
    [
      'Proceed and fix the drape later',
      'Apply the mask first',
      'Complete preparation, consent and comfort checks before the planned sequence',
    ],
    2,
    'Preparation and client agreement come before product application. The sequence follows the lesson, client needs and product directions.',
    'Build an ordered facial plan showing preparation, product steps, comfort checks and cleanup for trainer review.',
    [
      'Orders preparation before service',
      'Includes product and comfort checks',
      'Explains cleanup and supervision',
    ],
  ),
  7: practice(
    'Decide whether to defer waxing',
    'product',
    'Select the wax product area.',
    'The consultation identifies a relevant contraindication or uncertainty. What is the safe decision?',
    [
      'Defer waxing and obtain the required qualified guidance',
      'Perform a larger test area',
      'Increase the wax temperature',
    ],
    0,
    'A consultation can rule out a service. Do not use a virtual exercise as authorization to treat contraindicated skin.',
    'Write a wax consultation role-play with relevant questions, the reason for deferral and a respectful explanation to the client.',
    [
      'Asks relevant readiness questions',
      'Explains deferral without diagnosis',
      'Uses respectful communication',
    ],
  ),
  8: practice(
    'Check peel readiness',
    'product',
    'Select the peel product information.',
    'The learner has no verified product protocol or authorization for this peel. Which action is appropriate?',
    [
      'Apply it briefly to see the response',
      'Keep the activity at planning level and obtain protocol and qualified authorization',
      'Use a stronger product to reduce exposure time',
    ],
    1,
    'Peel work requires scope, authorization and a product-specific protocol. This rehearsal only plans the readiness decision.',
    'Prepare a peel-readiness checklist and list the information that must be verified before any practical application.',
    [
      'Checks scope and authorization',
      'Requires product-specific protocol',
      'Does not authorize client treatment',
    ],
  ),
  9: practice(
    'Record a skin observation',
    'tzone',
    'Select the T-zone for the observation.',
    'An unfamiliar skin change is present. How should it be documented?',
    [
      'Name a medical diagnosis',
      'Promise a cosmetic cure',
      'Record location and visible features, then follow the referral procedure',
    ],
    2,
    'A factual observation supports referral; a learner must not diagnose or promise treatment of a condition.',
    'Write a short confidential observation note and a referral explanation that stays within cosmetic scope.',
    [
      'Uses objective description',
      'Protects confidentiality',
      'Avoids diagnosis and treatment promises',
    ],
  ),
  13: practice(
    'Teach hygienic makeup application',
    'clean',
    'Select the clean-tool tray.',
    'A used applicator has contacted the client. What prevents contaminating shared product?',
    [
      'Use a new appropriate applicator or clean dispensing method for the next product portion',
      'Return the used applicator to the container',
      'Share it with the next client after a wipe',
    ],
    0,
    'Prevent double dipping and keep client-used tools away from shared clean products. Follow product and site hygiene procedures.',
    'Create a makeup demonstration plan showing clean dispensing, single-use disposal and client-used tool separation.',
    ['Prevents double dipping', 'Separates used tools', 'Includes disposal and cleanup'],
  ),
  17: practice(
    'Respond to discomfort during massage',
    'drape',
    'Select the draped client area.',
    'The client reports pain during a cosmetic massage. What is the next action?',
    [
      'Increase pressure to work through it',
      'Stop the movement, check comfort and seek qualified direction',
      'Diagnose the cause of pain',
    ],
    1,
    'Pain is a stop condition. Cosmetic massage remains within scope and must respect consent and comfort.',
    'Write a comfort-check script, a stop response and the factual note you would record after this event.',
    ['Checks consent and comfort', 'Stops painful movement', 'Records facts without diagnosis'],
  ),
  20: practice(
    'Verify lash and brow tint readiness',
    'product',
    'Select the tint product area.',
    'Eye-area product suitability and required prerequisites are unverified. What is the proper response?',
    [
      'Use ordinary hair color instead',
      'Rely on a remembered timing',
      'Defer application until suitability, authorization and product protocol are verified',
    ],
    2,
    'Eye-area services need specific product suitability and prerequisites. An unrelated color product is not a substitute.',
    'List the product, scope, client and supervision checks needed before a tint service. Explain a respectful deferral.',
    [
      'Verifies eye-area suitability',
      'Checks prerequisites and scope',
      'Defers missing authorization',
    ],
  ),
};

const nail: Record<number, AuthoredPractice> = {
  1: practice(
    'Build clean and used zones',
    'used',
    'Select the used-tool container.',
    'A reusable tool may have touched a contaminated surface. What is first?',
    [
      'Put it back in the clean tray',
      'Wipe it on a towel',
      'Separate it and follow approved cleaning and disinfection',
    ],
    2,
    'A potentially contaminated tool stays out of clean service until the required processing is complete.',
    'Describe a nail-station layout that separates clean tools, used tools and waste, with product-label checks.',
    [
      'Separates the three zones',
      'Distinguishes reusable from single-use items',
      'Checks product directions',
    ],
  ),
  2: practice(
    'Protect living tissue',
    'cuticle',
    'Select the cuticle area on the training hand.',
    'The learner sees attached living tissue at the nail fold. What should happen?',
    [
      'Protect living tissue and follow the conservative trainer-approved method',
      'Cut all visible tissue',
      'Use force to push it away',
    ],
    0,
    'Living tissue protects the nail unit. Do not cut or force it; stop for qualified guidance when uncertain.',
    'Label nail plate and surrounding living tissue on a diagram and describe a conservative preparation plan.',
    [
      'Distinguishes plate from living tissue',
      'Avoids cutting or force',
      'Names the trainer checkpoint',
    ],
  ),
  3: practice(
    'Choose preparation before soaking',
    'plate',
    'Select the nail plate for observation.',
    'A nail is damaged or unsuitable for the planned service. Which decision is appropriate?',
    [
      'Soak longer to hide the problem',
      'Defer or modify only with qualified guidance after observation',
      'Cover it immediately',
    ],
    1,
    'Observation comes before soaking or product. Preparation depends on the nail condition and the planned service.',
    'Compare two preparation plans and explain when you would proceed, modify or defer. Include a trainer review point.',
    [
      'Observes before preparation',
      'Connects plan to condition',
      'Includes a deferral and supervision',
    ],
  ),
  4: practice(
    'Stop rotary-tool heat',
    'plate',
    'Select the artificial nail practice area.',
    'Heat or discomfort develops while practicing a rotary technique. What is first?',
    [
      'Increase speed',
      'Stay on the same spot',
      'Stop, then reassess tool selection, pressure and motion with the trainer',
    ],
    2,
    'Heat is a stop signal. Rotary practice requires suitable equipment, controlled motion and qualified observation.',
    'Plan artificial-tip practice showing tool instructions, controlled movement, heat checks and an immediate stop response.',
    ['Checks tool instructions', 'Controls pressure and movement', 'Stops and reassesses heat'],
  ),
  6: practice(
    'Check form fit before enhancement',
    'plate',
    'Select the nail plate and extension area.',
    'A training form has a gap at the intended support point. What is the next action?',
    [
      'Correct the fit and seek trainer review before product placement',
      'Fill the unsupported gap with extra product',
      'Choose more length to hide the gap',
    ],
    0,
    'A stable, suitable form fit and balanced plan come before application. Extra product does not replace a correctly fitted support.',
    'Sketch a short balanced extension on a training tip and identify the form-fit and structural checks for your trainer.',
    [
      'Checks form fit before application',
      'Plans conservative balanced length',
      'Names structural review points',
    ],
  ),
  7: practice(
    'Match removal to the coating',
    'product',
    'Select the product information area.',
    'The coating type is unknown. What should the learner do before removal?',
    [
      'Pry it off',
      'Identify the coating and follow its compatible removal instructions with the trainer',
      'File until the natural plate becomes thin',
    ],
    1,
    'Removal follows the known product system. Never force a coating away from the natural plate.',
    'Write a removal plan for a known training coating and explain your response when product identity is missing.',
    [
      'Identifies the coating',
      'Uses compatible product instructions',
      'Protects the plate and defers uncertainty',
    ],
  ),
  8: practice(
    'Choose a conservative natural-nail shape',
    'plate',
    'Select the nail plate.',
    'The desired shape would remove supporting sidewall structure. Which response protects the nail?',
    [
      'File through the support anyway',
      'Use a harsher file',
      'Discuss a suitable conservative shape within the nail structure',
    ],
    2,
    'The natural structure sets the safe limits. Consult and adjust the shape rather than removing necessary support.',
    'Draw a suitable shape for a training nail and identify the sidewall support and filing stop points.',
    ['Identifies structural limits', 'Uses conservative shaping', 'Explains stop points'],
  ),
  9: practice(
    'Plan coating timing honestly',
    'product',
    'Select the coating product information.',
    'A product requires specific application and curing instructions. What determines the plan?',
    [
      'The compatible product system and manufacturer instructions',
      'The same timing for every brand',
      'A thicker coat to reduce the number of steps',
    ],
    0,
    'Use compatible materials and the specified thin-coat and timing protocol. Do not invent one curing time for every system.',
    'Prepare a base, color and top-coat checklist with the exact product instructions to verify before training.',
    [
      'Checks compatible product system',
      'Uses specified application steps',
      'Does not invent curing requirements',
    ],
  ),
  10: practice(
    'Recognize enough surface preparation',
    'plate',
    'Select the natural nail plate.',
    'The required preparation endpoint has been reached. What should the learner do?',
    [
      'Continue abrading to be safe',
      'Stop at the product-specific endpoint and request review if uncertain',
      'Remove more plate to improve adhesion',
    ],
    1,
    'Over-preparation removes natural plate unnecessarily. Follow the product endpoint and use conservative technique.',
    'Describe the product-specific preparation endpoint, how you would check it and when you would stop for trainer review.',
    [
      'Uses a product-specific endpoint',
      'Avoids unnecessary plate removal',
      'Names a stop and review point',
    ],
  ),
  16: practice(
    'Observe before covering a nail',
    'plate',
    'Select the nail plate for observation.',
    'A painful or unexplained nail change is visible before product application. What is next?',
    [
      'Cover it with opaque color',
      'Diagnose it and promise treatment',
      'Defer the affected service and follow the qualified referral procedure',
    ],
    2,
    'Do not conceal an unexplained change or diagnose a condition. Document facts and obtain appropriate qualified guidance.',
    'Write a factual observation, a respectful deferral statement and a confidential record entry.',
    [
      'Records factual observations',
      'Avoids concealment and diagnosis',
      'Explains referral and confidentiality',
    ],
  ),
};

const barber: Record<number, AuthoredPractice> = {
  3: practice(
    'Inspect the clipper before use',
    'clipper',
    'Select the clipper and guard.',
    'An attachment is loose or damaged. What is the correct next step?',
    [
      'Use it with lighter pressure',
      'Remove it from service and ask the trainer for a safe replacement',
      'Hold it in place while cutting',
    ],
    1,
    'A damaged or unsecured attachment is not ready for service. Follow equipment instructions and the trainer-approved replacement procedure.',
    'Create a clipper inspection checklist covering attachment fit, condition, electrical safety and cleaning status.',
    [
      'Checks attachment and tool condition',
      'Removes unsafe equipment from service',
      'Includes trainer review',
    ],
  ),
  4: practice(
    'Separate a used implement',
    'used',
    'Select the used-tool container.',
    'A reusable comb touches a contaminated surface. What should happen before reuse?',
    [
      'Return it to the clean tray',
      'Wipe it on the cape',
      'Separate it and follow cleaning and compatible disinfection',
    ],
    2,
    'Used and contaminated implements stay separate until the required processing is complete. A quick wipe is not a replacement.',
    'Describe the contamination response, cleaning sequence, label checks and protected storage for the comb.',
    [
      'Separates affected tools',
      'Cleans before disinfection',
      'Checks label directions and storage',
    ],
  ),
  15: practice(
    'Choose the clipper guard',
    'clipper',
    'Select the clipper and guard.',
    'For the same standard guard system, which option preserves more length for the first conservative pass?',
    ['#1 guard', '#4 guard', 'Bare blade'],
    1,
    'The higher numbered standard guard leaves more length. Confirm actual dimensions and attachment fit with the manufacturer and trainer.',
    'Plan a conservative mannequin pass: chosen guard, verified length, direction, and trainer checkpoint before reducing more length.',
    [
      'Checks actual guard dimensions',
      'Plans a conservative first pass',
      'Includes a review before shortening',
    ],
  ),
  16: practice(
    'Control a shear cutting section',
    'crown',
    'Select the crown section.',
    'The cutting guide is no longer visible. What is the next action?',
    [
      'Pause, reset the section and re-establish the guide',
      'Take a larger section',
      'Cut extra length until the guide returns',
    ],
    0,
    'A controlled section and visible guide precede a cut. Re-establish the plan rather than guessing length.',
    'Describe a mannequin shear-cutting setup with section control, guide verification and safe tool handling for trainer review.',
    ['Controls section size', 'Checks the guide', 'Includes supervised tool handling'],
  ),
  18: practice(
    'Inspect a warm or noisy clipper',
    'clipper',
    'Select the clipper body.',
    'The clipper becomes unusually hot or noisy. What should the learner do?',
    [
      'Continue until the service is finished',
      'Add any household oil while it runs',
      'Stop use and follow safe inspection and manufacturer maintenance instructions',
    ],
    2,
    'Unexpected heat or noise requires a stop. Follow isolation, cleaning and maintenance instructions rather than improvising with a running tool.',
    'Write a stop-and-inspect maintenance plan identifying the manufacturer information and trainer authorization you need.',
    [
      'Stops unsafe operation',
      'Uses manufacturer-specific maintenance',
      'Does not improvise on running equipment',
    ],
  ),
  20: practice(
    'Prepare the drape and neckline',
    'nape',
    'Select the nape and neckline area.',
    'A cape may touch the neck without the required clean barrier. What should happen before cutting?',
    [
      'Complete the clean draping setup and check comfort',
      'Proceed because no hair has been cut yet',
      'Use a previously used neck strip',
    ],
    0,
    'Client preparation includes a clean barrier, suitable drape and comfort check under the site procedure.',
    'Write a draping and client-comfort checklist, including how you prevent reuse of a single-use item.',
    [
      'Prepares clean draping and barrier',
      'Checks comfort and consent',
      'Prevents inappropriate reuse',
    ],
  ),
  22: practice(
    'Map the head before sectioning',
    'parietal',
    'Select the parietal ridge.',
    'Why should the learner identify this ridge before planning a transition?',
    [
      'It replaces the client consultation',
      'It helps relate the planned shape and transition to the head structure',
      'It marks the same guideline for every haircut',
    ],
    1,
    'Head structure informs the plan. It does not replace consultation or require the same transition on every head.',
    'Mark crown, parietal ridge and nape on a head diagram, then explain your proposed sectioning plan.',
    [
      'Locates the landmarks',
      'Relates structure to the plan',
      'Includes consultation and trainer review',
    ],
  ),
  23: practice(
    'Place a low-fade transition',
    'nape',
    'Select the nape and lower transition area.',
    'For an agreed low fade on a mannequin, where should the shortest transition remain?',
    ['High at the crown', 'Across the top', 'Low around the lower sides and nape'],
    2,
    'A low fade keeps the main transition low. Agree on the design and inspect conservatively before removing additional length.',
    'Draw a low-fade plan with initial guideline, guard checks, blending checkpoints and a stop for trainer feedback.',
    [
      'Keeps the agreed transition low',
      'Checks guard dimensions and guide',
      'Includes conservative blending review',
    ],
  ),
  24: practice(
    'Use clipper-over-comb control',
    'parietal',
    'Select the side transition near the parietal ridge.',
    'A visible weight line remains. What is the next controlled decision?',
    [
      'Inspect angle and comb control, then make a small trainer-approved correction',
      'Take the bare blade over the whole side',
      'Ignore the line and begin edging',
    ],
    0,
    'Inspect the transition and control the comb before a conservative correction. Do not remove unrelated length.',
    'Describe the visible weight line, comb position, controlled correction and trainer observation needed.',
    [
      'Identifies the weight line',
      'Explains comb and tool control',
      'Limits correction and requests review',
    ],
  ),
  25: practice(
    'Choose a scissor-over-comb correction',
    'parietal',
    'Select the side transition.',
    'The comb angle is inconsistent between passes. What should happen first?',
    [
      'Cut more quickly',
      'Stop, reset position and agree on the guide and comb angle',
      'Shorten the whole top',
    ],
    1,
    'Consistent comb angle and body position support an even result. Re-establish control before another cutting pass.',
    'Write a mannequin practice plan with stance, comb angle, guide checks and a trainer feedback point.',
    [
      'Checks body position',
      'Uses a consistent guide and comb angle',
      'Includes observed feedback',
    ],
  ),
  26: practice(
    'Plan a conservative outline',
    'sideburn',
    'Select the sideburn and ear outline.',
    'The natural hairline is irregular. What protects the client from an overly aggressive outline?',
    [
      'Push the line back to make it perfectly straight',
      'Use heavy pressure around the ear',
      'Consult on the desired shape and make light, conservative trainer-guided passes',
    ],
    2,
    'Respect the natural line, protect the ear and use conservative control. Consultation and observation come before correction.',
    'Sketch an outline plan showing the natural hairline, ear-protection step, light tool control and review point.',
    [
      'Respects the natural line',
      'Includes ear protection and light control',
      'Confirms design before correction',
    ],
  ),
  27: practice(
    'Check classic-cut balance',
    'crown',
    'Select the crown for the balance check.',
    'The head position changes during a shape check. Which action is sound?',
    [
      'Re-establish the correct head position and inspect the guide before correcting',
      'Cut extra length from the lower side',
      'Ignore the change because the top is already cut',
    ],
    0,
    'Head position can change the apparent balance. Inspect position and guide before removing additional length.',
    'Document a classic-cut balance check with head position, viewing angles and a conservative trainer-reviewed correction.',
    [
      'Checks head position',
      'Uses multiple inspection views',
      'Reviews before removing more length',
    ],
  ),
  36: practice(
    'Check chemical-service prerequisites',
    'product',
    'Select the product bottle.',
    'The product instructions and required test status are unknown. What should the learner do?',
    [
      'Use a remembered protocol',
      'Defer application and verify product-specific prerequisites with the trainer',
      'Mix products for a milder result',
    ],
    1,
    'Product-specific directions and required tests must be verified before service. A virtual activity does not authorize chemical application.',
    'Prepare a chemical-service readiness sheet: history, label directions, required tests, supervision and stop conditions.',
    [
      'Uses product-specific prerequisites',
      'Checks history and tests',
      'Defers missing information',
    ],
  ),
};

// Applied sections are explicitly mapped to the corresponding authored competency,
// not chosen by modulo or by rendering the same practice in every chapter.
const estheticsApplied: Record<number, number> = {
  21: 1,
  22: 2,
  23: 3,
  24: 4,
  25: 5,
  26: 6,
  27: 7,
  28: 8,
};
const nailApplied: Record<number, number> = { 20: 1, 21: 2, 22: 3, 23: 4, 25: 6, 26: 7 };

function identify(
  variant: BeautyStationVariant,
  sectionNumber: number,
  value?: AuthoredPractice,
): BeautyPractice | null {
  return value
    ? { ...value, variant, sectionNumber, id: `${variant}-workbook-${sectionNumber}-v1` }
    : null;
}
export function getBeautyPractice(slug: string, sectionNumber: number): BeautyPractice | null {
  if (!Number.isInteger(sectionNumber)) return null;
  if (slug === 'prestige-elevation-cosmetology')
    return identify('cosmetology', sectionNumber, cosmetology[sectionNumber]);
  if (slug === 'prestige-elevation-esthetics')
    return identify(
      'esthetics',
      sectionNumber,
      esthetics[estheticsApplied[sectionNumber] ?? sectionNumber],
    );
  if (slug === 'prestige-elevation-nail-technology')
    return identify('nail', sectionNumber, nail[nailApplied[sectionNumber] ?? sectionNumber]);
  return null;
}
export function getBarberPractice(sectionNumber: number): BeautyPractice | null {
  return Number.isInteger(sectionNumber)
    ? identify('barber', sectionNumber, barber[sectionNumber])
    : null;
}

export function beautyWorkbookPractice(slug: string, sectionNumber: number): BeautyPractice | null {
  return slug === 'prestige-elevation-barbering'
    ? getBarberPractice(sectionNumber)
    : getBeautyPractice(slug, sectionNumber);
}

/** Equivalent keyboard controls remain available even if WebGL or the model fails. */
export const BEAUTY_PRACTICE_TARGETS: Record<
  BeautyStationVariant,
  ReadonlyArray<{ id: string; label: string }>
> = {
  barber: [
    { id: 'crown', label: 'Crown' },
    { id: 'parietal', label: 'Parietal ridge' },
    { id: 'nape', label: 'Nape' },
    { id: 'sideburn', label: 'Sideburn and ear outline' },
    { id: 'clipper', label: 'Clipper and guard' },
    { id: 'clean', label: 'Clean tool tray' },
    { id: 'used', label: 'Used tool container' },
    { id: 'product', label: 'Product bottle' },
  ],
  cosmetology: [
    { id: 'sections', label: 'Top sections' },
    { id: 'nape', label: 'Nape section' },
    { id: 'product', label: 'Product bottle' },
    { id: 'thermal', label: 'Thermal tool' },
    { id: 'crown', label: 'Crown' },
    { id: 'tzone', label: 'T-zone' },
    { id: 'clean', label: 'Clean tool tray' },
    { id: 'used', label: 'Used tool container' },
  ],
  esthetics: [
    { id: 'tzone', label: 'T-zone' },
    { id: 'drape', label: 'Client draping' },
    { id: 'lamp', label: 'Magnifying lamp' },
    { id: 'product', label: 'Treatment products' },
    { id: 'clean', label: 'Clean tool tray' },
    { id: 'used', label: 'Used tool container' },
  ],
  nail: [
    { id: 'plate', label: 'Nail plate' },
    { id: 'cuticle', label: 'Cuticle area' },
    { id: 'clean', label: 'Clean tool tray' },
    { id: 'used', label: 'Used tool container' },
    { id: 'product', label: 'Product information' },
  ],
};
