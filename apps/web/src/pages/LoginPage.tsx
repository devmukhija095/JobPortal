import { ArrowRight, CheckCircle2, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, setStoredSession } from '../api/client';
import { ApplyPilotStackLockup, BrandLockup, BrandMark } from '../components/BrandMark';
import type { AuthSession } from '../types';

interface LoginPageProps {
  onAuthenticated: (session: AuthSession) => void;
}

type Vec3 = [number, number, number];
type ScreenPt = [number, number, number];

const CRYSTAL_VERTS: Vec3[] = [
  [0, 0.88, 0],
  [0, -0.88, 0],
  [0.64, 0.08, 0],
  [-0.64, 0.08, 0],
  [0, 0.08, 0.64],
  [0, 0.08, -0.64],
];

const CRYSTAL_TRIS: Array<[number, number, number]> = [
  [0, 4, 2],
  [0, 2, 5],
  [0, 5, 3],
  [0, 3, 4],
  [1, 2, 4],
  [1, 5, 2],
  [1, 3, 5],
  [1, 4, 3],
];

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function rotY(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c - p[2] * s, p[1], p[0] * s + p[2] * c];
}

function rotX(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
}

function rotZ(p: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]];
}

function drawCrystalGyroAssembly(
  ctx: CanvasRenderingContext2D,
  proj: (pt: Vec3) => ScreenPt | null,
  opts: {
    cx: number;
    cy: number;
    cz: number;
    now: number;
    yaw: number;
    pitch: number;
    scale: number;
    opacity: number;
    lightNorm: Vec3;
  },
) {
  const { cx, cy, cz, now, yaw, pitch, scale, opacity, lightNorm } = opts;
  if (opacity <= 0.01) return;

  const worldVert = (v: Vec3): Vec3 => {
    let p: Vec3 = [v[0] * scale, v[1] * scale, v[2] * scale];
    p = rotY(p, yaw);
    p = rotX(p, pitch);
    return [p[0] + cx, p[1] + cy, p[2] + cz];
  };

  const renderRing = (
    radius: number,
    tiltX: number,
    tiltZ: number,
    spin: number,
    col: string,
    width: number,
    beadColor: string | null,
    backHalf: boolean,
  ) => {
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    const pts: Array<{ sp: ScreenPt; p: Vec3 }> = [];
    const N = 72;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      let p: Vec3 = [Math.cos(a) * radius * scale, 0, Math.sin(a) * radius * scale];
      p = rotY(p, spin);
      p = rotX(p, tiltX);
      p = rotZ(p, tiltZ);
      p = [p[0] + cx, p[1] + cy, p[2] + cz];
      const sp = proj(p);
      if (sp) pts.push({ sp, p });
    }
    const cSp = proj([cx, cy, cz]);
    const cDepth = cSp ? cSp[2] : 99;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1]!;
      const curr = pts[i]!;
      const isBack = curr.sp[2] > cDepth;
      if (isBack !== backHalf) continue;
      ctx.beginPath();
      ctx.moveTo(prev.sp[0], prev.sp[1]);
      ctx.lineTo(curr.sp[0], curr.sp[1]);
      ctx.stroke();
    }
    if (!backHalf && beadColor) {
      const a = spin * 1.4;
      let bp: Vec3 = [Math.cos(a) * radius * scale, 0, Math.sin(a) * radius * scale];
      bp = rotY(bp, spin);
      bp = rotX(bp, tiltX);
      bp = rotZ(bp, tiltZ);
      const bsp = proj([bp[0] + cx, bp[1] + cy, bp[2] + cz]);
      if (bsp) {
        const s = Math.min(1.2, scale);
        ctx.fillStyle = beadColor;
        ctx.beginPath();
        ctx.arc(bsp[0], bsp[1], 3.4 * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.arc(bsp[0], bsp[1], 7 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  const spin1 = now * 0.00055;
  const spin2 = -now * 0.00072;
  const spin3 = now * 0.00038;

  // Back halves of 3 intersecting 3D aerospace rings
  renderRing(1.18, 1.05 + pitch * 0.35, 0.25, spin1, 'rgba(133, 178, 249, 0.28)', 1.2, null, true);
  renderRing(1.36, -0.78 + pitch * 0.25, -0.45, spin2, 'rgba(255, 255, 255, 0.22)', 1.0, null, true);
  renderRing(1.52, 0.32 + pitch * 0.2, 0.72, spin3, 'rgba(52, 211, 153, 0.22)', 1.0, null, true);

  interface ProjectedFace {
    s: [ScreenPt, ScreenPt, ScreenPt];
    ndotl: number;
    spec: number;
    avgZ: number;
    facingFront: boolean;
  }

  const faces: ProjectedFace[] = [];
  for (const [i0, i1, i2] of CRYSTAL_TRIS) {
    const w0 = worldVert(CRYSTAL_VERTS[i0]!);
    const w1 = worldVert(CRYSTAL_VERTS[i1]!);
    const w2 = worldVert(CRYSTAL_VERTS[i2]!);
    const s0 = proj(w0);
    const s1 = proj(w1);
    const s2 = proj(w2);
    if (!s0 || !s1 || !s2) continue;
    const n = norm3(cross3(sub3(w1, w0), sub3(w2, w0)));
    const ndotl = Math.max(0.15, dot3(n, lightNorm));
    const halfVec = norm3([lightNorm[0], lightNorm[1], lightNorm[2] + 1]);
    const spec = Math.pow(Math.max(0, dot3(n, halfVec)), 18);
    const avgZ = (s0[2] + s1[2] + s2[2]) / 3;
    const facingFront =
      cross3(sub3([s1[0], s1[1], 0], [s0[0], s0[1], 0]), sub3([s2[0], s2[1], 0], [s0[0], s0[1], 0]))[2] < 0;
    faces.push({ s: [s0, s1, s2], ndotl, spec, avgZ, facingFront });
  }
  faces.sort((a, b) => b.avgZ - a.avgZ);

  const paintFace = (fc: ProjectedFace, alphaMult: number) => {
    ctx.save();
    ctx.globalAlpha = opacity * alphaMult;
    const r = Math.min(255, Math.round(28 + 100 * fc.ndotl + 140 * fc.spec));
    const g = Math.min(255, Math.round(72 + 115 * fc.ndotl + 135 * fc.spec));
    const b = Math.min(255, Math.round(160 + 85 * fc.ndotl + 95 * fc.spec));
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${fc.facingFront ? 0.34 : 0.62})`;
    ctx.strokeStyle = `rgba(219, 234, 254, ${fc.facingFront ? 0.78 : 0.32})`;
    ctx.lineWidth = fc.facingFront ? 1.25 : 0.75;
    ctx.beginPath();
    ctx.moveTo(fc.s[0][0], fc.s[0][1]);
    ctx.lineTo(fc.s[1][0], fc.s[1][1]);
    ctx.lineTo(fc.s[2][0], fc.s[2][1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  // Back crystal facets
  for (const fc of faces) {
    if (!fc.facingFront) paintFace(fc, 0.9);
  }

  // Suspended glowing ApplyPilot "A" emblem inside the crystal
  const aL = proj(worldVert([-0.26, -0.26, 0.04]));
  const aP = proj(worldVert([0.0, 0.38, 0.04]));
  const aR = proj(worldVert([0.26, -0.26, 0.04]));
  const arcL = proj(worldVert([-0.16, -0.04, 0.08]));
  const arcC = proj(worldVert([0.0, 0.08, 0.12]));
  const arcR = proj(worldVert([0.16, -0.04, 0.08]));
  if (aL && aP && aR && arcL && arcC && arcR) {
    ctx.save();
    ctx.globalAlpha = opacity;
    const lw = Math.max(2.6, 4.2 * scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(133, 178, 249, 0.95)';
    ctx.shadowBlur = 14;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(aL[0], aL[1]);
    ctx.lineTo(aP[0], aP[1]);
    ctx.lineTo(aR[0], aR[1]);
    ctx.stroke();
    ctx.strokeStyle = '#85b2f9';
    ctx.lineWidth = lw * 0.86;
    ctx.beginPath();
    ctx.moveTo(arcL[0], arcL[1]);
    ctx.quadraticCurveTo(arcC[0], arcC[1], arcR[0], arcR[1]);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(aP[0], aP[1], lw * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Front glass facets with specular reflection
  for (const fc of faces) {
    if (fc.facingFront) paintFace(fc, 0.95);
  }

  // Front halves of 3 intersecting orbital rings
  renderRing(1.18, 1.05 + pitch * 0.35, 0.25, spin1, 'rgba(165, 206, 255, 0.75)', 1.5, '#ffffff', false);
  renderRing(1.36, -0.78 + pitch * 0.25, -0.45, spin2, 'rgba(255, 255, 255, 0.45)', 1.1, '#85b2f9', false);
  renderRing(1.52, 0.32 + pitch * 0.2, 0.72, spin3, 'rgba(52, 211, 153, 0.52)', 1.1, '#34d399', false);
}

export function LoginPage({ onAuthenticated }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rigRef = useRef<HTMLDivElement | null>(null);
  const copyRef = useRef<HTMLDivElement | null>(null);
  const badgeRef = useRef<HTMLSpanElement | null>(null);
  const mouseRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });

  useEffect(() => {
    const stageEl = stageRef.current;
    const canvas = canvasRef.current;
    if (!stageEl || !canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const lightNorm = norm3([0.5, 0.75, 0.55]);

    let rafId = 0;
    let disposed = false;

    const renderFrame = (now: number) => {
      if (disposed) return;
      const W = canvas.clientWidth || stageEl.clientWidth || 620;
      const H = canvas.clientHeight || stageEl.clientHeight || 560;
      if (W > 0 && H > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const pw = Math.round(W * dpr);
        const ph = Math.round(H * dpr);
        if (canvas.width !== pw || canvas.height !== ph) {
          canvas.width = pw;
          canvas.height = ph;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const m = mouseRef.current;
        m.x += (m.tx - m.x) * 0.08;
        m.y += (m.ty - m.y) * 0.08;

        // Measure unobstructed upper-right sky above the Queue card and right of editorial copy
        const stageRect = stageEl.getBoundingClientRect();
        const rigRect = rigRef.current?.getBoundingClientRect();
        const copyRect = copyRef.current?.getBoundingClientRect();
        const badgeRect = badgeRef.current?.getBoundingClientRect();

        const rigTop = rigRect ? rigRect.top - stageRect.top : H * 0.5;
        const rigCenterX = rigRect
          ? (rigRect.left + rigRect.right) / 2 - stageRect.left
          : W * 0.68;
        const copyRight = copyRect ? copyRect.right - stageRect.left : W * 0.38;
        const badgeBottom = badgeRect ? badgeRect.bottom - stageRect.top : 56;

        const availTop = Math.max(badgeBottom + 10, 56);
        const availBottom = Math.max(availTop + 120, rigTop - 20);
        const availH = Math.max(120, availBottom - availTop);
        const availW = Math.max(160, W - copyRight - 28);
        const maxRadiusPx = Math.min(availH * 0.45, availW * 0.42, 165);

        const crystalScreenY = availTop + availH * 0.5 + m.y * -6;
        const crystalScreenX = Math.max(
          copyRight + maxRadiusPx + 14,
          Math.min(W - maxRadiusPx - 18, rigCenterX + m.x * 8),
        );

        const grad = ctx.createRadialGradient(
          crystalScreenX,
          crystalScreenY,
          16,
          crystalScreenX,
          crystalScreenY,
          Math.max(W, H) * 0.72,
        );
        grad.addColorStop(0, '#234f96');
        grad.addColorStop(0.38, '#0f2752');
        grad.addColorStop(1, '#050e21');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);

        const f = H / 2 / Math.tan((35 * Math.PI) / 360);
        const cam: Vec3 = [m.x * 0.65, 2.35 - m.y * 0.35, 8.2];
        const fwd = norm3(sub3([0, 0.25, 0], cam));
        const right = norm3(cross3(fwd, [0, 1, 0]));
        const up = cross3(right, fwd);
        const proj = (pt: Vec3): ScreenPt | null => {
          const d = sub3(pt, cam);
          const z = dot3(d, fwd);
          if (z <= 0.4) return null;
          return [W / 2 + (dot3(d, right) / z) * f, H / 2 - (dot3(d, up) / z) * f, z];
        };

        const tm = now * 0.00085;

        // 1) Crisp bi-directional 3D Ocean Mesh Floor
        ctx.lineWidth = 0.95;
        const EXT = 7.2;
        const STEP = 0.72;
        for (let line = -EXT; line <= EXT + 0.01; line += STEP) {
          for (let ax = 0; ax < 2; ax++) {
            for (let k = -EXT; k < EXT; k += STEP) {
              const x1 = ax === 0 ? k : line;
              const z1 = ax === 0 ? line : k;
              const x2 = ax === 0 ? k + STEP : line;
              const z2 = ax === 0 ? line : k + STEP;
              const y1 = -1.42 + Math.sin(x1 * 0.55 + tm) * Math.cos(z1 * 0.5 + tm * 0.8) * 0.24;
              const y2 = -1.42 + Math.sin(x2 * 0.55 + tm) * Math.cos(z2 * 0.5 + tm * 0.8) * 0.24;
              const r = (Math.hypot(x1, z1) + Math.hypot(x2, z2)) * 0.5;
              const fade = Math.max(0, 1 - r / 8.0) * 0.42;
              if (fade < 0.025) continue;
              const p1 = proj([x1, y1, z1]);
              const p2 = proj([x2, y2, z2]);
              if (p1 && p2) {
                ctx.strokeStyle = `rgba(133, 178, 249, ${fade.toFixed(3)})`;
                ctx.beginPath();
                ctx.moveTo(p1[0], p1[1]);
                ctx.lineTo(p2[0], p2[1]);
                ctx.stroke();
              }
            }
          }
        }

        // Subtle sapphire ambient halo directly behind the unobstructed crystal
        const halo = ctx.createRadialGradient(
          crystalScreenX,
          crystalScreenY,
          8,
          crystalScreenX,
          crystalScreenY,
          maxRadiusPx * 1.45,
        );
        halo.addColorStop(0, 'rgba(96, 165, 250, 0.24)');
        halo.addColorStop(0.55, 'rgba(32, 72, 135, 0.12)');
        halo.addColorStop(1, 'rgba(5, 14, 33, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(crystalScreenX, crystalScreenY, maxRadiusPx * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // 2) Live Orbiting 3D Crystal Gyroscope pinned cleanly above the floating Queue card
        const crystalCamZ = 6.2;
        const crystalFocal = maxRadiusPx * 4.05;
        const crystalProj = (pt: Vec3): ScreenPt | null => {
          const z = crystalCamZ - pt[2];
          if (z <= 0.4) return null;
          return [
            crystalScreenX + (pt[0] / z) * crystalFocal,
            crystalScreenY - (pt[1] / z) * crystalFocal,
            z,
          ];
        };

        drawCrystalGyroAssembly(ctx, crystalProj, {
          cx: 0,
          cy: 0,
          cz: 0,
          now,
          yaw: now * 0.00045 + m.x * 0.45,
          pitch: 0.26 - m.y * 0.32,
          scale: 0.96,
          opacity: 0.98,
          lightNorm,
        });
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const handleMove = (e: MouseEvent) => {
      const r = stageEl.getBoundingClientRect();
      const tx = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 2;
      const ty = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 2;
      mouseRef.current.tx = tx;
      mouseRef.current.ty = ty;
      if (rigRef.current) {
        rigRef.current.style.transform = `rotateY(${(tx * 7.5).toFixed(2)}deg) rotateX(${(-ty * 5.5).toFixed(2)}deg)`;
      }
    };

    const handleLeave = () => {
      mouseRef.current.tx = 0;
      mouseRef.current.ty = 0;
      if (rigRef.current) {
        rigRef.current.style.transform = 'rotateY(0deg) rotateX(0deg)';
      }
    };

    const handleResize = () => {
      if (reducedMotion) renderFrame(0);
    };

    stageEl.addEventListener('mousemove', handleMove);
    stageEl.addEventListener('mouseleave', handleLeave);
    window.addEventListener('resize', handleResize);

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      stageEl.removeEventListener('mousemove', handleMove);
      stageEl.removeEventListener('mouseleave', handleLeave);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'signup') {
        const res = await api.signup(email, password);
        if (res.needsEmailConfirmation) {
          setNotice('Account created! Please check your email to confirm, then sign in.');
          setMode('login');
          return;
        }
        if (res.user) {
          setStoredSession(res.user);
          onAuthenticated(res.user);
        }
      } else {
        const res = await api.login(email, password);
        setStoredSession(res.user);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex h-dvh max-h-dvh w-full flex-col overflow-hidden bg-white lg:flex-row">
      {/* LEFT 58%: Unscrollable 3D Crystal Geodesic Network + Horizon Wave Mesh + Floating Dossier */}
      <div
        ref={stageRef}
        data-login-panel
        className="ap-login-stage-3d relative hidden h-full shrink-0 flex-col justify-between overflow-hidden bg-[#050f24] p-7 text-white lg:flex lg:w-[58%] xl:p-9"
      >
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 block h-full w-full" />

        {/* Top Bar (preserves [data-login-logo] for untouched SplashScreen morph!) */}
        <div className="relative z-10 flex items-center justify-between">
          <div data-login-logo className="inline-block w-[108px] xl:w-[120px]">
            <ApplyPilotStackLockup tone="dark" className="h-auto w-full" />
          </div>

          <span
            ref={badgeRef}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-medium text-blue-100 backdrop-blur-md"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>14 Verified Portals</span>
          </span>
        </div>

        {/* Center Hero: Editorial Copy (mid-left) + 3-Plane Floating Workspace Rig (lower-right below unobstructed 3D crystal) */}
        <div className="relative z-10 mt-auto mb-3 grid w-full max-w-[780px] grid-cols-12 items-end gap-5 pt-2 xl:mb-5 xl:gap-6">
          <div ref={copyRef} className="col-span-5 mb-6 space-y-3.5 xl:mb-14">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[#85b2f9]">
              Autonomous Career OS
            </div>
            <h2 className="text-3xl font-bold leading-[1.1] tracking-tight text-white xl:text-[2.15rem]">
              Precision Reach.
              <br />
              <span className="text-[#85b2f9]">Human Control.</span>
            </h2>
            <p className="text-xs leading-relaxed text-blue-100/85">
              Build your resume vault once. Launch verified job boards in split screen and approve
              every final click.
            </p>

            <div className="space-y-2 pt-1 text-xs text-blue-100/95">
              <div className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/12 text-[11px] font-bold text-[#85b2f9]">
                  01
                </span>
                <span>Instant PDF parse into ATS schema</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/12 text-[11px] font-bold text-[#85b2f9]">
                  02
                </span>
                <span>10 parallel tabs with Chrome sync</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-emerald-400/20 text-[11px] font-bold text-emerald-300">
                  03
                </span>
                <span>Hard pause on CAPTCHAs &amp; Submit</span>
              </div>
            </div>
          </div>

          {/* 3-Plane Interactive 3D Workspace Rig */}
          <div className="col-span-7 flex justify-center">
            <div
              ref={rigRef}
              className="ap-login-preserve-3d relative w-full max-w-[368px] transition-transform duration-200 ease-out"
            >
              {/* Back Z-Layer: Dark Frosted Parallel Queue Frame */}
              <div className="rounded-2xl border border-white/20 bg-[#08152f]/80 p-3 shadow-[0_32px_70px_-14px_rgba(2,7,18,0.88)] backdrop-blur-xl">
                <div className="flex items-center justify-between border-b border-white/10 pb-1.5 text-xs">
                  <span className="font-semibold text-blue-100">Queue · 3 Parallel Channels</span>
                  <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                    Live
                  </span>
                </div>
                <div className="mt-2 space-y-1 text-xs">
                  <div className="ap-login-scan-row flex items-center justify-between rounded-lg px-2.5 py-1 text-blue-50">
                    <span>LinkedIn · Staff Frontend</span>
                    <span className="font-semibold text-emerald-300">Ready</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-white/[0.05] px-2.5 py-1 text-blue-100/80">
                    <span>Greenhouse · Platform Eng</span>
                    <span>CV Uploaded</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-white/[0.05] px-2.5 py-1 text-blue-100/80">
                    <span>YC Work at a Startup</span>
                    <span>Queued</span>
                  </div>
                </div>
              </div>

              {/* Elevated White Paper Application Form Dossier (ayush_verma) */}
              <div
                className="ap-login-preserve-3d relative -mt-2.5 ml-5 rounded-2xl border border-slate-200/90 bg-white p-3.5 text-slate-900 shadow-[0_24px_48px_-10px_rgba(3,10,26,0.72)]"
                style={{ transform: 'translateZ(34px)' }}
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-[#204887]">Ayush Verma</div>
                    <div className="truncate text-[11px] text-slate-500">
                      Full Stack · 4 yrs · Bengaluru
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#eaf1ff] px-2.5 py-0.5 text-[11px] font-semibold text-[#204887]">
                    ayush_verma.pdf ✓
                  </span>
                </div>

                <div className="mt-2 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1">
                    <span className="text-slate-500">Expected CTC</span>
                    <span className="font-semibold text-slate-900">28 LPA</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1">
                    <span className="text-slate-500">Work Mode</span>
                    <span className="font-semibold text-slate-900">Hybrid / Remote</span>
                  </div>
                  <div className="flex items-center justify-end pt-0.5">
                    <span className="rounded-lg bg-[#204887] px-3 py-1 text-[11px] font-semibold text-white">
                      Review &amp; Submit
                    </span>
                  </div>
                </div>

                <div
                  className="ap-login-cursor-glide pointer-events-none absolute top-0 left-0 flex items-center gap-1"
                  style={{ transform: 'translateZ(18px)' }}
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-5 w-5 drop-shadow-md"
                    fill="#204887"
                    stroke="#ffffff"
                    strokeWidth="1.6"
                  >
                    <path d="M4 3l7.2 17 2.4-6.2L20 11.4 4 3z" />
                  </svg>
                  <span className="rounded-md bg-[#204887] px-2 py-0.5 text-[11px] font-semibold text-white shadow">
                    Pilot
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/12 pt-3 text-[11px] text-blue-100/80">
          <span>LinkedIn · Naukri · Indeed · Wellfound · YC · Instahyre · Greenhouse · Workday</span>
          <span>Move cursor to orbit 3D globe</span>
        </div>
      </div>

      {/* RIGHT 42%: Strictly Centered Unscrollable Pure White Auth Panel */}
      <div className="relative flex h-full flex-1 items-center justify-center overflow-hidden bg-slate-50/70 px-5 py-4 lg:w-[42%] lg:bg-white lg:px-10">
        <img
          src="/app-bg-watermark.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-center opacity-80"
        />
        <div className="relative z-10 w-full max-w-[380px] space-y-5 rounded-2xl border border-[#e0e0e0] bg-white/95 p-6 shadow-xs backdrop-blur-[2px] lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:backdrop-blur-none">
          {/* Mobile Brand Header */}
          <div className="flex items-center justify-center lg:hidden">
            <BrandLockup tone="light" size="sm" />
          </div>

          <div className="space-y-2 text-center">
            <div className="mx-auto flex justify-center">
              <div className="ap-login-bevel rounded-2xl ring-4 ring-[#eaf1ff] transition-transform duration-300 hover:-translate-y-0.5 hover:scale-105">
                <BrandMark size="lg" variant="cobalt" className="h-14 w-14 shadow-none ring-0" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="text-xs text-slate-500">
              {mode === 'login'
                ? 'Sign in to open your resume vault & live studio.'
                : 'Start managing your resume and 14 verified job portals.'}
            </p>
          </div>

          {/* Auth Mode Switcher */}
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-lg py-2 transition ${
                mode === 'login'
                  ? 'bg-white text-[#204887] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`rounded-lg py-2 transition ${
                mode === 'signup'
                  ? 'bg-white text-[#204887] shadow-2xs'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              Create Account
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-700">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">Email Address</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="candidate@company.com"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-[#204887] focus:bg-white focus:ring-2 focus:ring-[#e5efff]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-slate-700">Password</label>
                {mode === 'signup' && (
                  <span
                    className={`text-[11px] font-medium ${
                      password.length >= 6 ? 'text-emerald-600' : 'text-slate-400'
                    }`}
                  >
                    {password.length >= 6 ? 'Length OK' : 'Min 6 characters'}
                  </span>
                )}
              </div>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-[#204887] focus:bg-white focus:ring-2 focus:ring-[#e5efff]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-2.5 p-0.5 text-slate-400 hover:text-[#204887]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="ap-login-cta flex w-full items-center justify-center gap-2 rounded-xl bg-[#204887] px-4 py-3 text-sm font-semibold text-white hover:bg-[#173566] active:scale-[0.99] disabled:opacity-45"
            >
              <span>
                {loading
                  ? 'Signing in...'
                  : mode === 'login'
                    ? 'Sign In & Open Workspace'
                    : 'Create Account & Build Profile'}
              </span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          {/* Clean Guarantees Footer */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Encrypted Session
            </span>
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#204887]" />
              Auto Resume Map
            </span>
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-amber-500" />
              Zero Auto-Spam
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
