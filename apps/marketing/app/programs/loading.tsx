export default function Loading() {
  // Dec 7, 2026: this was a bare spinner, so a slow or unknown program URL
  // rendered as a spinner between the header and footer with no text at
  // all. Render a real skeleton with a status line instead.
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-12 sm:px-6" role="status" aria-label="Loading programs">
      <div className="h-4 w-40 animate-pulse rounded bg-slate-200" />
      <div className="mt-4 h-10 w-2/3 animate-pulse rounded bg-slate-200" />
      <div className="mt-3 h-5 w-1/2 animate-pulse rounded bg-slate-100" />
      <p className="mt-6 text-sm font-semibold text-slate-600">Loading programs…</p>
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="aspect-[4/3] animate-pulse bg-slate-100" />
            <div className="space-y-3 p-5">
              <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
              <div className="h-5 w-4/5 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
