/**
 * HVAC Tier-2 3D scene library — barrel for the lesson layer.
 * Lazy-load scenes from here (next/dynamic) so no lesson page pays for
 * three.js geometry it does not show. The scene/part contract lives in
 * lib/lms/hvac-3d-scene-manifest.ts.
 */
export { default as HvacSceneShell, type HvacSceneProps, type HvacScenePin } from './HvacSceneShell';
export {
  adaptHvacScene,
  adaptHvacEquipmentScene,
  renderHvac3dScene,
  toHvacSceneProps,
  HVAC_3D_SCENE_RENDERERS,
  type Hvac3dSceneRenderer,
} from './Hvac3dSceneAdapter';
export { default as AirHandlerScene } from './AirHandlerScene';
export { default as ElectricalBenchScene } from './ElectricalBenchScene';
export { default as ManifoldGaugeSetScene } from './ManifoldGaugeSetScene';
export { default as RecoveryMachineScene } from './RecoveryMachineScene';
export { default as VacuumPumpScene } from './VacuumPumpScene';
export { default as RefrigerantCylinderScene } from './RefrigerantCylinderScene';
export { default as TxvCutawayScene } from './TxvCutawayScene';
export { default as CompressorCutawayScene } from './CompressorCutawayScene';
export { default as SmallApplianceScene } from './SmallApplianceScene';
export { default as LowPressureChillerScene } from './LowPressureChillerScene';
export { default as DuctRunScene } from './DuctRunScene';
export { default as LineSetBenchScene } from './LineSetBenchScene';
export { default as JobSiteSafetyScene } from './JobSiteSafetyScene';
export { default as AedScene } from './AedScene';
