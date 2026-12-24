/**
 * lib/lms/simulations/beauty-station-configs.ts
 *
 * Authored 3D station labs for the four beauty programs, built on
 * lib/lms/beauty-station-simulation.ts. Each lab walks one real service
 * sequence at the program's 3D workstation (WorkbookStation3D): the learner
 * selects the correct area of the station for each stage of the service and
 * makes the judgment call that belongs there. Safety and scope violations
 * are hard fails, exactly as they are at a real station.
 *
 * The apply scripts resolve configs from BEAUTY_STATION_SIMULATIONS by
 * simId; each config also registers in lib/simulations/registry.ts.
 */

import {
  BEAUTY_STATION_SIMULATOR_KEY,
  type BeautyStationSimulationConfig,
} from '../beauty-station-simulation';

export const BARBER_STATION_SIM_ID = 'barber-station-3d';
export const COSMETOLOGY_STATION_SIM_ID = 'cosmetology-station-3d';
export const ESTHETICIAN_STATION_SIM_ID = 'esthetician-station-3d';
export const NAIL_STATION_SIM_ID = 'nail-station-3d';

export const BARBER_STATION_SIMULATION: BeautyStationSimulationConfig = {
  simulator: BEAUTY_STATION_SIMULATOR_KEY,
  simId: BARBER_STATION_SIM_ID,
  variant: 'barber',
  title: '3D Barber Station — The Fade, Start to Finish',
  description:
    'Work a complete clipper fade at the 3D barber station: read the head, set up clean tools, blend from the nape to the crown, finish the outline, and close the station to standard.',
  setting:
    'Your client is seated for a mid fade. The trainer has approved the plan. Every stage happens at this station, in service order.',
  objectives: [
    'Read growth direction at the crown before choosing lengths',
    'Blend a fade from the nape through the parietal ridge without a visible line',
    'Keep clean and used tools separated through the whole service',
    'Stop and refer out when the scalp shows a condition outside barber scope',
  ],
  steps: [
    {
      kind: 'target',
      id: 'read-crown',
      title: 'Read the growth pattern first',
      prompt:
        'Before any clipper work, check where the hair whorl will fight the fade. Select the area you inspect first.',
      objective: 'Read growth direction at the crown before choosing lengths',
      targetId: 'crown',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'scalp-finding',
      title: 'The scalp finding',
      prompt:
        'At the crown you find raised, silvery-scaled plaques with pinpoint bleeding where scale lifted. What do you do?',
      objective: 'Stop and refer out when the scalp shows a condition outside barber scope',
      options: [
        'Continue the fade — it is only dandruff',
        'Stop the chemical-free service plan, explain privately, and refer the client to a dermatologist before rescheduling',
        'Scrub the plaques off with a stiff brush so the fade sits evenly',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'Never remove scale or work over broken skin. Barbering stops at the skin surface: a suspected disorder with broken skin is referred to a physician, not serviced.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'set-guard',
      title: 'Set up the first pass',
      prompt:
        'The plan is approved and the scalp is clear on a second client. Select the tool you verify — guard seated, blade disinfected — before the first pass.',
      objective: 'Keep clean and used tools separated through the whole service',
      targetId: 'clipper',
      points: 10,
    },
    {
      kind: 'target',
      id: 'start-nape',
      title: 'Open the fade at the base',
      prompt: 'A low-to-mid fade starts with its shortest length at the base of the head. Select where the first guideline is opened.',
      objective: 'Blend a fade from the nape through the parietal ridge without a visible line',
      targetId: 'nape',
      points: 10,
    },
    {
      kind: 'target',
      id: 'blend-parietal',
      title: 'Blend through the transition',
      prompt: 'The fade line must disappear where the head is widest, or the silhouette breaks. Select the ridge the blend is worked through.',
      objective: 'Blend a fade from the nape through the parietal ridge without a visible line',
      targetId: 'parietal',
      points: 10,
    },
    {
      kind: 'target',
      id: 'outline-sideburn',
      title: 'Finish the outline',
      prompt: 'The client confirms sideburn length first. Select the area you outline with light, controlled strokes, ear folded forward.',
      objective: 'Blend a fade from the nape through the parietal ridge without a visible line',
      targetId: 'sideburn',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'product-choice',
      title: 'Finish product',
      prompt: 'The client wants a matte, natural finish and has fine hair. At the product bottle, which choice fits?',
      objective: 'Read growth direction at the crown before choosing lengths',
      options: [
        'A heavy wet-look gel, applied generously',
        'A pea-sized amount of matte paste, emulsified and worked from back to front',
        'No product — fine hair never takes product',
      ],
      correct: 1,
      points: 10,
    },
    {
      kind: 'target',
      id: 'used-tools',
      title: 'Close the station',
      prompt: 'The service ends. Select where the used combs and the guard set go before any disinfection step begins.',
      objective: 'Keep clean and used tools separated through the whole service',
      targetId: 'used',
      points: 10,
    },
    {
      kind: 'target',
      id: 'clean-tray',
      title: 'Reset for the next client',
      prompt: 'Disinfected tools, dried and stored, belong on one side of the station only. Select it.',
      objective: 'Keep clean and used tools separated through the whole service',
      targetId: 'clean',
      points: 15,
    },
  ],
  syllabusTopics: [
    { topic: 'Hair Cutting Theory, Tool Safety, and Techniques', coverage: 'full', note: 'The fade sequence is the exercise: crown read, guideline, blend, outline.' },
    { topic: 'Infection Control & Bloodborne Pathogens (OSHA)', coverage: 'embedded', note: 'Tool separation and station reset are scored steps, not reminders.' },
    { topic: 'Hair & Scalp Theory, Disorders, and Treatments', coverage: 'applied', note: 'The scalp-finding step rehearses the recognize-and-refer decision.' },
  ],
  instructions: [
    'Work the steps in service order. Select an area on the 3D station or use the labeled area buttons — both set the same answer.',
    'A choice that breaks a safety or scope rule ends the attempt at zero, the same as it ends a real service.',
    'This lab rehearses judgment and sequence. It does not certify hands-on skill; your trainer verifies that in person.',
  ],
};

export const COSMETOLOGY_STATION_SIMULATION: BeautyStationSimulationConfig = {
  simulator: BEAUTY_STATION_SIMULATOR_KEY,
  simId: COSMETOLOGY_STATION_SIM_ID,
  variant: 'cosmetology',
  title: '3D Styling Station — Color Service Setup and Thermal Finish',
  description:
    'Set up a color service at the 3D styling station: section the hair, work the nape first, choose and check product, and finish with thermal tools at safe temperatures.',
  setting:
    'A returning client is booked for a root retouch and thermal finish. The formula is recorded and the strand test is done. You are setting up and working the service in order.',
  objectives: [
    'Section hair into controlled working sections before product is mixed',
    'Apply color to the nape section first so processing stays even',
    'Verify product identity and developer before mixing',
    'Use thermal tools at temperatures matched to hair condition',
  ],
  steps: [
    {
      kind: 'target',
      id: 'section-top',
      title: 'Section before you mix',
      prompt: 'Color is never mixed before the hair is controlled. Select the area where the standard four-section parting begins.',
      objective: 'Section hair into controlled working sections before product is mixed',
      targetId: 'sections',
      points: 10,
    },
    {
      kind: 'target',
      id: 'apply-nape',
      title: 'First application zone',
      prompt: 'Application starts where hair is most resistant and processing is slowest to show. Select the first zone worked.',
      objective: 'Apply color to the nape section first so processing stays even',
      targetId: 'nape',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'developer-check',
      title: 'The developer check',
      prompt: 'The formula calls for 20-volume developer. The bottle in hand reads 40-volume. What do you do?',
      objective: 'Verify product identity and developer before mixing',
      options: [
        'Use it — stronger developer just processes faster',
        'Stop, return it, and mix with the 20-volume the formula specifies',
        'Dilute the 40-volume with water to make it 20-volume',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'Developer is never diluted or substituted at the station. Volume changes lifting power and processing; the recorded formula governs, and water changes the chemistry unpredictably.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'product-verify',
      title: 'Verify before mixing',
      prompt: 'Before anything is measured, the product itself is read — name, shade, and expiry. Select what you check.',
      objective: 'Verify product identity and developer before mixing',
      targetId: 'product',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'crown-growth',
      title: 'The crown whorl',
      prompt: 'At the crown, a strong whorl will push the finished style apart. What does the plan do?',
      objective: 'Section hair into controlled working sections before product is mixed',
      options: [
        'Cut the whorl area extra short so it cannot stick up',
        'Keep length at the whorl and direct the finish with the growth pattern, telling the client why',
        'Ignore it — wet hair hides whorls',
      ],
      correct: 1,
      points: 10,
    },
    {
      kind: 'target',
      id: 'thermal-finish',
      title: 'Thermal finish',
      prompt: 'The finish is a flat-iron pass on fine, previously lightened hair. Select the tool whose temperature you set before it touches hair.',
      objective: 'Use thermal tools at temperatures matched to hair condition',
      targetId: 'thermal',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'iron-temperature',
      title: 'Set the iron',
      prompt: 'Fine, lightened hair, one slow pass planned. Which setting discipline is correct?',
      objective: 'Use thermal tools at temperatures matched to hair condition',
      options: [
        'Maximum heat (450°F) so one pass is enough',
        'A low-to-moderate setting (about 300–340°F) with heat protectant, testing on a small section first',
        'No protectant needed if the hair is dry',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Maximum heat on fine, chemically lightened hair causes immediate, irreversible breakage. Temperature is matched to hair condition, and protectant is part of the service, not an option.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'tzone-check',
      title: 'Final look at the face frame',
      prompt: 'Before the client leaves, check the face-framing zone for evenness of color and finish. Select it.',
      objective: 'Apply color to the nape section first so processing stays even',
      targetId: 'tzone',
      points: 10,
    },
    {
      kind: 'target',
      id: 'station-close',
      title: 'Close the station',
      prompt: 'Used tint brushes and bowls leave the clean side immediately. Select where they go.',
      objective: 'Verify product identity and developer before mixing',
      targetId: 'used',
      points: 10,
    },
  ],
  syllabusTopics: [
    { topic: 'Chemical Services — Color, Perm, Relaxer', coverage: 'full', note: 'Sectioning, application order, and developer verification are the exercise.' },
    { topic: 'Haircutting & Hair Styling', coverage: 'applied', note: 'Thermal finish temperature discipline is scored with a hard fail.' },
    { topic: 'Infection Control & Safety', coverage: 'embedded', note: 'Station close-out separates used chemical tools from the clean tray.' },
  ],
  instructions: [
    'Work the steps in service order. Select an area on the 3D station or use the labeled area buttons — both set the same answer.',
    'A choice that breaks a safety or chemistry rule ends the attempt at zero, the same as it ends a real service.',
    'This lab rehearses judgment and sequence. It does not certify hands-on skill; your trainer verifies that in person.',
  ],
};

export const ESTHETICIAN_STATION_SIMULATION: BeautyStationSimulationConfig = {
  simulator: BEAUTY_STATION_SIMULATOR_KEY,
  simId: ESTHETICIAN_STATION_SIM_ID,
  variant: 'esthetics',
  title: '3D Treatment Room — The Facial, Room to Close-Out',
  description:
    'Run a full facial service in the 3D treatment room: drape and position the client, analyze under the lamp, select product, work the T-zone, and turn the room over to standard.',
  setting:
    'A first-time client is booked for a 60-minute facial. Intake shows no contraindications on paper. The room, the lamp, and your hands confirm it in person.',
  objectives: [
    'Drape and position the client before any product is opened',
    'Analyze the skin under magnification before selecting treatment',
    'Match product and technique to the analyzed skin, not the booking label',
    'Refer out findings that belong to medical care, not esthetics',
  ],
  steps: [
    {
      kind: 'target',
      id: 'drape-client',
      title: 'Prepare the client',
      prompt: 'Nothing is opened until the client is positioned and covered correctly. Select what you set first.',
      objective: 'Drape and position the client before any product is opened',
      targetId: 'drape',
      points: 10,
    },
    {
      kind: 'target',
      id: 'lamp-analysis',
      title: 'Analyze before treating',
      prompt: 'Skin analysis happens under magnification, on cleansed skin, before product selection. Select the tool.',
      objective: 'Analyze the skin under magnification before selecting treatment',
      targetId: 'lamp',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'lesion-finding',
      title: 'The lamp finding',
      prompt: 'Under the lamp you find an irregular, multi-colored mole with uneven borders on the cheek that the client says has changed. What do you do?',
      objective: 'Refer out findings that belong to medical care, not esthetics',
      options: [
        'Avoid the spot and complete the facial as booked',
        'Note it, avoid treating the area, complete only safe parts of the service, and refer the client to a dermatologist promptly',
        'Extract it gently since it is raised',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'Estheticians never treat, remove, or diagnose lesions. A changing, irregular pigmented lesion is a dermatology referral — touching it is outside scope and can delay cancer care.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'tzone-work',
      title: 'Work the congestion zone',
      prompt: 'Analysis shows an oily, congested central panel with dry cheeks. Select the zone where extraction and balancing work concentrates.',
      objective: 'Match product and technique to the analyzed skin, not the booking label',
      targetId: 'tzone',
      points: 10,
    },
    {
      kind: 'target',
      id: 'product-select',
      title: 'Select from analysis',
      prompt: 'The mask and finishing products are chosen from what the lamp showed, not from the booking label. Select where that choice is made.',
      objective: 'Match product and technique to the analyzed skin, not the booking label',
      targetId: 'product',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'peel-decision',
      title: 'The peel request',
      prompt: 'The client asks to "add a strong peel" today. She started a prescription retinoid last week, which the intake missed. What happens?',
      objective: 'Refer out findings that belong to medical care, not esthetics',
      options: [
        'Add the peel — she signed the intake',
        'No peel today: recent retinoid use is a contraindication. Offer the gentle facial as analyzed, document the finding, and update the intake',
        'Do a patch area and proceed if it does not sting',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Chemical exfoliation over recent retinoid use risks burns and scarring. A contraindication stops the service element — a patch test never overrides it.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'used-items',
      title: 'Single-use items out',
      prompt: 'Extractors wraps, sponges, and applicators from this service are single-use. Select where they go the moment the service ends.',
      objective: 'Drape and position the client before any product is opened',
      targetId: 'used',
      points: 10,
    },
    {
      kind: 'target',
      id: 'room-reset',
      title: 'Turn the room over',
      prompt: 'Disinfected implements and fresh linens are staged on one side only for the next client. Select it.',
      objective: 'Drape and position the client before any product is opened',
      targetId: 'clean',
      points: 15,
    },
  ],
  syllabusTopics: [
    { topic: 'Facial Techniques & Equipment Usage', coverage: 'full', note: 'Draping, lamp analysis, T-zone work, and room turnover are the exercise.' },
    { topic: 'Anatomy, Physiology & Skin Disorders', coverage: 'applied', note: 'The lesion finding rehearses the recognize-and-refer boundary of scope.' },
    { topic: 'Methods & Safety', coverage: 'applied', note: 'The retinoid contraindication step hard-fails any peel decision.' },
  ],
  instructions: [
    'Work the steps in service order. Select an area on the 3D station or use the labeled area buttons — both set the same answer.',
    'A choice outside esthetics scope ends the attempt at zero, the same as it ends a real service.',
    'This lab rehearses judgment and sequence. It does not certify hands-on skill; your trainer verifies that in person.',
  ],
};

export const NAIL_STATION_SIMULATION: BeautyStationSimulationConfig = {
  simulator: BEAUTY_STATION_SIMULATOR_KEY,
  simId: NAIL_STATION_SIM_ID,
  variant: 'nail',
  title: '3D Nail Station — Enhancement Service, Plate to Close-Out',
  description:
    'Work an enhancement service at the 3D nail station: read the plate, care for the cuticle without cutting living tissue, check product before it is opened, and close the station to standard.',
  setting:
    'A client is booked for a gel enhancement set. Her natural nails are thin from a previous salon\'s over-filing. Your station, your sequence, your calls.',
  objectives: [
    'Assess the nail plate before any product or file touches it',
    'Keep cuticle work on dead tissue only — never cut living skin',
    'Verify product identity, cure requirements, and expiry before opening',
    'Stop and refer when the nail shows signs of infection',
  ],
  steps: [
    {
      kind: 'target',
      id: 'read-plate',
      title: 'Read the plate first',
      prompt: 'Thin, over-filed nails change every later choice. Select what you assess before anything else happens.',
      objective: 'Assess the nail plate before any product or file touches it',
      targetId: 'plate',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'greenie-finding',
      title: 'The discoloration',
      prompt: 'Under an old enhancement edge you find a green-black discoloration with a sour smell and lifting. What do you do?',
      objective: 'Stop and refer when the nail shows signs of infection',
      options: [
        'File it down and cover it with the new set — the client asked for enhancements',
        'Remove the enhancement gently, do not apply a new set, and refer the client to a physician — this reads as a bacterial (Pseudomonas) infection',
        'Soak it in disinfectant and proceed once it looks cleaner',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Never seal an infected nail under an enhancement. A green-black, lifting, odorous nail is referred to a physician; covering it traps the infection and worsens it.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'cuticle-zone',
      title: 'Cuticle work',
      prompt: 'Cuticle preparation happens in one zone, gently, after softening. Select it.',
      objective: 'Keep cuticle work on dead tissue only — never cut living skin',
      targetId: 'cuticle',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'cuticle-call',
      title: 'The cuticle call',
      prompt: 'The client asks you to "cut the cuticle right back" for a cleaner look. What is the correct service?',
      objective: 'Keep cuticle work on dead tissue only — never cut living skin',
      options: [
        'Trim the eponychium back as requested — the client is paying',
        'Soften and gently push back, removing only loose, dead tissue; explain that the living seal protects the matrix and is never cut',
        'Skip cuticle work entirely to be safe',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'The eponychium is living tissue that seals the matrix. Cutting it opens the door to infection and is outside a nail technician\'s scope, whoever asks for it.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'product-check',
      title: 'Check the product',
      prompt: 'Gel system, lamp, and cure times must match before a bottle opens. Select where that verification lives at this station.',
      objective: 'Verify product identity, cure requirements, and expiry before opening',
      targetId: 'product',
      points: 10,
    },
    {
      kind: 'decide',
      id: 'cure-call',
      title: 'The cure call',
      prompt: 'The gel in hand is an LED-only formula; the lamp on the station is UV-only. The client is waiting. What do you do?',
      objective: 'Verify product identity, cure requirements, and expiry before opening',
      options: [
        'Use it — a longer cure makes up the difference',
        'Do not use it: an uncured or partially cured gel layer risks allergic sensitization. Switch to a matched system or rebook',
        'Apply it thinner so it cures through',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Under-cured gel leaves free monomer against the skin — the leading cause of gel allergy, which is permanent. Lamp and formula are a matched system, not a suggestion.',
      points: 15,
    },
    {
      kind: 'target',
      id: 'used-files',
      title: 'Files out',
      prompt: 'The abrasive files used on this client are porous and single-client. Select where they go at the end of the service.',
      objective: 'Assess the nail plate before any product or file touches it',
      targetId: 'used',
      points: 10,
    },
    {
      kind: 'target',
      id: 'station-reset',
      title: 'Reset the station',
      prompt: 'Sanitized metal implements and a fresh setup are staged on one side only. Select it.',
      objective: 'Assess the nail plate before any product or file touches it',
      targetId: 'clean',
      points: 10,
    },
  ],
  syllabusTopics: [
    { topic: 'Nail Anatomy & Disorders', coverage: 'full', note: 'Plate assessment and the infection referral are the opening scored steps.' },
    { topic: 'Manicure & Pedicure Techniques', coverage: 'applied', note: 'Cuticle scope discipline is rehearsed with a hard fail.' },
    { topic: 'Nail Art & Specialty Services', coverage: 'applied', note: 'Gel system/lamp matching is scored; under-cure hard-fails.' },
    { topic: 'Sanitation, Disinfection, & State Board Regulations', coverage: 'embedded', note: 'Porous-file disposal and station reset close the lab.' },
  ],
  instructions: [
    'Work the steps in service order. Select an area on the 3D station or use the labeled area buttons — both set the same answer.',
    'A choice that breaks a safety or scope rule ends the attempt at zero, the same as it ends a real service.',
    'This lab rehearses judgment and sequence. It does not certify hands-on skill; your trainer verifies that in person.',
  ],
};

export const BEAUTY_STATION_SIMULATIONS: Record<string, BeautyStationSimulationConfig> = {
  [BARBER_STATION_SIMULATION.simId]: BARBER_STATION_SIMULATION,
  [COSMETOLOGY_STATION_SIMULATION.simId]: COSMETOLOGY_STATION_SIMULATION,
  [ESTHETICIAN_STATION_SIMULATION.simId]: ESTHETICIAN_STATION_SIMULATION,
  [NAIL_STATION_SIMULATION.simId]: NAIL_STATION_SIMULATION,
};

export function getBeautyStationSimulation(
  simId: string,
): BeautyStationSimulationConfig | null {
  return BEAUTY_STATION_SIMULATIONS[simId] ?? null;
}
