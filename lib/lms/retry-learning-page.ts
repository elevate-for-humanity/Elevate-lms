// A boundary reset can replay the same rejected server payload. Learner pages need
// a new request on the original URL so the server verifies the current session.
export function retryLearningPage(
  reset: () => void,
  location: Pick<Location, 'pathname' | 'reload'> = window.location,
): void {
  if (/^\/(?:workbooks|apprentice|lms\/(?:courses|dashboard))(?:\/|$)/.test(location.pathname)) {
    location.reload();
    return;
  }
  reset();
}
