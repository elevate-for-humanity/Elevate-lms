'use client';

import { useState } from 'react';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';
import { HVAC_3D_CHAPTER_SCENES, getSceneParts } from '@/lib/lms/hvac-3d-scene-manifest';
import Hvac3dSceneRenderer from './Hvac3dSceneRenderer';

const label = (id: string) => id.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('-', ' ');

/** Equipment exploration uses existing chapter scenes and never writes scored progress. */
export default function HvacChapterEquipmentScenes({
  courseId,
  lessonId,
}: {
  courseId: string;
  lessonId: string;
}) {
  const chapter =
    courseId === HVAC_COURSE_ID
      ? HVAC_3D_CHAPTER_SCENES.find((row) => row.lessonId === lessonId)
      : undefined;
  const [choice, setChoice] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  if (!chapter?.scenes.length) return null;
  const sceneId = chapter.scenes.includes(choice)
    ? choice
    : (chapter.primaryScene ?? chapter.scenes[0]);
  const parts = getSceneParts(sceneId);
  return (
    <section
      aria-label="Chapter equipment exploration"
      className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <h2 className="text-xl font-bold text-slate-950">Explore chapter equipment</h2>
      <p className="text-sm text-slate-700">
        Rotate the equipment and select a labeled part to inspect it. This exploration does not mark
        your lesson complete; continue with your workbook and scored practice below.
      </p>
      <label className="block text-sm font-bold">
        Equipment scene
        <select
          className="mt-1 min-h-12 w-full rounded-xl border border-slate-400 bg-white px-3 capitalize"
          value={sceneId}
          onChange={(event) => {
            setChoice(event.target.value);
            setSelected(null);
          }}
        >
          {chapter.scenes.map((id) => (
            <option key={id} value={id}>
              {label(id)}
            </option>
          ))}
        </select>
      </label>
      <Hvac3dSceneRenderer
        key={sceneId}
        sceneId={sceneId}
        parts={parts}
        partStates={{}}
        attachments={{}}
        identifiedPartIds={[]}
        selectedPartId={selected}
        activeTask={null}
        disabled={false}
        onSelectPart={setSelected}
        onPartInteract={setSelected}
      />
      {selected ? (
        <p role="status" className="rounded-xl bg-blue-50 p-3 font-bold text-blue-950">
          Selected part: {parts.find((part) => part.id === selected)?.label ?? selected}
        </p>
      ) : null}
    </section>
  );
}
