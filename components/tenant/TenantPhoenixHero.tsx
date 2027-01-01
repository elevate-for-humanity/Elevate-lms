/* eslint-disable @next/next/no-img-element */
'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Opt-in WebGL hero treatment (`settings.heroTreatment === 'phoenix-3d'`).
 *
 * Renders Elizabeth's phoenix mark as a real three.js scene: the original
 * artwork, cut into body / left-wing / right-wing pieces (the pixels are the
 * original art — only cut, never redrawn), with the wings hinged at the
 * shoulders and flapping in 3D. The static logo renders first and stays as
 * the fallback: if WebGL is unavailable, three.js fails to load, or the
 * visitor prefers reduced motion beyond a single still frame, the original
 * mark simply remains. three.js is imported dynamically so no other tenant
 * page pays for it.
 *
 * Presentation law for this mark: the artwork was authored gold on pure
 * black, and the pieces' alpha is keyed from the max RGB channel — a key
 * that only composites correctly over black. Over a light page the canvas
 * lets the page colour flood every shadow feather and the mark reads
 * muddy grey-brown. So the stage is always presented on a black panel:
 * the mark is shown exactly as authored, never recoloured, never re-keyed.
 */

// Geometry of the cuts, in the original artwork's pixel space (793 x 892).
const CANVAS_W = 793;
const CANVAS_H = 892;
const PIECES = {
  body: { src: '/images/invicta/phoenix-body.png', crop: { x: 106, y: 182, w: 588, h: 692 } },
  left: { src: '/images/invicta/phoenix-wing-left.png', crop: { x: 17, y: 18, w: 304, h: 524 }, hinge: { x: 330, y: 350 } },
  right: { src: '/images/invicta/phoenix-wing-right.png', crop: { x: 484, y: 294, w: 293, h: 273 }, hinge: { x: 460, y: 375 } },
} as const;

type Piece = { src: string; crop: { x: number; y: number; w: number; h: number } };
type WingPiece = Piece & { hinge: { x: number; y: number } };

const WORLD_W = 4.6;
const WORLD_H = (WORLD_W * CANVAS_H) / CANVAS_W;

function worldX(px: number) {
  return (px / CANVAS_W - 0.5) * WORLD_W;
}
function worldY(py: number) {
  return (0.5 - py / CANVAS_H) * WORLD_H;
}

