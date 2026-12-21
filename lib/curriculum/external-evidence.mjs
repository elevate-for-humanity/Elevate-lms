// Retain both staff-recorded history and independently approved uploads.
// Neither enrollment nor an unreviewed upload constitutes completion.
export function creditedExternalCourses(marked, reviewed, userId, programId) {
  const belongs = row => row.user_id === userId && row.program_id === programId &&
    row.external_course_id && row.completed_at;
  return new Set([
    ...marked.filter(belongs),
    ...reviewed.filter(row => belongs(row) && row.approved_at && row.approved_by && !row.rejection_reason),
  ].map(row => row.external_course_id));
}

export function certificatePath(value, userId, courseId) {
  if (!value || !userId || !courseId) return null;
  const prefix = 'external-course-certs/' + userId + '/' + courseId + '/';
  const marker = '/storage/v1/object/public/documents/';
  let path = value;
  if (!value.startsWith(prefix)) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || !url.pathname.startsWith(marker)) return null;
      path = url.pathname.slice(marker.length);
    } catch { return null; }
  }
  if (!path.startsWith(prefix) || !/^[a-zA-Z0-9_-]+\.(pdf|jpe?g|png|webp)$/i.test(path.slice(prefix.length))) return null;
  return path;
}
