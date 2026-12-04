import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
test('only HVAC video lessons use the video-first compact workspace', () => {
  const page = source('apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/page.tsx');
  const workspace = source('components/lms/LearningWorkspace.tsx');
  assert.match(page, /videoFirst=\{course\.id === HVAC_COURSE_ID && Boolean\(lesson\.video_url\)\}/);
  assert.match(page, /simpleControls=\{course\.id === HVAC_COURSE_ID\}/);
  assert.match(workspace, /filter\(panel => !videoFirst \|\| panel !== 'split'\)/);
  assert.match(workspace, /\{instructions\}/);
  assert.match(workspace, /\{preview\}/);
});
test('basic media keeps caption choice, a direct fullscreen fallback, and required activity handling', () => {
  const player = source('components/lms/InteractiveVideoPlayer.tsx');
  const css = source('components/lms/InteractiveVideoPlayer.module.css');
  assert.match(player, /showCaptions, setShowCaptions\] = useState\(false\)/);
  assert.match(player, /track\.mode = showCaptions \? 'showing' : 'disabled'/);
  assert.match(player, /controls=\{!simpleControls\}/);
  assert.match(player, /setExpandedPlayer\(true\)/);
  assert.match(player, /Transcript and notes/);
  assert.match(player, /blockingCheckpoint/);
  assert.match(css, /\[data-expanded-player='true'\]/);
  assert.match(css, /height: 100dvh/);
});