export function TenantPhoenixHero({ image, imageAlt, caption }: { image: string; imageAlt: string; caption?: string }) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;

    (async () => {
      try {
        const probe = document.createElement('canvas');
        if (!probe.getContext('webgl2') && !probe.getContext('webgl')) return;
        const THREE = await import('three');
        if (disposed) return;

        const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

        const fitCamera = () => {
          const width = wrap.clientWidth || 1;
          const height = wrap.clientHeight || 1;
          renderer.setSize(width, height, false);
          camera.aspect = width / height;
          const fitHeight = (WORLD_H * 1.05) / 2;
          const fitWidth = (WORLD_W * 1.05) / 2 / camera.aspect;
          camera.position.set(0, 0, Math.max(fitHeight, fitWidth) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
          camera.lookAt(0, 0, 0);
          camera.updateProjectionMatrix();
        };

        const loadPiece = (src: string) =>
          new Promise<InstanceType<typeof THREE.Texture>>((resolve, reject) => {
            new THREE.TextureLoader().load(src, (texture) => {
              texture.colorSpace = THREE.SRGBColorSpace;
              texture.anisotropy = 4;
              resolve(texture);
            }, undefined, reject);
          });

        const [bodyTex, leftTex, rightTex] = await Promise.all([
          loadPiece(PIECES.body.src),
          loadPiece(PIECES.left.src),
          loadPiece(PIECES.right.src),
        ]);
        if (disposed) return;

        const bird = new THREE.Group();
        scene.add(bird);

        const makePlane = (piece: Piece, texture: InstanceType<typeof THREE.Texture>) => {
          const geometry = new THREE.PlaneGeometry((piece.crop.w / CANVAS_W) * WORLD_W, (piece.crop.h / CANVAS_H) * WORLD_H);
          const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.03, side: THREE.DoubleSide, depthWrite: false });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.position.set(worldX(piece.crop.x + piece.crop.w / 2), worldY(piece.crop.y + piece.crop.h / 2), 0);
          return mesh;
        };

        const makeWing = (piece: WingPiece, texture: InstanceType<typeof THREE.Texture>, renderOrder: number) => {
          const pivot = new THREE.Group();
          pivot.position.set(worldX(piece.hinge.x), worldY(piece.hinge.y), 0);
          const mesh = makePlane(piece, texture);
          // Re-express the plane's centre relative to the shoulder hinge.
          mesh.position.x -= pivot.position.x;
          mesh.position.y -= pivot.position.y;
          mesh.renderOrder = renderOrder;
          pivot.add(mesh);
          return pivot;
        };

        const leftWing = makeWing(PIECES.left, leftTex, 1);
        const rightWing = makeWing(PIECES.right, rightTex, 1);
        const body = makePlane(PIECES.body, bodyTex);
        body.renderOrder = 2; // body in front: the shoulder seams tuck underneath it
        bird.add(leftWing, rightWing, body);

        fitCamera();
        const resizeObserver = new ResizeObserver(fitCamera);
        resizeObserver.observe(wrap);

        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        let raf = 0;
        let running = true;
        let firstFrame = true;
        const clock = new THREE.Clock();

        const render = () => {
          const t = clock.getElapsedTime();
          const flap = Math.sin(t * 2.3);
          const lift = Math.sin(t * 2.3 - 0.45);
          leftWing.rotation.y = flap * 0.52;
          rightWing.rotation.y = -flap * 0.52;
          leftWing.rotation.z = -lift * 0.19;
          rightWing.rotation.z = lift * 0.19;
          bird.position.y = Math.sin(t * 1.15) * 0.055;
          bird.rotation.z = Math.sin(t * 0.8) * 0.014;
          renderer.render(scene, camera);
          if (firstFrame) {
            firstFrame = false;
            setLive(true);
          }
          if (running && !reducedMotion) raf = requestAnimationFrame(render);
        };
        render();

        const visibilityObserver = new IntersectionObserver((entries) => {
          const visible = entries.some((entry) => entry.isIntersecting);
          if (visible && !running && !reducedMotion) {
            running = true;
            clock.getDelta();
            raf = requestAnimationFrame(render);
          } else if (!visible && running) {
            running = false;
            cancelAnimationFrame(raf);
          }
        }, { threshold: 0.05 });
        visibilityObserver.observe(wrap);

        cleanup = () => {
          running = false;
          cancelAnimationFrame(raf);
          visibilityObserver.disconnect();
          resizeObserver.disconnect();
          scene.traverse((object) => {
            const mesh = object as InstanceType<typeof THREE.Mesh>;
            if (mesh.geometry) mesh.geometry.dispose();
            const material = mesh.material as InstanceType<typeof THREE.MeshBasicMaterial> | undefined;
            if (material) {
              if (material.map) material.map.dispose();
              material.dispose();
            }
          });
          renderer.dispose();
        };
      } catch {
        // WebGL or asset failure: the static logo stays. Nothing to surface.
      }
    })();

    return () => {
      disposed = true;
      if (cleanup) cleanup();
    };
  }, []);

  return (
    <figure className="tenant-hero-media" data-phoenix-hero="webgl-3d">
      <div className="mx-auto w-full max-w-[560px] rounded-[2rem] bg-black p-5 shadow-2xl ring-1 ring-black/10 sm:p-7">
        <div ref={wrapRef} className="relative w-full" style={{ aspectRatio: `${CANVAS_W} / ${CANVAS_H}` }}>
          <img
            src={image}
            alt={imageAlt}
            draggable={false}
            className="absolute inset-0 h-full w-full object-contain transition-opacity duration-700"
            style={{ opacity: live ? 0 : 1 }}
          />
          <canvas
            ref={canvasRef}
            data-phoenix-canvas="true"
            aria-hidden="true"
            className="absolute inset-0 h-full w-full transition-opacity duration-700"
            style={{ opacity: live ? 1 : 0 }}
          />
        </div>
      </div>
      {caption ? <figcaption className="mt-6 text-center text-sm">{caption}</figcaption> : null}
    </figure>
  );
}
