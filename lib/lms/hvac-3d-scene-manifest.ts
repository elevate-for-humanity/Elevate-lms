/**
 * HVAC Tier-2 3D scene library — manifest (pure data + types, no three.js).
 *
 * Single source of truth for the code-built 3D equipment scenes used by the
 * EPA 608 course (d48c61c4): which scenes exist, the addressable parts each
 * scene exposes, and which scenes each workbook chapter's work maps to.
 * Scene components in components/lms/hvac-3d/ consume their part list from
 * this module, so the interaction layer and the unit tests can pin the
 * contract without a renderer.
 *
 * Existing systems (split / furnace / heatPump) live in
 * components/lms/HvacEquipmentScene.tsx and are registered here with their
 * part ids. The legacy GLB condenser lab (components/lms/HVACSimulation.tsx)
 * is an external-model path; it is registered here as the existing scene
 * 'condenser-glb' so Tier-2 framework definitions can bind to its part
 * contract, but its geometry stays in the GLB viewer and it is not one of
 * the code-built library scenes.
 */

export type Hvac3DPart = {
  id: string;
  label: string;
};

export type Hvac3DScene = {
  sceneId: string;
  /** Export name of the React component that renders this scene. */
  component: string;
  /** 'existing' = HvacEquipmentScene system; 'library' = components/lms/hvac-3d/. */
  source: 'existing' | 'library';
  /** True when the scene is built but not part of the required course path. */
  optional?: boolean;
  parts: Hvac3DPart[];
};

export type Hvac3DChapterScenes = {
  chapter: number;
  /** Production lesson id, from lib/lms/hvac-workbook-content.json. */
  lessonId: string;
  /** Scored 2D simulation bound to the same chapter. */
  simulationId: string;
  scenes: string[];
  primaryScene: string | null;
  note?: string;
};

const part = (id: string, label: string): Hvac3DPart => ({ id, label });

