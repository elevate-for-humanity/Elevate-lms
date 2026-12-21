import 'server-only';

import crypto from 'node:crypto';

export type MediaOperation =
  | 'textToVideo'
  | 'imageToVideo'
  | 'videoToVideo'
  | 'extend'
  | 'remix'
  | 'loop'
  | 'interpolate';

export type CameraMove =
  | 'locked'
  | 'pan-left'
  | 'pan-right'
  | 'tilt-up'
  | 'tilt-down'
  | 'dolly-in'
  | 'dolly-out'
  | 'truck-left'
  | 'truck-right'
  | 'orbit'
  | 'handheld'
  | 'crane';

export type ShotSize =
  | 'extreme-wide'
  | 'wide'
  | 'medium'
  | 'medium-close'
  | 'close-up'
  | 'extreme-close-up';
export type Transition = 'cut' | 'crossfade' | 'dip-black' | 'match-cut' | 'whip' | 'none';
export type InstructionalSceneType =
  | 'problem_hook'
  | 'mental_model'
  | 'system_diagram'
  | 'equipment_closeup'
  | 'worked_example'
  | 'field_scenario'
  | 'guided_practice'
  | 'common_mistake'
  | 'safety_warning'
  | 'memory_recap'
  | 'knowledge_check';

export interface MediaCharacterReference {
  id: string;
  name?: string;
  referenceImageUrl?: string;
  appearancePrompt?: string;
  voiceId?: string;
  consentRecordId?: string;
}

export interface MediaScene {
  id: string;
  order: number;
  durationSeconds: number;
  operation: MediaOperation;
  subject: string;
  environment: string;
  action: string;
  visualStyle: string;
  shotSize: ShotSize;
  cameraMove: CameraMove;
  lighting: string;
  dialogue?: string;
  sound?: string;
  transition: Transition;
  referenceImageUrl?: string;
  sourceVideoUrl?: string;
  /** Optional render-resolved clip: a footage scene must never be accepted as a static slide. */
  clipUrl?: string | null;
  characterIds: string[];
  negativePrompt?: string;
  seed?: number;
  /** Persisted evidence of the source selected for this rendered scene. */
  resolvedProvider?: string;
  resolvedModel?: string;
  sourceProviderItemId?: string;
  sourceLicenseEvidenceUrl?: string;
  /** Instructional phase and the exact action the picture must prove. */
  procedurePhase?: string;
  requiredVisualEvidence?: string;
  sceneType?: InstructionalSceneType;
  memoryAnchor?: string;
  teachingVisual?: import('../ultimate-course-builder/instructional/teaching-visual').TeachingVisual;
  physicalDemonstration?: boolean;
  /** Written by the renderer only when the encoded scene uses this measured title box. */
  titleLayout?: 'footage-title-v1';
  /** Scene-specific title scale for verified encoded-text readability repairs. */
  titleFontSize?: number;
  mediaSource: 'pexels' | 'elevate-owned' | 'elevate-motion';
  overlayTemplate: string;
  contentHash: string;
  reviewStatus: 'draft' | 'approved' | 'rejected';
}

export interface MediaStoryboard {
  version: '1.0';
  title: string;
  objective: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  width: number;
  height: number;
  fps: number;
  characters: MediaCharacterReference[];
  scenes: MediaScene[];
  promptHash: string;
  captionUrl?: string;
  transcriptUrl?: string;
}

export interface MediaDirectorInput {
  title: string;
  objective?: string;
  script: string;
  sceneData?: Record<string, unknown>;
  characters?: MediaCharacterReference[];
  defaultDurationSeconds?: number;
  /** Preserve the accepted authored storyboard, including expanded teaching scenes. */
  requiredSceneCount?: number;
}

export const MIN_LESSON_VIDEO_SCENES = 6;
export const MAX_LESSON_VIDEO_SCENES = 10;
const DEFAULT_SCRIPT_SCENES = 8;

/** Preserve all ordered narration while converting legacy sentence-per-scene
 * storyboards into bounded instructional segments. */
