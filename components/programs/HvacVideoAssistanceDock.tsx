'use client';

import { useEffect, useState } from 'react';

/** Publish the portal target only after React has hydrated its empty container. */
export function HvacVideoAssistanceDock() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // A native jump before hydration focuses the film section. The router's
    // initial history replacement can discard that jump's fragment.
    const film = document.getElementById('hvac-program-film');
    if (film && document.activeElement === film && !window.location.hash) {
      window.history.replaceState(window.history.state, '', '#hvac-program-film');
      film.scrollIntoView();
    }
    setReady(true);
  }, []);
  return (
    <div
      data-hvac-video-assistance={ready ? 'ready' : undefined}
      className="flex flex-wrap items-center justify-center gap-3 px-4 pb-4 empty:hidden"
    />
  );
}
