import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  HVAC_3D_SCENES,
  getChapterScene,
  getSceneParts,
} from '../../lib/lms/hvac-3d-scene-manifest.ts';

/**
 * Clickable-parts regression suite (2026-12-14 line-by-line audit fixes).
 *
 * The audit's standard: every part the manifest declares must be clickable
 * in its scene — a pin at a real position, bound to geometry the learner can
 * see. These tests pin that contract for all 18 registered scenes: the 14
 * code-built library scenes, the 3 existing HvacEquipmentScene systems, and
 * the GLB condenser lab. The behavioral half (a pin click actually answers
 * a framework task) lives in hvac-3d-scene-adapter.test.tsx.
 */

const read = (rel) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

const equipmentText = read('components/lms/HvacEquipmentScene.tsx');
const glbText = read('lib/lms/hvac-simulations.ts');

function pinKeysOf(sceneText) {
  const start = sceneText.indexOf('const PINS');
  assert.ok(start >= 0, 'scene component must declare a PINS table');
  const block = sceneText.slice(start, sceneText.indexOf('};', start));
  return [...block.matchAll(/^\s*(?:'([^']+)'|([A-Za-z][\w-]*))\s*:/gm)].map(
    (m) => m[1] ?? m[2],
  );
}

test('every library scene part has a pin position in its component', () => {
  for (const scene of Object.values(HVAC_3D_SCENES).filter((s) => s.source === 'library')) {
    const text = read(`components/lms/hvac-3d/${scene.component}.tsx`);
    const keys = pinKeysOf(text);
    assert.deepEqual(
      [...keys].sort(),
      scene.parts.map((p) => p.id).sort(),
      `scene ${scene.sceneId}: PINS table must cover exactly the manifest parts`,
    );
  }
});

test('every existing equipment-scene part has a pin row in HvacEquipmentScene', () => {
  for (const sceneId of ['split', 'heatPump', 'furnace']) {
    for (const p of getSceneParts(sceneId)) {
      assert.ok(
        equipmentText.includes(`['${p.id}',`),
        `HvacEquipmentScene has no pin row for ${sceneId} part '${p.id}'`,
      );
    }
  }
});

test('every condenser-glb part is a positioned GLB hotspot and a required one', () => {
  for (const p of getSceneParts('condenser-glb')) {
    assert.ok(
      glbText.includes(`id: '${p.id}'`),
      `hvac-simulations.ts has no hotspot for condenser part '${p.id}'`,
    );
  }
  const requiredBlock = glbText.slice(glbText.indexOf('requiredHotspotIds'));
  for (const p of getSceneParts('condenser-glb')) {
    assert.ok(
      requiredBlock.includes(`'${p.id}'`),
      `condenser part '${p.id}' is not in requiredHotspotIds`,
    );
  }
});

test('fix 2 — the furnace gas train is declared, pinned and highlight-bound', () => {
  const ids = getSceneParts('furnace').map((p) => p.id);
  for (const id of ['burners', 'heat-exchanger', 'gas-valve', 'gas-rail']) {
    assert.ok(ids.includes(id), `furnace manifest is missing '${id}'`);
    assert.ok(
      equipmentText.includes(`active === '${id}'`),
      `furnace geometry does not highlight '${id}' when selected`,
    );
  }
});

test('fixes 3, 5, 6 — outdoor compressor, fan motor, evaporator coil and drain pan', () => {
  for (const sceneId of ['split', 'heatPump']) {
    const ids = getSceneParts(sceneId).map((p) => p.id);
    for (const id of ['compressor', 'fan-motor', 'evaporator-coil', 'drain-pan']) {
      assert.ok(ids.includes(id), `${sceneId} manifest is missing '${id}'`);
    }
  }
  for (const id of ['compressor', 'fan-motor', 'evaporator-coil', 'drain-pan']) {
    assert.ok(
      equipmentText.includes(`active === '${id}'`),
      `equipment geometry does not highlight '${id}' when selected`,
    );
  }
});

test('fix 4 — the framework example scene is a manifest scene in chapter 2 with a real disconnect', () => {
  assert.ok(getChapterScene(2).scenes.includes('condenser-glb'));
  assert.ok(getSceneParts('condenser-glb').some((p) => p.id === 'disconnect'));
  const exampleText = read('lib/lms/hvac-3d-task-examples.ts');
  assert.ok(exampleText.includes(`id: 'condenser-glb'`), 'example must target the condenser-glb scene');
  // The disconnect is no longer a synthetic bolt-on in the example file:
  // its description lives with the scene's own hotspot definition.
  const disconnectDescription = 'The service disconnect on the wall beside the condenser';
  assert.ok(glbText.includes(disconnectDescription), 'disconnect hotspot must carry its description');
  assert.ok(
    !exampleText.includes(disconnectDescription),
    'example must not re-declare the disconnect part inline',
  );
});

test('fix 1 — shells report pin interactions and the adapter registers every code-built scene', () => {
  const shellText = read('components/lms/hvac-3d/HvacSceneShell.tsx');
  assert.ok(shellText.includes('onPartInteract?.(id)'), 'library shell pins must report interactions');
  assert.ok(
    equipmentText.includes('onPartInteract?.(key)'),
    'equipment scene pins must report interactions',
  );
  const adapterText = read('components/lms/hvac-3d/Hvac3dSceneAdapter.tsx');
  for (const sceneId of Object.keys(HVAC_3D_SCENES)) {
    if (sceneId === 'condenser-glb') continue; // GLB viewer keeps its own contract
    assert.ok(
      adapterText.includes(`'${sceneId}'`) || adapterText.includes(`adaptHvacEquipmentScene('${sceneId}')`),
      `adapter has no renderer registered for scene '${sceneId}'`,
    );
  }
});