export function compactLegacySceneData(
  sceneData: Record<string, unknown>,
  maximumScenes = MAX_LESSON_VIDEO_SCENES,
): { sceneData: Record<string, unknown>; compacted: boolean; originalSceneCount: number } {
  const scenes = Array.isArray(sceneData.scenes)
    ? sceneData.scenes.filter((scene): scene is Record<string, unknown> =>
        Boolean(scene && typeof scene === 'object'),
      )
    : [];
  if (scenes.length <= maximumScenes) {
    return { sceneData, compacted: false, originalSceneCount: scenes.length };
  }
  if (!Number.isInteger(maximumScenes) || maximumScenes < 1) {
    throw new Error('MEDIA_SCENE_LIMIT_INVALID');
  }

  const compactedScenes = Array.from({ length: maximumScenes }, (_, index) => {
    const start = Math.floor((index * scenes.length) / maximumScenes);
    const end = Math.floor(((index + 1) * scenes.length) / maximumScenes);
    const group = scenes.slice(start, Math.max(start + 1, end));
    const first = group[0] ?? {};
    const joined = (keys: string[]) =>
      group
        .flatMap((scene) => keys.map((key) => scene[key]))
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map((value) => value.trim())
        .join(' ');
    const narration = joined(['dialogue', 'narration']);
    const action = joined(['action', 'visual_prompt']);
    const evidence = joined(['required_visual_evidence']);
    return {
      ...first,
      id: `segment-${index + 1}`,
      action: action || narration,
      dialogue: narration || action,
      required_visual_evidence: evidence || action || narration,
      duration_seconds: undefined,
      legacy_scene_range: { start: start + 1, end, count: group.length },
    };
  });

  return {
    sceneData: {
      ...sceneData,
      scenes: compactedScenes,
      segmentation: {
        strategy: 'ordered-contiguous-compaction',
        original_scene_count: scenes.length,
        segment_count: compactedScenes.length,
      },
    },
    compacted: true,
    originalSceneCount: scenes.length,
  };
}

