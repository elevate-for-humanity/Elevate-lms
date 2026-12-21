import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import {
  HVAC_3D_SCENES,
  HVAC_3D_CHAPTER_SCENES,
  getChapterScene,
  getSceneParts,
  listChaptersMissingScenes,
} from '../../lib/lms/hvac-3d-scene-manifest.ts';

const workbook = JSON.parse(
  readFileSync(new URL('../../lib/lms/hvac-workbook-content.json', import.meta.url), 'utf8'),
);
const workbookLessonByChapter = new Map(workbook.chapters.map((c) => [c.number, c.lesson_id]));

test('manifest covers all 17 chapters with the workbook lesson ids', () => {
  assert.equal(HVAC_3D_CHAPTER_SCENES.length, 17);
  assert.deepEqual(
    HVAC_3D_CHAPTER_SCENES.map((e) => e.chapter),
    Array.from({ length: 17 }, (_, i) => i + 1),
  );
  for (const entry of HVAC_3D_CHAPTER_SCENES) {
    assert.equal(entry.lessonId, workbookLessonByChapter.get(entry.chapter),
      `chapter ${entry.chapter} lesson id must match hvac-workbook-content.json`);
    assert.equal(entry.simulationId,
      `hvac-sim:chapter-${String(entry.chapter).padStart(2, '0')}:v1`);
    assert.equal(getChapterScene(entry.chapter), entry);
  }
});

test('every chapter except the documented chapter 17 maps to at least one registered scene', () => {
  for (const entry of HVAC_3D_CHAPTER_SCENES) {
    for (const sceneId of entry.scenes) {
      assert.ok(HVAC_3D_SCENES[sceneId], `chapter ${entry.chapter} references unregistered scene ${sceneId}`);
    }
    if (entry.chapter === 17) {
      assert.deepEqual(entry.scenes, []);
      assert.equal(entry.primaryScene, null);
      assert.ok(entry.note && entry.note.length > 0, 'chapter 17 must record its no-scene rationale');
    } else {
      assert.ok(entry.scenes.length >= 1, `chapter ${entry.chapter} must map to a scene`);
      assert.ok(entry.scenes.includes(entry.primaryScene),
        `chapter ${entry.chapter} primary scene must be one of its scenes`);
    }
  }
  assert.deepEqual(listChaptersMissingScenes(), [17]);
});

test('every scene declares at least one part and part ids are unique within a scene', () => {
  for (const [key, scene] of Object.entries(HVAC_3D_SCENES)) {
    assert.equal(scene.sceneId, key, 'registry key must equal sceneId');
    assert.ok(scene.parts.length >= 1, `scene ${key} must declare parts`);
    const ids = scene.parts.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, `scene ${key} has duplicate part ids`);
    for (const p of scene.parts) {
      assert.ok(p.id.length > 0 && p.label.length > 0, `scene ${key} has an unlabelled part`);
    }
    assert.deepEqual(getSceneParts(key), scene.parts);
  }
});

test('the three existing systems are pinned to their current part ids', () => {
  // Deliberately re-pinned 2026-12-14 (clickable-parts fix): split and
  // heatPump gained compressor, fan-motor, evaporator-coil and drain-pan;
  // the furnace gained its gas train — burners, heat-exchanger, gas-valve
  // and gas-rail. The original five ids per system are unchanged and first.
  const ids = (sceneId) => HVAC_3D_SCENES[sceneId].parts.map((p) => p.id);
  assert.deepEqual(ids('split'), [
    'filter', 'blower', 'contactor', 'ports', 'coil',
    'compressor', 'fan-motor', 'evaporator-coil', 'drain-pan',
  ]);
  assert.deepEqual(ids('heatPump'), [
    'filter', 'blower', 'valve', 'ports', 'coil',
    'compressor', 'fan-motor', 'evaporator-coil', 'drain-pan',
  ]);
  assert.deepEqual(ids('furnace'), [
    'filter', 'blower', 'board', 'inducer', 'sensor',
    'burners', 'heat-exchanger', 'gas-valve', 'gas-rail',
  ]);
  for (const sceneId of ['split', 'heatPump', 'furnace']) {
    assert.equal(HVAC_3D_SCENES[sceneId].source, 'existing');
    assert.equal(HVAC_3D_SCENES[sceneId].component, 'HvacEquipmentScene');
  }
});

test('the GLB condenser lab is registered as the existing condenser-glb scene', () => {
  // Registered 2026-12-14 so the Tier-2 framework example binds to a
  // manifest scene in chapter 2's set; its parts are the lab's hotspots,
  // including the service disconnect.
  const scene = HVAC_3D_SCENES['condenser-glb'];
  assert.equal(scene.source, 'existing');
  assert.equal(scene.component, 'HVACSimulation');
  assert.deepEqual(scene.parts.map((p) => p.id), [
    'compressor', 'fan-motor', 'capacitor', 'contactor',
    'condenser-coil', 'refrigerant-lines', 'service-valves', 'disconnect',
  ]);
  assert.ok(getChapterScene(2).scenes.includes('condenser-glb'));
});

test('the library adds exactly 14 code-built scenes, each backed by a component file on the manifest contract', () => {
  const library = Object.values(HVAC_3D_SCENES).filter((s) => s.source === 'library');
  assert.equal(library.length, 14);
  for (const scene of library) {
    const path = new URL(`../../components/lms/hvac-3d/${scene.component}.tsx`, import.meta.url);
    assert.ok(existsSync(path), `missing component file for scene ${scene.sceneId}`);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.includes(`SCENE_ID = '${scene.sceneId}'`),
      `${scene.component} must bind itself to manifest scene '${scene.sceneId}'`);
    assert.ok(text.includes('getSceneParts(SCENE_ID)'),
      `${scene.component} must consume its part list from the manifest`);
    for (const p of scene.parts) {
      assert.ok(text.includes(p.id), `${scene.component} never addresses part '${p.id}'`);
    }
  }
  assert.equal(HVAC_3D_SCENES.aed.optional, true, 'the AED prop scene stays flagged optional');
});

test('chapter 16 maps to the optional AED scene and chapter 4 reaches electric heat via the air handler', () => {
  assert.deepEqual(getChapterScene(16).scenes, ['aed']);
  const ch4 = getChapterScene(4);
  assert.ok(ch4.scenes.includes('furnace') && ch4.scenes.includes('heatPump'));
  assert.ok(ch4.scenes.includes('air-handler'));
  assert.ok(getSceneParts('air-handler').some((p) => p.id === 'element-bank'));
});
