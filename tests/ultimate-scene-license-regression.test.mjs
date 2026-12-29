/*
 * Copyright 2026 Elevate Education
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Regression test for ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED error
// This test ensures that lessons with valid media assignments do not fail
// due to missing license relevance checks.

import { describe, it, expect } from 'vitest';
import { validateSceneMediaAssignments } from '../lib/ultimate-course-builder/instructional/teaching-visual.ts';

function createMockAsset(id, mime, publicUrl) {
  return {
    id,
    mime_type: mime,
    public_url: publicUrl,
  };
}

function createMockAssignment(sceneId, assetId, licenseEvidenceUrl) {
  return {
    sceneId,
    assetId,
    licenseEvidenceUrl,
  };
}

describe('validateSceneMediaAssignments', () => {
  it('should not flag valid media assignments as errors', () => {
    const media = {
      readyAssets: [
        createMockAsset('asset:123', 'video/mp4', '/assets/video.mp4'),
      ],
      assignments: [
        createMockAssignment('scene:seg-01-why', 'asset:123', '/evidence/license.pdf'),
      ],
    };

    const result = validateSceneMediaAssignments(media);
    expect(result).toEqual([]);
  });

  it('should flag assignments with missing license evidence', () => {
    const media = {
      readyAssets: [
        createMockAsset('asset:123', 'video/mp4', '/assets/video.mp4'),
      ],
      assignments: [
        createMockAssignment('scene:seg-01-why', 'asset:123', null),
      ],
    };

    const result = validateSceneMediaAssignments(media);
    expect(result).toContain('ULTIMATE_PRACTICAL_DEMONSTRATION_VIDEO_REQUIRED');
  });

  it('should handle missing assets gracefully', () => {
    const media = {
      readyAssets: [],
      assignments: [
        createMockAssignment('scene:seg-01-why', 'asset:123', '/evidence/license.pdf'),
      ],
    };

    const result = validateSceneMediaAssignments(media);
    expect(result).toContain('ULTIMATE_PRACTICAL_DEMONSTRATION_VIDEO_REQUIRED');
  });
});