export const HVAC_3D_SCENES: Record<string, Hvac3DScene> = {
  // ---- Existing systems (HvacEquipmentScene.tsx), registered as-is. ----
  split: {
    sceneId: 'split',
    component: 'HvacEquipmentScene',
    source: 'existing',
    parts: [
      part('filter', 'Air filter'),
      part('blower', 'Blower wheel'),
      part('contactor', 'Contactor'),
      part('ports', 'Service ports'),
      part('coil', 'Outdoor coil'),
      part('compressor', 'Compressor'),
      part('fan-motor', 'Fan motor'),
      part('evaporator-coil', 'Evaporator A-coil'),
      part('drain-pan', 'Drain pan'),
    ],
  },
  heatPump: {
    sceneId: 'heatPump',
    component: 'HvacEquipmentScene',
    source: 'existing',
    parts: [
      part('filter', 'Air filter'),
      part('blower', 'Blower wheel'),
      part('valve', 'Reversing valve'),
      part('ports', 'Service ports'),
      part('coil', 'Outdoor coil'),
      part('compressor', 'Compressor'),
      part('fan-motor', 'Fan motor'),
      part('evaporator-coil', 'Evaporator A-coil'),
      part('drain-pan', 'Drain pan'),
    ],
  },
  furnace: {
    sceneId: 'furnace',
    component: 'HvacEquipmentScene',
    source: 'existing',
    parts: [
      part('filter', 'Air filter'),
      part('blower', 'Blower wheel'),
      part('board', 'Control board'),
      part('inducer', 'Draft inducer'),
      part('sensor', 'Flame sensor'),
      part('burners', 'Burners'),
      part('heat-exchanger', 'Heat exchanger'),
      part('gas-valve', 'Gas valve'),
      part('gas-rail', 'Gas manifold rail'),
    ],
  },
  'condenser-glb': {
    sceneId: 'condenser-glb',
    component: 'HVACSimulation',
    source: 'existing',
    parts: [
      part('compressor', 'Compressor'),
      part('fan-motor', 'Fan Motor'),
      part('capacitor', 'Capacitor'),
      part('contactor', 'Contactor'),
      part('condenser-coil', 'Condenser Coil'),
      part('refrigerant-lines', 'Refrigerant Lines'),
      part('service-valves', 'Service Valves'),
      part('disconnect', 'Disconnect Switch'),
    ],
  },

  // ---- Library scenes (components/lms/hvac-3d/), code primitives only. ----
  'air-handler': {
    sceneId: 'air-handler',
    component: 'AirHandlerScene',
    source: 'library',
    parts: [
      part('cabinet', 'Cabinet'),
      part('blower', 'Blower wheel'),
      part('blower-motor', 'Blower motor'),
      part('coil', 'Evaporator A-coil'),
      part('filter', 'Air filter'),
      part('drain-pan', 'Drain pan'),
      part('disconnect', 'Disconnect'),
      part('element-bank', 'Electric heat element bank'),
    ],
  },
  'electrical-bench': {
    sceneId: 'electrical-bench',
    component: 'ElectricalBenchScene',
    source: 'library',
    parts: [
      part('transformer', '24 V transformer'),
      part('thermostat', 'Thermostat'),
      part('contactor', 'Contactor'),
      part('capacitor', 'Capacitor'),
      part('relay', 'Relay'),
      part('disconnect', 'Disconnect'),
      part('fuse', 'Fuse'),
      part('multimeter', 'Multimeter'),
      part('clamp-meter', 'Clamp meter'),
      part('load', 'Resistive load'),
      part('switch', 'Switch'),
    ],
  },
  'manifold-gauge-set': {
    sceneId: 'manifold-gauge-set',
    component: 'ManifoldGaugeSetScene',
    source: 'library',
    parts: [
      part('low-gauge', 'Low-side gauge'),
      part('high-gauge', 'High-side gauge'),
      part('manifold-body', 'Manifold body'),
      part('low-valve', 'Low-side valve'),
      part('high-valve', 'High-side valve'),
      part('hose-low', 'Low-side hose (blue)'),
      part('hose-high', 'High-side hose (red)'),
      part('hose-center', 'Center hose (yellow)'),
      part('leak-detector', 'Leak detector'),
    ],
  },
  'recovery-machine': {
    sceneId: 'recovery-machine',
    component: 'RecoveryMachineScene',
    source: 'library',
    parts: [
      part('inlet-port', 'Inlet port'),
      part('outlet-port', 'Outlet port'),
      part('compressor', 'Compressor'),
      part('condenser-fan', 'Condenser fan'),
      part('filter-port', 'Filter port'),
      part('power-switch', 'Power switch'),
      part('pressure-gauge', 'Pressure gauge'),
      part('scale', 'Platform scale'),
    ],
  },
  'vacuum-pump': {
    sceneId: 'vacuum-pump',
    component: 'VacuumPumpScene',
    source: 'library',
    parts: [
      part('pump-body', 'Pump body'),
      part('oil-sight-glass', 'Oil sight glass'),
      part('inlet-port', 'Inlet port'),
      part('gas-ballast', 'Gas ballast'),
      part('exhaust', 'Exhaust'),
      part('handle', 'Handle'),
      part('micron-gauge', 'Micron gauge'),
    ],
  },
  'refrigerant-cylinder': {
    sceneId: 'refrigerant-cylinder',
    component: 'RefrigerantCylinderScene',
    source: 'library',
    parts: [
      part('cylinder-body', 'Cylinder body'),
      part('valve', 'Valve'),
      part('cap', 'Cap'),
      part('label-band', 'Label band'),
      part('tare-stamp', 'Tare weight stamp'),
      part('collar', 'Valve collar'),
    ],
  },
  'txv-cutaway': {
    sceneId: 'txv-cutaway',
    component: 'TxvCutawayScene',
    source: 'library',
    parts: [
      part('txv-body', 'TXV body'),
      part('diaphragm', 'Diaphragm'),
      part('push-pins', 'Push pins'),
      part('sensing-bulb', 'Sensing bulb'),
      part('equalizer-line', 'Equalizer line'),
      part('screen', 'Inlet screen'),
      part('piston', 'Fixed-orifice piston'),
    ],
  },
  'compressor-cutaway': {
    sceneId: 'compressor-cutaway',
    component: 'CompressorCutawayScene',
    source: 'library',
    parts: [
      part('shell', 'Shell'),
      part('scroll-fixed', 'Fixed scroll'),
      part('scroll-orbiting', 'Orbiting scroll'),
      part('motor', 'Motor'),
      part('terminals', 'Terminals'),
      part('oil-sump', 'Oil sump'),
      part('suction-port', 'Suction port'),
      part('discharge-port', 'Discharge port'),
    ],
  },
  'small-appliance': {
    sceneId: 'small-appliance',
    component: 'SmallApplianceScene',
    source: 'library',
    parts: [
      part('hermetic-compressor', 'Hermetic compressor'),
      part('condenser-coil', 'Condenser coil'),
      part('capillary-tube', 'Capillary tube'),
      part('evaporator', 'Evaporator'),
      part('filter-drier', 'Filter-drier'),
      part('access-valve', 'Piercing access valve'),
    ],
  },
  'low-pressure-chiller': {
    sceneId: 'low-pressure-chiller',
    component: 'LowPressureChillerScene',
    source: 'library',
    parts: [
      part('evaporator-barrel', 'Evaporator barrel'),
      part('condenser-barrel', 'Condenser barrel'),
      part('compressor', 'Compressor'),
      part('purge-unit', 'Purge unit'),
      part('rupture-disc', 'Rupture disc'),
      part('control-panel', 'Control panel'),
      part('water-piping', 'Water piping'),
    ],
  },
  'duct-run': {
    sceneId: 'duct-run',
    component: 'DuctRunScene',
    source: 'library',
    parts: [
      part('supply-trunk', 'Supply trunk'),
      part('return-trunk', 'Return trunk'),
      part('branch', 'Branch run'),
      part('register', 'Register'),
      part('damper', 'Damper'),
      part('filter-slot', 'Filter slot'),
      part('coil-plenum', 'Coil plenum'),
    ],
  },
  'line-set-bench': {
    sceneId: 'line-set-bench',
    component: 'LineSetBenchScene',
    source: 'library',
    parts: [
      part('suction-line', 'Suction line (insulated)'),
      part('liquid-line', 'Liquid line'),
      part('brazed-joint', 'Brazed joint'),
      part('nitrogen-cylinder', 'Nitrogen cylinder'),
      part('regulator', 'Regulator'),
      part('torch', 'Torch'),
      part('insulation', 'Insulation'),
    ],
  },
  'job-site-safety': {
    sceneId: 'job-site-safety',
    component: 'JobSiteSafetyScene',
    source: 'library',
    parts: [
      part('ladder', 'Ladder'),
      part('disconnect-locked', 'Locked disconnect (lockout/tagout)'),
      part('walkway-obstruction', 'Walkway obstruction'),
      part('extinguisher', 'Fire extinguisher'),
      part('ppe-station', 'PPE station'),
    ],
  },
  aed: {
    sceneId: 'aed',
    component: 'AedScene',
    source: 'library',
    optional: true,
    parts: [
      part('aed-unit', 'AED unit'),
      part('pads', 'Electrode pads'),
      part('cable', 'Pad cable'),
      part('first-aid-kit', 'First aid kit'),
      part('emergency-card', 'Emergency information card'),
    ],
  },
};

