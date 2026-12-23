import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLockup } from './BrandMark';

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="relative mt-10 overflow-hidden border-t border-slate-200/80 bg-white">
      {/* Generated architectural watermark background */}
      <img
        src="/footer-watermark.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-right opacity-90"
      />
      {/* Gentle left-side veil so links and text stay crisp on all screen widths */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/95 via-white/75 to-white/25"
      />

      <div className="relative z-10 mx-auto max-w-[1520px] px-4 py-10 sm:px-6">
        <div className="grid gap-8 md:grid-cols-12">
          {/* Brand column */}
          <div className="space-y-3 md:col-span-5">
            <Link to="/dashboard" className="inline-flex transition-opacity hover:opacity-85">
              <BrandLockup tone="light" size="sm" />
            </Link>
            <p className="max-w-sm text-xs leading-relaxed text-slate-600">
              Precision career outreach, CAPTCHA-free ATS discovery, reply intelligence, and human-in-the-loop applications — built to remove repetitive manual work while keeping you in control.
            </p>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-[#f5f8ff] px-3 py-1 text-[11px] font-semibold text-[#204887] ring-1 ring-[#204887]/15">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>Human-in-the-loop · AES-256-GCM encrypted secrets</span>
            </div>
          </div>

          {/* Navigation columns */}
          <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 md:col-span-7">
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                Workspace
              </div>
              <ul className="space-y-2 text-xs text-slate-600">
                <li>
                  <Link to="/dashboard" className="transition-colors hover:text-[#204887]">
                    Dashboard
                  </Link>
                </li>
                <li>
                  <Link to="/outreach" className="transition-colors hover:text-[#204887]">
                    Email Outreach
                  </Link>
                </li>
                <li>
                  <Link to="/platforms" className="transition-colors hover:text-[#204887]">
                    Platforms
                  </Link>
                </li>
                <li>
                  <Link to="/profile" className="transition-colors hover:text-[#204887]">
                    Profile &amp; Resume
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                Automation
              </div>
              <ul className="space-y-2 text-xs text-slate-600">
                <li>
                  <Link to="/settings?tab=email" className="transition-colors hover:text-[#204887]">
                    Email &amp; IMAP
                  </Link>
                </li>
                <li>
                  <Link to="/settings?tab=autopilot" className="transition-colors hover:text-[#204887]">
                    4 AM Autopilot
                  </Link>
                </li>
                <li>
                  <Link to="/settings?tab=resumes" className="transition-colors hover:text-[#204887]">
                    Resumes &amp; Projects
                  </Link>
                </li>
                <li>
                  <Link to="/settings?tab=referrals" className="transition-colors hover:text-[#204887]">
                    Referrals &amp; Q&amp;A
                  </Link>
                </li>
              </ul>
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-900">
                Safety &amp; Control
              </div>
              <ul className="space-y-2 text-xs text-slate-600">
                <li>Read-only IMAP sync</li>
                <li>Never bypasses CAPTCHAs</li>
                <li>Pre-flight DNS/MX guard</li>
                <li>Warm-up daily cap ramp</li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-slate-200/70 pt-5 text-[11px] text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>© {year} ApplyPilot. Built for focused, high-signal job search.</span>
          <span className="font-medium text-slate-400">
            14 verified platforms · Greenhouse · Lever · Ashby · Direct SMTP
          </span>
        </div>
      </div>
    </footer>
  );
}
