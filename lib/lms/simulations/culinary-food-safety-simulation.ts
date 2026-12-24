/**
 * lib/lms/simulations/culinary-food-safety-simulation.ts
 *
 * Food safety lab shared by the Culinary Arts and Youth Culinary
 * programs: danger-zone judgment, cook temperatures, cooling and
 * reheating rules, cross-contamination control, and allergen response —
 * ServSafe rules worked as decisions, not definitions. Built on the
 * generic scenario engine (lib/lms/scenario-simulation.ts); renders in
 * the workshop immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const CULINARY_FOOD_SAFETY_SIM_ID = 'culinary-food-safety-lab';

export const CULINARY_FOOD_SAFETY_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CULINARY_FOOD_SAFETY_SIM_ID,
  title: 'Food Safety Lab — Temperatures, Time, and the Right Refusals',
  description:
    'Run a service where the food-safety calls are yours: receive and store in order, judge the danger zone, cook to temperature, cool and reheat by the rule, and handle the allergen ticket correctly.',
  setting:
    'A working kitchen, one full service. Every step is a call a real cook makes — with a thermometer, a clock, and a ticket rail.',
  badges: ['ServSafe', 'Food safety', 'Scenario lab'],
  objectives: [
    'Keep food out of the temperature danger zone (41–135°F)',
    'Cook, cool, and reheat to the rule temperatures',
    'Store ready-to-eat food above raw proteins, in order',
    'Treat allergen tickets as life-safety orders',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'walk-in-check',
      title: 'Walk the walk-in',
      prompt: 'Open the cooler and read it top to bottom. Flag every storage defect.',
      objective: 'Store ready-to-eat food above raw proteins, in order',
      items: [
        { id: 'poultry-top', label: 'Raw chicken stored on the top shelf', observation: 'Above the ready-to-eat salads.', defect: true },
        { id: 'labels', label: 'Cooked rice in a labeled, dated container', observation: 'Name, date made, use-by date all present.', defect: false },
        { id: 'thermo', label: 'Cooler thermometer reads 38°F', observation: 'In the warmest part of the unit.', defect: false },
        { id: 'floor', label: 'Case of produce stored on the floor', observation: 'Directly on the tiles by the door.', defect: true },
        { id: 'ground-above', label: 'Raw ground beef stored above whole-muscle cuts', observation: 'Ground product (155°F cook) over intact cuts (145°F).', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'danger-zone',
      title: 'The potato salad',
      prompt: 'A pan of potato salad for the banquet was set out at 11:00. It is now 3:30 and it temped 68°F an hour ago. The banquet lead says "put it back in the cooler, it\'s fine." What happens?',
      objective: 'Keep food out of the temperature danger zone (41–135°F)',
      options: [
        'Chill it fast and serve it tomorrow',
        'Discard it: more than 4 hours in the danger zone means time-temperature abused food is thrown out — rechilling does not remove toxins bacteria already produced',
        'Serve it today only, and discard what is left',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Time in the danger zone cannot be undone. Some bacterial toxins survive reheating and refrigeration — after 4 hours, the food is discarded, not debated.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'cooling-math',
      title: 'Cool the soup by the rule',
      prompt: 'A stockpot of soup must cool from 135°F to 70°F within 2 hours, then from 70°F to 41°F within the next 4 hours. How many hours TOTAL does the two-stage cooling rule allow, start to finish? Enter the number.',
      objective: 'Cook, cool, and reheat to the rule temperatures',
      answer: 6,
      unit: 'hours',
      tolerancePct: 1,
      points: 10,
      explanation:
        '2 hours (135→70°F) + 4 hours (70→41°F) = 6 hours total. In practice the pot is never left to do this alone — shallow pans, an ice bath, or a blast chiller beat the clock with room to spare.',
    },
    {
      kind: 'decide',
      id: 'cook-temp',
      title: 'Temp the chicken',
      prompt: 'Grilled chicken breasts for service temp at 150°F in the thickest part. The ticket is firing now. What do you do?',
      objective: 'Cook, cool, and reheat to the rule temperatures',
      options: [
        'Serve — carryover heat will finish them on the plate',
        'Keep cooking to 165°F in the thickest part and verify with the thermometer before the pan leaves the station — poultry is 165°F, no exceptions',
        'Slice one open; if the juices look clear, serve',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Poultry is cooked to 165°F, verified by thermometer in the thickest part. Color and clear juices are not temperature — and carryover never adds 15 degrees on a plated breast.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'allergen-ticket',
      title: 'The allergen ticket',
      prompt: 'A ticket reads "PEANUT ALLERGY — SEVERE" on a noodle dish normally finished with peanut oil and crushed peanuts. The wok station is mid-rush. What is the correct handling?',
      objective: 'Treat allergen tickets as life-safety orders',
      options: [
        'Make it without the crushed peanuts on top — the oil amount is small',
        'Stop and remake with the full allergen protocol: washed hands and fresh gloves, cleaned/sanitized pan and utensils, safe oil, segregated plating, and a manager handoff to the guest — anaphylaxis is a life-safety event, not a preference',
        'Send it out and tell the server to warn the guest to eat carefully',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Allergen orders are handled with the full protocol — clean surfaces, fresh gloves, safe ingredients, verified handoff. "Mostly without" the allergen has killed guests.',
      points: 15,
    },
  ],
  syllabusTopics: [
    { topic: 'Food Safety & Sanitation (ServSafe)', coverage: 'full', note: 'Storage order, danger zone, cooling, cook temps, and allergens are the exercise.' },
    { topic: 'Kitchen Operations, Stations & Service', coverage: 'partial', note: 'Service-pressure decisions only; station craft is taught in the lab lessons.' },
  ],
  instructions: [
    'The thermometer and the clock decide — not appearance, not pressure from the pass.',
    'Discarding abused food is always the right call, and it is never punished here or in a real kitchen.',
    'A choice that endangers a guest ends the attempt at zero, the same as it ends a career.',
  ],
};
