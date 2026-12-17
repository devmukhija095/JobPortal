import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MousePointerClick,
  ShieldCheck,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, setStoredSession } from '../api/client';
import { ApplyPilotStackLockup, BrandLockup, BrandMark } from '../components/BrandMark';
import type { AuthSession } from '../types';

interface LoginPageProps {
  onAuthenticated: (session: AuthSession) => void;
}

const VERIFIED_PORTALS = [
  { label: 'LinkedIn', dot: 'bg-[#0A66C2]' },
  { label: 'YC Startups', dot: 'bg-[#F26522]' },
  { label: 'Instahyre', dot: 'bg-emerald-400' },
  { label: 'Naukri', dot: 'bg-sky-400' },
  { label: 'Indeed', dot: 'bg-blue-400' },
  { label: 'Wellfound', dot: 'bg-amber-300' },
  { label: '+8 more', dot: 'bg-indigo-300' },
];

const PIPELINE_STEPS = [
  { num: '01', title: 'Resume Vault' },
  { num: '02', title: '14 Job Portals' },
  { num: '03', title: 'Cursor Autofill' },
  { num: '04', title: 'Human Gate' },
];

export function LoginPage({ onAuthenticated }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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
      {/* LEFT 58%: Unscrollable Deep Blueprint Job Showcase */}
      <div
        data-login-panel
        className="relative hidden h-full shrink-0 flex-col justify-between overflow-hidden bg-[#183462] p-6 text-white lg:flex lg:w-[58%] xl:p-8 2xl:p-10"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255, 255, 255, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(255, 255, 255, 0.045) 1px, transparent 1px)',
          backgroundSize: '42px 42px',
        }}
      >
        <div
          className="pointer-events-none absolute -top-28 -right-28 h-96 w-96 rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(133, 178, 249, 0.22) 0%, transparent 65%)',
          }}
        />
        <div
          className="pointer-events-none absolute -bottom-28 -left-28 h-80 w-80 rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(52, 211, 153, 0.14) 0%, transparent 65%)',
          }}
        />

        {/* Top Bar */}
        <div className="relative z-10 flex items-center justify-between">
          <div data-login-logo className="inline-block w-[104px] xl:w-[118px]">
            <ApplyPilotStackLockup tone="dark" className="h-auto w-full" />
          </div>
        </div>

        {/* Center Hero — Graviton-inspired split with ApplyPilot Showcase Visual */}
        <div className="relative z-10 my-auto grid w-full max-w-[780px] grid-cols-12 items-center gap-4 xl:gap-6">
          <div className="col-span-7 space-y-3 xl:space-y-3.5">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-300/25 bg-emerald-400/10 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span>ApplyPilot · Career Automation OS</span>
              </div>
              <h2 className="text-3xl font-extrabold leading-[1.06] tracking-tight text-white xl:text-[2.45rem]">
                Direct Reach. <span className="text-[#85b2f9]">Verified Roles.</span>
              </h2>
              <p className="max-w-md text-xs leading-relaxed text-[#dbeafe]/90 xl:text-[13px]">
                Keep one verified resume profile, launch any job portal in a live split-screen studio,
                and watch your AI cursor populate forms while you stay in full control.
              </p>
            </div>

            {/* 4-Step Connected Career Flow */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] p-2 2xl:grid-cols-4">
              {PIPELINE_STEPS.map((st, idx) => (
                <div
                  key={st.num}
                  className={`flex items-center gap-1.5 rounded-lg px-2 py-1.5 ${
                    idx === 2 ? 'bg-[#204887]/75 ring-1 ring-[#85b2f9]/40' : 'bg-white/[0.03]'
                  }`}
                >
                  <span className="font-mono text-[10px] font-bold text-[#85b2f9]">{st.num}</span>
                  <span className="truncate text-[11px] font-semibold text-white">{st.title}</span>
                </div>
              ))}
            </div>

            {/* 3 Compact Feature Cards */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-white/15 bg-white/[0.05] p-2.5">
                <div className="flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider text-[#85b2f9]">
                  <Briefcase className="h-3 w-3 shrink-0" />
                  <span className="truncate">Profile Vault</span>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-white">Resume &amp; CTC</div>
                <p className="mt-0.5 text-[10px] leading-snug text-[#c4daff]/80">
                  Upload PDF once, auto-map cleanly.
                </p>
              </div>

              <div className="rounded-xl border border-white/15 bg-white/[0.05] p-2.5">
                <div className="flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider text-emerald-300">
                  <MousePointerClick className="h-3 w-3 shrink-0" />
                  <span className="truncate">Agent Studio</span>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-white">Live Cursor</div>
                <p className="mt-0.5 text-[10px] leading-snug text-[#c4daff]/80">
                  Portal left, AI chat studio right.
                </p>
              </div>

              <div className="rounded-xl border border-white/15 bg-white/[0.05] p-2.5">
                <div className="flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-wider text-amber-300">
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                  <span className="truncate">Human Gate</span>
                </div>
                <div className="mt-1 text-[11px] font-semibold text-white">Safe Review</div>
                <p className="mt-0.5 text-[10px] leading-snug text-[#c4daff]/80">
                  Pauses on CAPTCHAs &amp; submits.
                </p>
              </div>
            </div>

            {/* Verified Portals Pills */}
            <div className="flex flex-wrap gap-1.5">
              {VERIFIED_PORTALS.map((p) => (
                <span
                  key={p.label}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-white/95"
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${p.dot}`} />
                  <span>{p.label}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Graviton-Inspired ApplyPilot Product Showcase Image */}
          <div className="col-span-5">
            <div
              aria-label="ApplyPilot Autonomous Career Studio Showcase"
              className="relative overflow-hidden rounded-2xl border border-white/20 bg-gradient-to-br from-[#eef4ff] via-[#f8fbff] to-[#dce8ff] p-2.5 shadow-[0_24px_60px_rgba(6,18,45,0.48)]"
            >
              <svg
                viewBox="0 0 260 320"
                className="block h-auto w-full select-none"
                role="img"
                aria-label="ApplyPilot mobile and workspace preview"
              >
                <defs>
                  <linearGradient id="apShowcaseBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#eff5ff" />
                    <stop offset="55%" stopColor="#f8fbff" />
                    <stop offset="100%" stopColor="#dce9ff" />
                  </linearGradient>
                  <linearGradient id="apWaveNavy" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#26549c" />
                    <stop offset="60%" stopColor="#204887" />
                    <stop offset="100%" stopColor="#16325f" />
                  </linearGradient>
                  <pattern id="apMicroPattern" width="36" height="36" patternUnits="userSpaceOnUse">
                    <rect x="6" y="7" width="9" height="7" rx="1.5" fill="none" stroke="#204887" strokeOpacity="0.1" strokeWidth="1" />
                    <path d="M8 7 V5.5 H13 V7" fill="none" stroke="#204887" strokeOpacity="0.1" strokeWidth="1" />
                    <circle cx="27" cy="11" r="3" fill="none" stroke="#204887" strokeOpacity="0.1" strokeWidth="1" />
                    <path d="M23 26 L28 21 L26 29 Z" fill="none" stroke="#204887" strokeOpacity="0.11" strokeWidth="1" />
                    <line x1="7" y1="26" x2="14" y2="26" stroke="#204887" strokeOpacity="0.1" strokeWidth="1" />
                    <line x1="7" y1="29" x2="12" y2="29" stroke="#204887" strokeOpacity="0.1" strokeWidth="1" />
                  </pattern>
                  <filter id="apPhoneShadow" x="-18%" y="-12%" width="136%" height="128%">
                    <feDropShadow dx="0" dy="12" stdDeviation="10" floodColor="#183462" floodOpacity="0.22" />
                  </filter>
                  <clipPath id="apPhoneScreenClip">
                    <rect x="52" y="26" width="156" height="268" rx="18" />
                  </clipPath>
                </defs>

                {/* Patterned Ice-Blue Showcase Canvas */}
                <rect x="0" y="0" width="260" height="320" rx="14" fill="url(#apShowcaseBg)" />
                <rect x="0" y="0" width="260" height="320" rx="14" fill="url(#apMicroPattern)" />

                {/* Subtle Concentric Gravity Ripple Waves behind Phone */}
                <circle cx="130" cy="154" r="118" fill="none" stroke="#204887" strokeOpacity="0.08" strokeWidth="1" />
                <circle cx="130" cy="154" r="94" fill="none" stroke="#204887" strokeOpacity="0.11" strokeWidth="1" strokeDasharray="3 5" />

                {/* Floating Smartphone Bezel (matching Graviton login showcase) */}
                <g filter="url(#apPhoneShadow)">
                  <rect x="44" y="18" width="172" height="284" rx="25" fill="#1e2d4d" />
                  <rect x="47" y="21" width="166" height="278" rx="22" fill="#f1f5fb" stroke="#9db6df" strokeWidth="0.8" />
                  <rect x="52" y="26" width="156" height="268" rx="18" fill="#ffffff" />
                </g>

                {/* Phone Display Contents */}
                <g clipPath="url(#apPhoneScreenClip)">
                  {/* Top Speaker Slot */}
                  <rect x="114" y="34" width="32" height="3.5" rx="1.75" fill="#cbd5e1" />

                  {/* Live Status Pill */}
                  <rect x="78" y="50" width="104" height="17" rx="8.5" fill="#eef4ff" stroke="#cbdcf7" strokeWidth="0.8" />
                  <circle cx="88" cy="58.5" r="2.6" fill="#10b981" />
                  <text
                    x="134"
                    y="61.5"
                    textAnchor="middle"
                    fill="#204887"
                    fontSize="7"
                    fontWeight="700"
                    letterSpacing="0.8"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    STUDIO LIVE
                  </text>

                  {/* Centered Architectural ApplyPilot Emblem + Wordmark */}
                  <circle cx="130" cy="126" r="44" fill="#eef4ff" fillOpacity="0.55" />
                  <g transform="translate(107, 94)">
                    <rect x="0" y="0" width="46" height="46" rx="12" fill="#204887" />
                    <path
                      d="M 14.2 35 L 23 11.2 L 31.8 35"
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth="3.3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 17.5 26.8 A 14.2 14.2 0 0 1 28.5 26.8"
                      fill="none"
                      stroke="#85b2f9"
                      strokeWidth="2.9"
                      strokeLinecap="round"
                    />
                  </g>

                  <text
                    x="130"
                    y="159"
                    textAnchor="middle"
                    fill="#204887"
                    fontSize="12.5"
                    fontWeight="800"
                    letterSpacing="3.4"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    APPLYPILOT
                  </text>
                  <text
                    x="130"
                    y="173"
                    textAnchor="middle"
                    fill="#64748b"
                    fontSize="6.8"
                    fontWeight="600"
                    letterSpacing="1.6"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    AUTONOMOUS APPLY
                  </text>

                  {/* Subtle Queue Readiness Chip */}
                  <rect x="74" y="189" width="112" height="22" rx="7" fill="#f8faff" stroke="#dbe7fb" strokeWidth="0.9" />
                  <circle cx="85" cy="200" r="2.5" fill="#204887" />
                  <text
                    x="93"
                    y="202.5"
                    fill="#1e293b"
                    fontSize="7.4"
                    fontWeight="600"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    Resume synced · Ready
                  </text>

                  {/* Signature Graviton-style Curved #204887 Wave Footer */}
                  <path
                    d="M 52 246 Q 108 228 162 242 T 208 236 L 208 294 L 52 294 Z"
                    fill="#85b2f9"
                    fillOpacity="0.28"
                  />
                  <path
                    d="M 52 248 Q 104 233 156 247 T 208 242 L 208 294 L 52 294 Z"
                    fill="url(#apWaveNavy)"
                  />

                  <text
                    x="130"
                    y="264"
                    textAnchor="middle"
                    fill="#c4daff"
                    fontSize="6.5"
                    fontWeight="600"
                    letterSpacing="1.2"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    POWERED BY
                  </text>
                  <text
                    x="130"
                    y="278"
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="9"
                    fontWeight="700"
                    letterSpacing="1.6"
                    fontFamily="Inter, system-ui, sans-serif"
                  >
                    APPLYPILOT OS
                  </text>
                </g>
              </svg>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="relative z-10 flex items-center justify-between gap-3 border-t border-white/10 pt-3.5 text-[11px] text-[#c4daff]/85">
          <span>Protected Candidate Session · Real-Time Browser Workspace</span>
          <span className="rounded-full border border-emerald-300/35 bg-emerald-400/10 px-3 py-0.5 font-semibold text-emerald-200">
            14 Verified Portals
          </span>
        </div>
      </div>

      {/* RIGHT 42%: Strictly Centered Unscrollable White Auth Panel */}
      <div className="relative flex h-full flex-1 items-center justify-center overflow-hidden bg-slate-50/70 px-5 py-4 lg:w-[42%] lg:bg-white lg:px-10">
        <div className="w-full max-w-[392px] space-y-4 rounded-2xl border border-[#e0e0e0] bg-white p-6 shadow-xs lg:border-0 lg:p-0 lg:shadow-none">
          {/* Mobile Brand Header (since left column hides below lg) */}
          <div className="flex items-center justify-center lg:hidden">
            <BrandLockup tone="light" size="sm" />
          </div>

          <div className="space-y-2 text-center">
            <div className="mx-auto flex justify-center">
              <BrandMark size="lg" variant="cobalt" className="ring-4 ring-[#e5efff]" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-[#111827]">
              {mode === 'login' ? 'Welcome back' : 'Create your account'}
            </h1>
            <p className="text-xs text-[#4b5563]">
              {mode === 'login'
                ? 'Sign in to launch your profile & live portal apply studio.'
                : 'Start managing your resume and 14 verified job portals.'}
            </p>
          </div>

          {/* Auth Mode Switcher */}
          <div className="grid grid-cols-2 rounded-xl border border-[#e0e0e0] bg-[#f6f6f6] p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-lg py-2 transition ${
                mode === 'login' ? 'bg-white text-[#204887] shadow-2xs' : 'text-[#4b5563] hover:text-[#111827]'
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
                mode === 'signup' ? 'bg-white text-[#204887] shadow-2xs' : 'text-[#4b5563] hover:text-[#111827]'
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
              <label className="block text-xs font-semibold text-[#374151]">Email Address</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="candidate@company.com"
                  className="w-full rounded-xl border border-[#d9d9d9] bg-white py-2.5 pl-10 pr-3.5 text-sm text-[#111827] placeholder:text-slate-400 outline-none transition focus:border-[#204887] focus:ring-2 focus:ring-[#e5efff]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-[#374151]">Password</label>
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
                  className="w-full rounded-xl border border-[#d9d9d9] bg-white py-2.5 pl-10 pr-10 text-sm text-[#111827] placeholder:text-slate-400 outline-none transition focus:border-[#204887] focus:ring-2 focus:ring-[#e5efff]"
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
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#204887] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-[#183462] active:scale-[0.99] disabled:opacity-45"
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

          {/* Clean Product Guarantees Footer (Zero Dev/Local Badges) */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Resume Vault
            </span>
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-[#204887]" />
              Live Browser Agent
            </span>
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-amber-500" />
              Human-First Control
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