function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function numberValue(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function operationValue(value: unknown, hasImage: boolean, hasVideo: boolean): MediaOperation {
  const allowed: MediaOperation[] = [
    'textToVideo',
    'imageToVideo',
    'videoToVideo',
    'extend',
    'remix',
    'loop',
    'interpolate',
  ];
  if (typeof value === 'string' && allowed.includes(value as MediaOperation))
    return value as MediaOperation;
  if (hasVideo) return 'videoToVideo';
  if (hasImage) return 'imageToVideo';
  return 'textToVideo';
}

function shotSizeValue(value: unknown): ShotSize {
  const allowed: ShotSize[] = [
    'extreme-wide',
    'wide',
    'medium',
    'medium-close',
    'close-up',
    'extreme-close-up',
  ];
  return typeof value === 'string' && allowed.includes(value as ShotSize)
    ? (value as ShotSize)
    : 'medium';
}

function cameraValue(value: unknown): CameraMove {
  const allowed: CameraMove[] = [
    'locked',
    'pan-left',
    'pan-right',
    'tilt-up',
    'tilt-down',
    'dolly-in',
    'dolly-out',
    'truck-left',
    'truck-right',
    'orbit',
    'handheld',
    'crane',
  ];
  return typeof value === 'string' && allowed.includes(value as CameraMove)
    ? (value as CameraMove)
    : 'dolly-in';
}

function transitionValue(value: unknown): Transition {
  const allowed: Transition[] = ['cut', 'crossfade', 'dip-black', 'match-cut', 'whip', 'none'];
  return typeof value === 'string' && allowed.includes(value as Transition)
    ? (value as Transition)
    : 'cut';
}

/**
 * The Course Factory compiler authors lesson timelines with a `purpose`
 * vocabulary instead of the director's scene types. The practice scene is
 * the lesson's knowledge check: it presents an authored assessment question
 * to the learner ("Your turn… use the lesson evidence before choosing") and
 * is backed by the timeline's required question event. Translate the
 * authored vocabulary so compiled lessons keep the meaning their author
 * gave them instead of falling through to positional guesses. An authored
 * `guided_practice` purpose keeps its own scene type (a narrated walkthrough
 * of the practice steps) and is not collapsed into the knowledge check.
 */
const PURPOSE_SCENE_TYPES: Record<string, InstructionalSceneType> = {
  introduction: 'problem_hook',
  explanation: 'mental_model',
  diagram: 'system_diagram',
  demonstration: 'worked_example',
  practice: 'knowledge_check',
  guided_practice: 'guided_practice',
  summary: 'memory_recap',
};

function sceneTypeValue(
  value: unknown,
  purpose: unknown,
  index: number,
  total: number,
): InstructionalSceneType {
  const allowed: InstructionalSceneType[] = [
    'problem_hook',
    'mental_model',
    'system_diagram',
    'equipment_closeup',
    'worked_example',
    'field_scenario',
    'guided_practice',
    'common_mistake',
    'safety_warning',
    'memory_recap',
    'knowledge_check',
  ];
  if (typeof value === 'string' && allowed.includes(value as InstructionalSceneType))
    return value as InstructionalSceneType;
  if (typeof purpose === 'string') {
    const authoredPurposeType = PURPOSE_SCENE_TYPES[purpose];
    if (authoredPurposeType) return authoredPurposeType;
  }
  // Positional fallback for scenes carrying neither an authored type nor an
  // authored purpose. The closing pair is reserved — knowledge check, then
  // memory recap — so a board of any legal size (6-10 scenes) contains both.
  // The previous proportional mapping into an eight-slot arc only reached
  // the knowledge-check slot when the board had at least eight scenes, so
  // every six- or seven-scene storyboard failed controlled review.
  if (total >= 2 && index === total - 1) return 'memory_recap';
  if (total >= 2 && index === total - 2) return 'knowledge_check';
  const arc: InstructionalSceneType[] = [
    'problem_hook',
    'mental_model',
    'system_diagram',
    'equipment_closeup',
    'worked_example',
    'common_mistake',
  ];
  return arc[Math.min(arc.length - 1, Math.max(0, index))] ?? 'worked_example';
}

function promptHash(input: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function procedurePhase(text: string, index: number, total: number): string {
  const normalized = text.toLowerCase();
  if (/saniti|disinfect|ppe|wash|safety|infection control/.test(normalized)) return 'safety';
  if (/tool|supply|equipment|material/.test(normalized)) return 'tools';
  if (/consult|assess|analy|inspect|prepare|section|drape/.test(normalized)) return 'preparation';
  if (/check|verify|inspect|quality|symmetr|finish/.test(normalized)) return 'quality-check';
  if (/clean|aftercare|record|dispose|recover/.test(normalized)) return 'recovery';
  if (index === 0) return 'orientation';
  if (index === total - 1) return 'quality-check';
  return 'procedure';
}

function scriptScenes(script: string, title: string): Record<string, unknown>[] {
  const sentences = script
    .split(/(?<=[.!?])\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const sceneCount = Math.min(DEFAULT_SCRIPT_SCENES, Math.max(1, sentences.length));
  const groups = Array.from({ length: sceneCount }, (_, index) => {
    const start = Math.floor((index * sentences.length) / sceneCount);
    const end = Math.floor(((index + 1) * sentences.length) / sceneCount);
    return sentences.slice(start, Math.max(start + 1, end)).join(' ');
  });
  return groups.map((action, index) => {
    const phase = procedurePhase(action, index, groups.length);
    const detail = /angle|position|blade|guard|hand|finger|line|section|tool|watch|observe|(?:you (?:can|will) see)|shown? (?:here|on screen)|demonstrat/i.test(action);
    return {
      action,
      scene_type: sceneTypeValue(undefined, undefined, index, groups.length),
      subject: title,
      dialogue: action,
      procedure_phase: phase,
      required_visual_evidence: action,
      shot_size: detail ? 'close-up' : index === 0 ? 'wide' : 'medium-close',
      camera_move: detail ? 'locked' : 'dolly-in',
      transition: 'cut',
    };
  });
}

/**
 * Canonical scene planner used by Course Factory, the standalone media studio,
 * and GPU rendering. Structured scene_data wins; otherwise a deterministic
 * storyboard is produced from the lesson script so every render has explicit
 * camera, motion, continuity, and provenance inputs.
 */
export function directMedia(input: MediaDirectorInput): MediaStoryboard {
  const raw = input.sceneData ?? {};
  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const maximumScenes=input.requiredSceneCount ?? MAX_LESSON_VIDEO_SCENES;
  if (input.requiredSceneCount && rawScenes.length!==input.requiredSceneCount)
    throw new Error(`MEDIA_REQUIRED_SCENE_COUNT:${rawScenes.length}:${input.requiredSceneCount}`);
  if (rawScenes.length > maximumScenes) {
    throw new Error(`MEDIA_SCENE_LIMIT_EXCEEDED:${rawScenes.length}:${maximumScenes}`);
  }
  const characters = Array.isArray(input.characters) ? input.characters : [];
  const defaultDuration = numberValue(
    raw.duration_seconds ?? raw.target_duration_seconds,
    input.defaultDurationSeconds ?? 5,
    1,
    90,
  );

  const sourceScenes: Record<string, unknown>[] = rawScenes.length
    ? rawScenes.filter((scene): scene is Record<string, unknown> =>
        Boolean(scene && typeof scene === 'object'),
      )
    : scriptScenes(input.script, input.title);

  const fallbackScene: Record<string, unknown> = {
    action: input.script,
    subject: input.title,
  };
  const usedSourceVideoUrls = new Set<string>();
  const topLevelSourceVideoUrl =
    stringValue(raw.source_video_url ?? raw.sourceVideoUrl) || undefined;

  const scenes = (sourceScenes.length ? sourceScenes : [fallbackScene]).map(
    (scene, index): MediaScene => {
      const referenceImageUrl =
        stringValue(
          scene.reference_image_url ?? scene.referenceImageUrl,
          stringValue(raw.reference_image_url ?? raw.referenceImageUrl),
        ) || undefined;
      const authoredSourceVideoUrl =
        stringValue(scene.source_video_url ?? scene.sourceVideoUrl) || undefined;
      const requestedSourceVideoUrl =
        authoredSourceVideoUrl ??
        (index === 0 || sourceScenes.length === 1 ? topLevelSourceVideoUrl : undefined);
      const sourceVideoUrl =
        requestedSourceVideoUrl &&
        (sourceScenes.length === 1 || !usedSourceVideoUrls.has(requestedSourceVideoUrl))
          ? requestedSourceVideoUrl
          : undefined;
      if (sourceVideoUrl) usedSourceVideoUrls.add(sourceVideoUrl);
      // Course Factory stores the visual brief and slide text separately.
      // Keep the individual scene's teaching points ahead of the lesson-wide prompt.
      const lines = scene.purpose && Array.isArray(scene.onScreenText)
        ? scene.onScreenText.map((line) => stringValue(line)).filter(Boolean)
        : [];
      const sceneType = sceneTypeValue(
        scene.scene_type ?? scene.sceneType,
        scene.purpose,
        index,
        sourceScenes.length,
      );
      const equipmentDemo =
        sceneType === 'worked_example' &&
        scene.purpose === 'demonstration' &&
        scene.visualType === 'equipment-image';
      const section = equipmentDemo && Array.isArray(scene.sourceReferences)
        ? scene.sourceReferences
            .map((source) => stringValue(source))
            .filter((source) => source.startsWith('Authored section: '))
            .map((source) => source.slice('Authored section: '.length))
            .join('. ')
        : '';
      const shotSize = shotSizeValue(
        scene.shot_size ?? scene.shotSize ?? (section ? 'close-up' : undefined),
      );
      const visualFocus = section
        ? `${shotSize} worked example: ${input.title}. ${section}`
        : lines.join('. ');
      const action = stringValue(
        scene.action,
        stringValue(
          scene.visual_prompt ?? scene.visualPrompt,
          visualFocus ||
            stringValue(scene.visualDirection, stringValue(raw.visual_prompt ?? raw.visualPrompt, input.script)),
        ),
      );
      // Remotion displays the subject as the knowledge-check heading.
      const question =
        sceneType === 'knowledge_check' && scene.purpose === 'practice' ? lines[1] : undefined;
      const subject = stringValue(scene.subject, question || input.title);
      const environment = stringValue(
        scene.environment,
        stringValue(
          scene.visual_prompt ?? scene.visualPrompt ?? scene.visualDirection,
          stringValue(
            raw.visual_prompt,
            stringValue(raw.environment, 'professional real-world environment'),
          ),
        ),
      );
      const visualStyle = stringValue(
        scene.visual_style ?? scene.visualStyle,
        stringValue(
          raw.visual_style ?? raw.visualStyle,
          'branded educational motion graphics with licensed documentary footage',
        ),
      );
      const lighting = stringValue(
        scene.lighting,
        stringValue(raw.lighting, 'natural motivated lighting'),
      );
      const rawCharacterIds = scene.character_ids ?? scene.characterIds;
      const characterIds = Array.isArray(rawCharacterIds)
        ? rawCharacterIds.filter((id): id is string => typeof id === 'string')
        : characters.map((character) => character.id);

      const mediaSource = ['pexels', 'elevate-owned', 'elevate-motion'].includes(
        String(scene.media_source ?? scene.mediaSource),
      )
        ? ((scene.media_source ?? scene.mediaSource) as MediaScene['mediaSource'])
        : index < Math.ceil(sourceScenes.length * 0.6)
          ? 'pexels'
          : 'elevate-motion';
      const overlayTemplate = stringValue(
        scene.overlay_template ?? scene.overlayTemplate,
        'elevate-callout-v1',
      );
      const id = stringValue(scene.id, `scene-${index + 1}`);
      const contentHash = crypto
        .createHash('sha256')
        .update(
          JSON.stringify({ id, action, dialogue: scene.dialogue, mediaSource, overlayTemplate }),
        )
        .digest('hex');
      return {
        id,
        order: index + 1,
        durationSeconds: numberValue(
          scene.duration_seconds ?? scene.durationSeconds,
          defaultDuration,
          1,
          90,
        ),
        operation: operationValue(
          scene.operation,
          Boolean(referenceImageUrl),
          Boolean(sourceVideoUrl),
        ),
        subject,
        environment,
        action,
        visualStyle,
        shotSize,
        cameraMove: cameraValue(scene.camera_move ?? scene.cameraMove),
        lighting,
        dialogue: stringValue(scene.dialogue, stringValue(scene.narration)) || undefined,
        sound: stringValue(scene.sound) || undefined,
        transition: transitionValue(scene.transition),
        referenceImageUrl,
        sourceVideoUrl,
        characterIds,
        negativePrompt:
          stringValue(
            scene.negative_prompt ?? scene.negativePrompt,
            stringValue(raw.negative_prompt ?? raw.negativePrompt),
          ) || undefined,
        seed: Number.isFinite(Number(scene.seed)) ? Number(scene.seed) : undefined,
        resolvedProvider:
          stringValue(scene.resolved_provider ?? scene.resolvedProvider) || undefined,
        resolvedModel:
          stringValue(scene.resolved_model ?? scene.resolvedModel) || undefined,
        sourceProviderItemId:
          stringValue(scene.source_provider_item_id ?? scene.sourceProviderItemId) || undefined,
        sourceLicenseEvidenceUrl:
          stringValue(scene.source_license_evidence_url ?? scene.sourceLicenseEvidenceUrl) || undefined,
        procedurePhase:
          stringValue(scene.procedure_phase ?? scene.procedurePhase) || undefined,
        requiredVisualEvidence:
          stringValue(scene.required_visual_evidence ?? scene.requiredVisualEvidence, action) ||
          undefined,
        sceneType,
        memoryAnchor:
          stringValue(
            scene.memory_anchor ?? scene.memoryAnchor,
            stringValue((raw.teaching_model as Record<string, unknown> | undefined)?.memory_anchor),
          ) || undefined,
        teachingVisual: scene.teachingVisual as MediaScene['teachingVisual'],
        titleFontSize: typeof scene.titleFontSize === 'number' && Number.isFinite(scene.titleFontSize)
          ? scene.titleFontSize
          : undefined,
        physicalDemonstration: scene.physical_demonstration === true || scene.physicalDemonstration === true,
        mediaSource,
        overlayTemplate,
        contentHash: stringValue(scene.content_hash ?? scene.contentHash, contentHash),
        reviewStatus: ['approved', 'rejected'].includes(
          String(scene.review_status ?? scene.reviewStatus),
        )
          ? ((scene.review_status ?? scene.reviewStatus) as MediaScene['reviewStatus'])
          : 'draft',
      };
    },
  );

  const storyboardBase = {
    version: '1.0' as const,
    title: input.title,
    objective: input.objective || input.title,
    aspectRatio: (raw.aspect_ratio === '9:16' || raw.aspect_ratio === '1:1'
      ? raw.aspect_ratio
      : '16:9') as MediaStoryboard['aspectRatio'],
    width: numberValue(raw.width, 1280, 256, 1920),
    height: numberValue(raw.height, 704, 256, 1080),
    fps: numberValue(raw.fps, 24, 12, 60),
    characters,
    scenes,
  };

  return { ...storyboardBase, promptHash: promptHash(storyboardBase) };
}

export function scenePrompt(scene: MediaScene, characters: MediaCharacterReference[] = []): string {
  const refs = characters
    .filter((character) => scene.characterIds.includes(character.id))
    .map(
      (character) =>
        `${character.name || character.id}: ${character.appearancePrompt || 'preserve reference identity exactly'}`,
    )
    .join('; ');

  return [
    scene.visualStyle,
    `Subject: ${scene.subject}`,
    `Environment: ${scene.environment}`,
    `Action: ${scene.action}`,
    `Shot: ${scene.shotSize}`,
    `Camera: ${scene.cameraMove}`,
    `Lighting: ${scene.lighting}`,
    refs ? `Character continuity: ${refs}` : '',
    scene.dialogue ? `Dialogue: ${scene.dialogue}` : '',
    scene.sound ? `Sound: ${scene.sound}` : '',
    scene.procedurePhase ? `Instructional phase: ${scene.procedurePhase}` : '',
    scene.requiredVisualEvidence
      ? `The picture must visibly demonstrate: ${scene.requiredVisualEvidence}`
      : '',
    scene.negativePrompt ? `Avoid: ${scene.negativePrompt}` : '',
  ]
    .filter(Boolean)
    .join('. ');
}
