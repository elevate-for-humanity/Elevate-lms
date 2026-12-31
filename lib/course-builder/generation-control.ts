import 'server-only';

// The canonical Course Builder generation control lives in
// lib/ultimate-course-builder/core/generation-control.ts — every other
// consumer imports that copy. This module is a re-export shim so the
// remaining import path (@/lib/course-builder/generation-control, used by
// the courses health route) resolves to the same single authority instead
// of a second, divergent copy of the reader.
export * from '@/lib/ultimate-course-builder/core/generation-control';
