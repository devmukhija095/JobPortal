import { useEffect, useRef, useState } from 'react';
import {
  APPLYPILOT_ARC_D,
  APPLYPILOT_CHEVRON_D,
  APPLYPILOT_MARK_CX,
  APPLYPILOT_MARK_CY,
  APPLYPILOT_MARK_R,
  APPLYPILOT_STACK_VIEW_H,
  APPLYPILOT_STACK_VIEW_W,
} from './BrandMark';

type Vec3Tuple = [number, number, number];
type ScreenPt = [number, number, number];

interface SplashScreenProps {
  mode: 'login' | 'app';
  message?: string;
  beatMs?: number;
  ready?: boolean;
  onComplete: () => void;
}

const LETTERS = ['A', 'P', 'P', 'L', 'Y', 'P', 'I', 'L', 'O', 'T'] as const;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

function seg(t: number, a: number, b: number): number {
  return clamp01((t - a) / (b - a));
}

function smooth(a: number, b: number, x: number): number {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
}

function easeOut(u: number): number {
  return 1 - Math.pow(1 - u, 3);
}

function easeInOut(u: number): number {
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

function sub3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm3(v: Vec3Tuple): Vec3Tuple {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sampleSvgPath(pathD: string, count: number): Array<[number, number]> {
  if (typeof document !== 'undefined') {
    try {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.style.position = 'fixed';
      svg.style.opacity = '0';
      svg.style.pointerEvents = 'none';
      svg.style.width = '0px';
      svg.style.height = '0px';
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', pathD);
      svg.appendChild(p);
      document.body.appendChild(svg);
      const total = typeof p.getTotalLength === 'function' ? p.getTotalLength() : 0;
      if (total > 0) {
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < count; i++) {
          const q = p.getPointAtLength((total * i) / (count - 1));
          pts.push([q.x, q.y]);
        }
        svg.remove();
        return pts;
      }
      svg.remove();
    } catch {
      // Fallback below
    }
  }
  return [];
}

export function SplashScreen({
  mode,
  message = 'Initializing ApplyPilot workspace…',
  beatMs = 3100,
  ready = true,
  onComplete,
}: SplashScreenProps) {
  const [waitingForReady, setWaitingForReady] = useState(false);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const groundRef = useRef<HTMLDivElement | null>(null);
  const voidRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lockupRef = useRef<SVGSVGElement | null>(null);
  const spMarkRef = useRef<SVGGElement | null>(null);
  const wordmarkRef = useRef<SVGTextElement | null>(null);

  const readyRef = useRef(ready);
  readyRef.current = ready;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const dismissFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const overlay = overlayRef.current;
    const ground = groundRef.current;
    const voidEl = voidRef.current;
    const canvas = canvasRef.current;
    const lockup = lockupRef.current;
    const spMark = spMarkRef.current;
    const wordmark = wordmarkRef.current;
    if (!overlay || !ground || !voidEl || !canvas || !lockup || !spMark || !wordmark) return;

    const letters = Array.from(overlay.querySelectorAll<SVGTSpanElement>('.sp-letter'));
    const chevronPts = sampleSvgPath(APPLYPILOT_CHEVRON_D, 96);
    const arcPts = sampleSvgPath(APPLYPILOT_ARC_D, 40);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animDurSec = reduced ? 1.0 : Math.max(2.0, beatMs / 1000);

    let beatDone = false;
    let dismissed = false;
    let destroyed = false;
    let elapsedSec = 0;
    let rafId = 0;
    let hiddenTargetEl: HTMLElement | null = null;
    const timerIds: Array<ReturnType<typeof setTimeout>> = [];
    const activeAnims: Animation[] = [];

    let cachedW = 0;
    let cachedH = 0;
    const syncDims = () => {
      const r = overlay.getBoundingClientRect();
      cachedW = Math.max(1, r.width);
      cachedH = Math.max(1, r.height);
    };
    syncDims();

    const finishAndEmit = () => {
      if (destroyed) return;
      onCompleteRef.current();
    };

    const drawSpacetimeFrame = (t: number, totalDur: number) => {
      const W = cachedW;
      const H = cachedH;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pw = Math.round(W * dpr);
      const ph = Math.round(H * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      // Layout lockup size & matching 3D camera distance (Graviton 128x80 geometry)
      const GS = 0.4;
      const MARK_Y = 1.0;
      const DEPTH = 1.5;
      const gvW = Math.min(H * 0.4, W * 0.58, 320);
      const targetGPx = (APPLYPILOT_MARK_R / APPLYPILOT_STACK_VIEW_W) * gvW;
      const fovRad = (35 * Math.PI) / 180;
      const tanHalf = Math.tan(fovRad / 2);
      const f = H / 2 / tanHalf;
      const camZ = Math.max(6.2, (GS * f) / targetGPx);

      const yOff = 0.12 * camZ * tanHalf;
      const CAM_A: Vec3Tuple = [0, 6.0, 11.2];
      const LOOK_A: Vec3Tuple = [0, -0.9, 0];
      const CAM_B: Vec3Tuple = [0, MARK_Y - yOff, camZ];
      const LOOK_B: Vec3Tuple = [0, MARK_Y - yOff, 0];

      const s = totalDur / 3.45;
      const T_IMP = 1.15 * s;
      const T_SWAP = 2.62 * s;

      const uc = easeInOut(seg(t, 1.25 * s, 2.55 * s));
      const camPos: Vec3Tuple = [
        lerp(CAM_A[0], CAM_B[0], uc),
        lerp(CAM_A[1], CAM_B[1], uc),
        lerp(CAM_A[2], CAM_B[2], uc),
      ];
      const lookPos: Vec3Tuple = [
        lerp(LOOK_A[0], LOOK_B[0], uc),
        lerp(LOOK_A[1], LOOK_B[1], uc),
        lerp(LOOK_A[2], LOOK_B[2], uc),
      ];

      const fwd = norm3(sub3(lookPos, camPos));
      const right = norm3(cross3(fwd, [0, 1, 0]));
      const up = cross3(right, fwd);

      const project = (pt: Vec3Tuple): ScreenPt | null => {
        const d = sub3(pt, camPos);
        const x = dot3(d, right);
        const y = dot3(d, up);
        const z = dot3(d, fwd);
        if (z <= 0.15) return null;
        return [W / 2 + (x / z) * f, H / 2 - (y / z) * f, z];
      };

      const uReveal = 15 * easeOut(seg(t, 0, 1.35 * s));
      const uf = seg(t, 0.12 * s, T_IMP);
      let uDepth: number;
      if (t <= T_IMP) {
        uDepth = DEPTH * Math.pow(uf, 1.8);
      } else {
        uDepth = DEPTH * (1 + 0.25 * Math.sin(Math.PI * seg(t, T_IMP, T_IMP + 0.4 * s)));
        uDepth *= 1 - easeInOut(seg(t, 1.75 * s, 2.9 * s));
      }
      const uWaveT = t > T_IMP ? (t - T_IMP) / s : -1;
      const uOpacity = 1 - 0.65 * smooth(2.2 * s, 3.1 * s, t);

      const gridY = (x: number, z: number): [number, number] => {
        const r = Math.hypot(x, z);
        let y = -uDepth * Math.exp(-(r * r) / (2 * 1.05 * 1.05));
        if (uWaveT > 0) {
          const behind = uWaveT * 5.0 - r;
          if (behind > 0) {
            y +=
              0.36 *
              Math.sin(behind * 3.5) *
              Math.exp(-0.18 * r) *
              Math.exp(-0.98 * uWaveT) *
              smooth(0, 0.45, behind);
          }
        }
        const reveal = 1 - smooth(uReveal - 2.5, uReveal, r);
        const fog = 1 - smooth(3.2, 10.5, r);
        const core = 1 - smooth(0, 2.6, r);
        const alpha =
          reveal *
          fog *
          (0.24 + 0.62 * core) *
          (1 + 0.85 * Math.min(1.5, Math.max(0, -y))) *
          uOpacity;
        return [y, alpha];
      };

      // 1. Curved 3D Spacetime Grid deformed by ball mass & expanding waves
      ctx.lineWidth = 1;
      const EXT = 9.6;
      const STEP = 0.6;
      const SEG = 32;
      for (let line = -EXT; line <= EXT + 0.01; line += STEP) {
        for (let axis = 0; axis < 2; axis++) {
          for (let k = 0; k < SEG; k++) {
            const a = -EXT + (2 * EXT * k) / SEG;
            const b = -EXT + (2 * EXT * (k + 1)) / SEG;
            const x1 = axis === 0 ? a : line;
            const z1 = axis === 0 ? line : a;
            const x2 = axis === 0 ? b : line;
            const z2 = axis === 0 ? line : b;
            const [y1, al1] = gridY(x1, z1);
            const [y2, al2] = gridY(x2, z2);
            const avgA = (al1 + al2) * 0.5;
            if (avgA < 0.015) continue;
            const p1 = project([x1, y1, z1]);
            const p2 = project([x2, y2, z2]);
            if (!p1 || !p2) continue;
            ctx.strokeStyle = `rgba(133, 178, 249, ${avgA.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(p1[0], p1[1]);
            ctx.lineTo(p2[0], p2[1]);
            ctx.stroke();
          }
        }
      }

      const drawGlow = (pt3: Vec3Tuple, radPx: number, opacity: number) => {
        if (opacity <= 0.01) return;
        const p = project(pt3);
        if (!p) return;
        const r = radPx * (9.0 / p[2]);
        const g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
        g.addColorStop(0, `rgba(255,255,255,${opacity.toFixed(3)})`);
        g.addColorStop(0.22, `rgba(225,235,255,${(opacity * 0.88).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(133,178,249,${(opacity * 0.36).toFixed(3)})`);
        g.addColorStop(1, 'rgba(133,178,249,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p[0], p[1], r, 0, Math.PI * 2);
        ctx.fill();
      };

      // 2. Single glowing ball drop -> single luminous impact flash + wave crest ring
      const massY = lerp(4.2, -DEPTH, uf * uf) + 0.05;
      drawGlow([0, massY, 0], 34 + 14 * uf, t <= T_IMP ? smooth(0.08 * s, 0.32 * s, t) : 0);

      if (t > T_IMP) {
        const ufl = seg(t, T_IMP, T_IMP + 0.65 * s);
        drawGlow([0, -DEPTH, 0], 38 + 195 * easeOut(ufl), Math.pow(1 - ufl, 2));

        // Crisp expanding wave crest highlight circle rippling across the surface
        const waveR = uWaveT * 5.0;
        const waveAlpha = clamp01((1 - seg(t, T_IMP, T_IMP + 1.45 * s)) * 0.55);
        if (waveAlpha > 0.02 && waveR > 0.15) {
          const ringPts: ScreenPt[] = [];
          const RING_STEPS = 48;
          for (let i = 0; i <= RING_STEPS; i++) {
            const ang = (i / RING_STEPS) * Math.PI * 2;
            const rx = Math.cos(ang) * waveR;
            const rz = Math.sin(ang) * waveR;
            const [ry] = gridY(rx, rz);
            const sp = project([rx, ry + 0.02, rz]);
            if (sp) ringPts.push(sp);
          }
          if (ringPts.length > 2) {
            ctx.strokeStyle = `rgba(165, 206, 255, ${waveAlpha.toFixed(3)})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(ringPts[0]![0], ringPts[0]![1]);
            for (let i = 1; i < ringPts.length; i++) {
              ctx.lineTo(ringPts[i]![0], ringPts[i]![1]);
            }
            ctx.stroke();
          }
        }
      }

      // 3. Rising 3D Architectural "A" Emblem along centerline
      const drawP = easeInOut(seg(t, 1.25 * s, 2.32 * s));
      const riseY = lerp(-DEPTH, MARK_Y, easeOut(seg(t, 1.2 * s, 2.45 * s)));
      const sw = seg(t, T_SWAP, T_SWAP + 0.16 * s);
      const coreAlpha = 1 - sw;
      const haloAlpha = 0.42 * (1 - smooth(2.3 * s, 2.75 * s, t));

      const drawStrokeSegment = (
        pts2D: Array<[number, number]>,
        progress: number,
        strokeColor: string,
        lineWidth: number,
      ): [number, number] | null => {
        if (pts2D.length < 2 || progress <= 0.01) return null;
        const maxIdx = Math.min(pts2D.length - 1, Math.floor(progress * (pts2D.length - 1)));
        if (maxIdx < 1) return null;
        const pts3: ScreenPt[] = [];
        for (let i = 0; i <= maxIdx; i++) {
          const pt2 = pts2D[i]!;
          const sp = project([
            ((pt2[0] - APPLYPILOT_MARK_CX) / APPLYPILOT_MARK_R) * GS,
            (-(pt2[1] - APPLYPILOT_MARK_CY) / APPLYPILOT_MARK_R) * GS + riseY,
            0,
          ]);
          if (sp) pts3.push(sp);
        }
        if (pts3.length > 1) {
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = lineWidth;
          ctx.beginPath();
          ctx.moveTo(pts3[0]![0], pts3[0]![1]);
          for (let i = 1; i < pts3.length; i++) {
            ctx.lineTo(pts3[i]![0], pts3[i]![1]);
          }
          ctx.stroke();
        }
        return pts2D[maxIdx] ?? null;
      };

      if (coreAlpha > 0.01 || haloAlpha > 0.01) {
        const chevP = clamp01(drawP / 0.72);
        const arcP = clamp01((drawP - 0.68) / 0.32);

        if (haloAlpha > 0.01) {
          drawStrokeSegment(
            chevronPts,
            chevP,
            `rgba(133, 178, 249, ${haloAlpha.toFixed(3)})`,
            Math.max(6, targetGPx * 0.24),
          );
          drawStrokeSegment(
            arcPts,
            arcP,
            `rgba(133, 178, 249, ${haloAlpha.toFixed(3)})`,
            Math.max(5.5, targetGPx * 0.22),
          );
        }

        let activeTip: [number, number] | null = null;
        if (coreAlpha > 0.01) {
          const cTip = drawStrokeSegment(
            chevronPts,
            chevP,
            `rgba(255, 255, 255, ${coreAlpha.toFixed(3)})`,
            Math.max(2.5, (3.1 / APPLYPILOT_MARK_R) * targetGPx),
          );
          const aTip = drawStrokeSegment(
            arcPts,
            arcP,
            `rgba(133, 178, 249, ${coreAlpha.toFixed(3)})`,
            Math.max(2.2, (2.7 / APPLYPILOT_MARK_R) * targetGPx),
          );
          activeTip = arcP > 0.01 ? aTip : cTip;
        }

        if (activeTip) {
          const headAlpha =
            drawP > 0 && drawP < 1 ? 1 : drawP >= 1 ? 1 - seg(t, 2.3 * s, 2.5 * s) : 0;
          drawGlow(
            [
              ((activeTip[0] - APPLYPILOT_MARK_CX) / APPLYPILOT_MARK_R) * GS,
              (-(activeTip[1] - APPLYPILOT_MARK_CY) / APPLYPILOT_MARK_R) * GS + riseY,
              0,
            ],
            22,
            headAlpha,
          );
        }
      }

      // 4. Zero-dip SVG Lockup aligned directly onto projected 3D mark center
      lockup.style.width = `${gvW}px`;
      lockup.style.height = `${(gvW * APPLYPILOT_STACK_VIEW_H) / APPLYPILOT_STACK_VIEW_W}px`;
      lockup.style.left = `${W * 0.5 - gvW * (APPLYPILOT_MARK_CX / APPLYPILOT_STACK_VIEW_W)}px`;
      lockup.style.top = `${H * 0.44 - gvW * (APPLYPILOT_MARK_CY / APPLYPILOT_STACK_VIEW_W)}px`;
      spMark.style.opacity = String(sw);

      letters.forEach((l, i) => {
        const u = easeOut(seg(t, (2.56 + i * 0.038) * s, (2.94 + i * 0.038) * s));
        l.style.opacity = String(u);
        l.setAttribute('dy', ((1 - u) * 3.5).toFixed(2));
      });
    };

    const dismissSplash = () => {
      if (dismissed || destroyed) return;
      dismissed = true;
      setWaitingForReady(false);

      const EASE = 'cubic-bezier(.65, 0, .35, 1)';

      activeAnims.push(
        voidEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 280, fill: 'forwards' }),
      );
      activeAnims.push(
        canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' }),
      );

      if (modeRef.current === 'login') {
        const panelEl = document.querySelector<HTMLElement>('[data-login-panel]');
        const logoEl = document.querySelector<HTMLElement>('[data-login-logo]');
        if (!panelEl || !logoEl) {
          const fadeOut = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 280,
            fill: 'forwards',
          });
          activeAnims.push(fadeOut);
          fadeOut.onfinish = () => finishAndEmit();
          return;
        }

        const panelRect = panelEl.getBoundingClientRect();
        const targetRect = logoEl.getBoundingClientRect();
        const srcRect = lockup.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        const top = Math.max(0, panelRect.top);
        const left = Math.max(0, panelRect.left);
        const right = Math.max(0, vw - panelRect.right);
        const bottom = Math.max(0, vh - panelRect.bottom);
        const DUR = 720;

        activeAnims.push(
          ground.animate(
            [
              { clipPath: 'inset(0px 0px 0px 0px)' },
              { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)` },
            ],
            { duration: DUR, easing: EASE, fill: 'forwards' },
          ),
        );

        if (srcRect.width > 0 && targetRect.width > 0) {
          hiddenTargetEl = logoEl;
          logoEl.style.opacity = '0';
          lockup.style.transformOrigin = '0 0';
          const flight = lockup.animate(
            [
              { transform: 'translate(0px, 0px) scale(1)' },
              {
                transform: `translate(${targetRect.left - srcRect.left}px, ${targetRect.top - srcRect.top}px) scale(${targetRect.width / srcRect.width})`,
              },
            ],
            { duration: DUR, easing: EASE, fill: 'forwards' },
          );
          activeAnims.push(flight);
          flight.onfinish = () => {
            logoEl.style.opacity = '1';
            hiddenTargetEl = null;
            finishAndEmit();
          };
        } else {
          timerIds.push(setTimeout(() => finishAndEmit(), DUR));
        }
        return;
      }

      // mode === 'app' (Logged-In Refresh / Post-Sign-In):
      // Mark fades, APPLYPILOT turns #204887 navy blue and glides directly to top-left header wordmark!
      const headerTarget =
        document.querySelector<HTMLElement>('[data-app-header-wordmark]') ||
        document.querySelector<HTMLElement>('[data-app-header-logo]');
      const DUR = 680;

      activeAnims.push(
        ground.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 460,
          easing: 'ease-out',
          fill: 'forwards',
        }),
      );
      activeAnims.push(
        spMark.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 240,
          easing: 'ease-out',
          fill: 'forwards',
        }),
      );
      letters.forEach((l) => {
        activeAnims.push(
          l.animate([{ fill: '#ffffff' }, { fill: '#204887' }], {
            duration: 360,
            easing: 'ease-out',
            fill: 'forwards',
          }),
        );
      });

      if (headerTarget) {
        const headerRect = headerTarget.getBoundingClientRect();
        const wordRect = wordmark.getBoundingClientRect();
        const svgBox = lockup.getBoundingClientRect();

        if (headerRect.width > 0 && wordRect.width > 0) {
          hiddenTargetEl = headerTarget;
          headerTarget.style.opacity = '0';

          const ox = wordRect.left - svgBox.left;
          const oy = wordRect.top - svgBox.top;
          lockup.style.transformBox = 'border-box';
          lockup.style.transformOrigin = `${ox}px ${oy}px`;

          const flight = lockup.animate(
            [
              { transform: 'translate(0px, 0px) scale(1, 1)' },
              {
                transform: `translate(${headerRect.left - wordRect.left}px, ${headerRect.top - wordRect.top}px) scale(${headerRect.width / wordRect.width}, ${headerRect.height / wordRect.height})`,
              },
            ],
            { duration: DUR, easing: EASE, fill: 'forwards' },
          );
          activeAnims.push(flight);
        }
      }

      timerIds.push(
        setTimeout(() => {
          if (hiddenTargetEl) {
            hiddenTargetEl.style.opacity = '1';
            hiddenTargetEl = null;
          }
          const ovFade = overlay.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 160,
            fill: 'forwards',
          });
          activeAnims.push(ovFade);
          ovFade.onfinish = () => finishAndEmit();
        }, DUR - 70),
      );
    };

    dismissFnRef.current = dismissSplash;

    const onResize = () => {
      syncDims();
      if (!beatDone && !destroyed) {
        drawSpacetimeFrame(elapsedSec, animDurSec);
      }
    };
    window.addEventListener('resize', onResize, { passive: true });

    let lastNow = performance.now();
    const tick = (now: number) => {
      if (destroyed || dismissed) return;
      const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      elapsedSec += dt;
      drawSpacetimeFrame(Math.min(elapsedSec, animDurSec), animDurSec);

      if (elapsedSec < animDurSec) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      beatDone = true;
      if (!readyRef.current) {
        setWaitingForReady(true);
        timerIds.push(
          setTimeout(() => {
            if (!dismissed && !destroyed) dismissSplash();
          }, 1150),
        );
      } else {
        dismissSplash();
      }
    };

    rafId = requestAnimationFrame(tick);

    const readyCheck = setInterval(() => {
      if (beatDone && readyRef.current && !dismissed && !destroyed) {
        clearInterval(readyCheck);
        dismissSplash();
      }
    }, 55);

    return () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      clearInterval(readyCheck);
      timerIds.forEach(clearTimeout);
      activeAnims.forEach((a) => {
        try {
          a.cancel();
        } catch {
          // ignore
        }
      });
      if (hiddenTargetEl) hiddenTargetEl.style.opacity = '1';
      window.removeEventListener('resize', onResize);
    };
  }, [beatMs]);

  return (
    <div
      ref={overlayRef}
      onClick={() => dismissFnRef.current?.()}
      title="Click anywhere to skip"
      className="fixed inset-0 z-50 cursor-pointer overflow-hidden select-none"
      style={{ willChange: 'opacity' }}
    >
      <div
        ref={groundRef}
        className="absolute inset-0 bg-[#183462]"
        style={{ willChange: 'clip-path, opacity' }}
      />
      <div
        ref={voidRef}
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 46%, rgba(133, 178, 249, 0.16), transparent 46%), radial-gradient(ellipse 110% 85% at 50% 46%, transparent 45%, rgba(8, 17, 38, 0.6) 100%), radial-gradient(ellipse 120% 95% at 50% 44%, #0d1b3a 0%, #070f24 70%, #050a1a 100%)',
        }}
      />

      {/* Full-Screen 3D Ball-Drop Gravity Well + Expanding Concentric Wave Grid + Rising A */}
      <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />

      {/* Zero-dip Vector Lockup aligned to the 3D A */}
      <svg
        ref={lockupRef}
        viewBox="0 0 128 80"
        className="pointer-events-none absolute overflow-visible"
        style={{ left: '50%', top: '44%' }}
      >
        <g ref={spMarkRef} style={{ opacity: 0 }}>
          <path
            d={APPLYPILOT_CHEVRON_D}
            stroke="#ffffff"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <path
            d={APPLYPILOT_ARC_D}
            stroke="#85b2f9"
            strokeWidth="2.7"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="64" cy="11.5" r="2.1" fill="#ffffff" />
        </g>
        <text
          ref={wordmarkRef}
          x="64"
          y="70"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="9.4"
          fontWeight="600"
          letterSpacing="2.9"
          fontFamily="system-ui, -apple-system, 'Segoe UI', Roboto, Inter, sans-serif"
        >
          {LETTERS.map((ch, idx) => (
            <tspan key={`${ch}-${idx}`} className="sp-letter" style={{ opacity: 0 }}>
              {ch}
            </tspan>
          ))}
        </text>
      </svg>

      {waitingForReady && (
        <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 text-xs tracking-wide text-blue-200/85">
          {message}
        </div>
      )}
    </div>
  );
}
