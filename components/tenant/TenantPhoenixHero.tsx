/* eslint-disable @next/next/no-img-element */

/**
 * Phoenix hero (`settings.heroTreatment === 'phoenix-3d'` routes here).
 *
 * Presentation law for this mark: Elizabeth's phoenix is presented WHOLE,
 * exactly as authored — gold on pure black, the artwork byte-untouched.
 * The logo is never cut, hinged, re-rendered, recoloured, or re-keyed.
 *
 * History: this component previously crossfaded the static mark to a
 * WebGL scene that cut the artwork into body / left-wing / right-wing
 * pieces and flapped them in 3D. The re-composited render foreshortened
 * the right wing and opened a dark notch at the neck/shoulder seam, so
 * the served logo read as missing part of its wing (owner verdict,
 * 2027-01-01: "Logo missing wing"). The WebGL treatment was removed at
 * the source; the hero now presents the original mark itself, on the
 * black stage the artwork was authored for.
 */

// Geometry of the original artwork (793 x 892).
const CANVAS_W = 793;
const CANVAS_H = 892;

export function TenantPhoenixHero({ image, imageAlt, caption }: { image: string; imageAlt: string; caption?: string }) {
  return (
    <figure className="tenant-hero-media" data-phoenix-hero="static-mark">
      <div className="mx-auto w-full max-w-[560px] rounded-[2rem] bg-black p-5 shadow-2xl ring-1 ring-black/10 sm:p-7">
        <div className="relative w-full" style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}>
          <img
            src={image}
            alt={imageAlt}
            draggable={false}
            className="absolute inset-0 h-full w-full object-contain"
          />
        </div>
      </div>
      {caption ? <figcaption className="mt-6 text-center text-sm">{caption}</figcaption> : null}
    </figure>
  );
}
