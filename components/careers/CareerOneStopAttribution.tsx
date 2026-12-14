/**
 * CareerOneStop attribution required by the Web API agreement:
 * the CareerOneStop logo must be displayed on all pages containing
 * CareerOneStop Web API tools, available to the public at no cost
 * and with no log-in requirements. The logo is the official asset from
 * careeronestop.org (Developers > Link to Us), vendored into the canonical root public assets used by the
 * production containers: careeronestop.org's CDN refuses hotlinked requests
 * (HTTP 403), so a hotlinked image never renders for real visitors.
 */
export default function CareerOneStopAttribution() {
  return (
    <div className="flex flex-wrap items-center gap-3 py-4">
      <a
        href="https://www.careeronestop.org"
        target="_blank"
        rel="noreferrer"
        aria-label="CareerOneStop"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/careeronestop-logo.png"
          alt="CareerOneStop"
          width={129}
          height={91}
          className="h-10 w-auto"
          loading="lazy"
        />
      </a>
      <p className="text-xs leading-5 text-slate-600">
        Career and job data tools powered in part by CareerOneStop, a service of the
        U.S. Department of Labor&apos;s Employment and Training Administration.
      </p>
    </div>
  );
}