export const HVAC_3D_CHAPTER_SCENES: Hvac3DChapterScenes[] = [
  {
    chapter: 1,
    lessonId: 'f1d32b7f-7cd4-44c4-9858-6b756ef21b89',
    simulationId: 'hvac-sim:chapter-01:v1',
    scenes: ['split'],
    primaryScene: 'split',
    note: 'Orientation: the existing split system serves as the whole-system overview; the chapter work is evidence and paperwork.',
  },
  {
    chapter: 2,
    lessonId: 'a80053bb-03c2-4533-a3b8-60c3b92ceaeb',
    simulationId: 'hvac-sim:chapter-02:v1',
    scenes: ['split', 'compressor-cutaway', 'txv-cutaway', 'manifold-gauge-set', 'condenser-glb'],
    primaryScene: 'split',
    note: 'System tracing on the split system; compressor and metering-device cutaways plus the manifold set cover the tool and component work. The Tier-2 framework worked example (lib/lms/hvac-3d-task-examples.ts) targets the condenser-glb scene, whose registered parts include the service disconnect.',
  },
  {
    chapter: 3,
    lessonId: '5d54f2f0-08f3-4fd8-bdce-a222c76fa44a',
    simulationId: 'hvac-sim:chapter-03:v1',
    scenes: ['electrical-bench'],
    primaryScene: 'electrical-bench',
    note: 'The meter bench is the chapter: transformer, controls, and both meters are bench parts (the thermostat is a bench part, not its own scene).',
  },
  {
    chapter: 4,
    lessonId: 'ec20b538-40f3-4779-bb2c-bc4777f5e406',
    simulationId: 'hvac-sim:chapter-04:v1',
    scenes: ['furnace', 'heatPump', 'air-handler'],
    primaryScene: 'furnace',
    note: 'Gas furnace and heat pump use the existing systems; electric resistance heat is the air handler element-bank part.',
  },
  {
    chapter: 5,
    lessonId: '9fc1e9bc-707e-4b3f-95a1-d3f727d1fce1',
    simulationId: 'hvac-sim:chapter-05:v1',
    scenes: ['manifold-gauge-set', 'split', 'txv-cutaway', 'compressor-cutaway'],
    primaryScene: 'manifold-gauge-set',
    note: 'Pressure, superheat and subcooling are read at the manifold on the split system service ports.',
  },
  {
    chapter: 6,
    lessonId: 'e82b52ba-45a0-4ed4-ac58-335284ddb695',
    simulationId: 'hvac-sim:chapter-06:v1',
    scenes: ['refrigerant-cylinder'],
    primaryScene: 'refrigerant-cylinder',
    note: 'Refrigerant identification and containment center on the cylinder: label band, tare stamp, valve and cap.',
  },
  {
    chapter: 7,
    lessonId: '8ac047d1-e197-42da-859b-d62183a1fed0',
    simulationId: 'hvac-sim:chapter-07:v1',
    scenes: ['recovery-machine', 'refrigerant-cylinder'],
    primaryScene: 'recovery-machine',
    note: 'Recovery work card: machine ports and switch, the approved cylinder, and the bench scale part.',
  },
  {
    chapter: 8,
    lessonId: '5aeceec0-92a6-49d6-9218-cce0ab5c99e6',
    simulationId: 'hvac-sim:chapter-08:v1',
    scenes: ['small-appliance', 'recovery-machine'],
    primaryScene: 'small-appliance',
    note: 'Hermetic small appliance with piercing-valve access; the recovery machine is reused from chapter 7.',
  },
  {
    chapter: 9,
    lessonId: '71f4a5cb-677e-49b2-bec1-a690ab9f20c6',
    simulationId: 'hvac-sim:chapter-09:v1',
    scenes: ['vacuum-pump', 'manifold-gauge-set', 'split'],
    primaryScene: 'vacuum-pump',
    note: 'Evacuation trends are read on the micron gauge; pump-down happens at the split system service ports.',
  },
  {
    chapter: 10,
    lessonId: '42564382-7bf8-424e-8560-68b5b0a7897a',
    simulationId: 'hvac-sim:chapter-10:v1',
    scenes: ['low-pressure-chiller'],
    primaryScene: 'low-pressure-chiller',
    note: 'Centrifugal low-pressure chiller with purge unit and rupture disc; the largest scene in the library.',
  },
  {
    chapter: 11,
    lessonId: '72104275-969b-4973-b237-8808adbae2a8',
    simulationId: 'hvac-sim:chapter-11:v1',
    scenes: ['small-appliance', 'split', 'low-pressure-chiller'],
    primaryScene: 'split',
    note: 'Classification composite across the Type I / II / III equipment; no scene of its own by design.',
  },
  {
    chapter: 12,
    lessonId: '8be12981-5829-487b-8769-90a8a479d1b0',
    simulationId: 'hvac-sim:chapter-12:v1',
    scenes: ['manifold-gauge-set', 'refrigerant-cylinder', 'split'],
    primaryScene: 'manifold-gauge-set',
    note: 'Charging evidence at the manifold; the leak detector is a manifold-bench accessory part.',
  },
  {
    chapter: 13,
    lessonId: 'f0e124f0-b7b7-4caf-aed0-5d99ae00c40b',
    simulationId: 'hvac-sim:chapter-13:v1',
    scenes: ['duct-run', 'line-set-bench'],
    primaryScene: 'duct-run',
    note: 'Airflow paths in the duct run; nitrogen cylinder, regulator and torch are line-set bench parts.',
  },
  {
    chapter: 14,
    lessonId: 'a605aae6-9e8f-48aa-bd47-d686059f2a9f',
    simulationId: 'hvac-sim:chapter-14:v1',
    scenes: ['split', 'heatPump', 'electrical-bench'],
    primaryScene: 'split',
    note: 'Troubleshooting on the full split system with meter work on the electrical bench; no new scene.',
  },
  {
    chapter: 15,
    lessonId: 'ce2dcadf-0647-4364-a39d-6cdefafb5b96',
    simulationId: 'hvac-sim:chapter-15:v1',
    scenes: ['job-site-safety'],
    primaryScene: 'job-site-safety',
    note: 'Props scene: the chapter work is hazard identification on the ladder, locked disconnect, walkway and hot-work controls.',
  },
  {
    chapter: 16,
    lessonId: 'c80f470b-8250-4c0c-b866-7c2035813aed',
    simulationId: 'hvac-sim:chapter-16:v1',
    scenes: ['aed'],
    primaryScene: 'aed',
    note: 'AED prop scene, flagged optional: it is medical equipment, not HVAC equipment.',
  },
  {
    chapter: 17,
    lessonId: 'a21cd441-9809-4b22-889e-880948e902b6',
    simulationId: 'hvac-sim:chapter-17:v1',
    scenes: [],
    primaryScene: null,
    note: 'Customer handoff chapter: portfolio, resume and handoff documents. No equipment work, so no scene by design — a forced scene would be decoration.',
  },
];

export function getScene(sceneId: string): Hvac3DScene | undefined {
  return HVAC_3D_SCENES[sceneId];
}

export function getSceneParts(sceneId: string): Hvac3DPart[] {
  return HVAC_3D_SCENES[sceneId]?.parts ?? [];
}

export function getChapterScene(chapter: number): Hvac3DChapterScenes | undefined {
  return HVAC_3D_CHAPTER_SCENES.find((entry) => entry.chapter === chapter);
}

/** Chapters with no scene. By design this is only chapter 17 (documents/handoff). */
export function listChaptersMissingScenes(): number[] {
  return HVAC_3D_CHAPTER_SCENES.filter((entry) => entry.scenes.length === 0).map(
    (entry) => entry.chapter,
  );
}
