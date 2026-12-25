import { Eye, EyeOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, setStoredSession } from '../api/client';
import { ApplyPilotStackLockup } from '../components/BrandMark';
import { WellGridSvg } from '../components/WellGridSvg';
import type { AuthSession } from '../types';

interface LoginPageProps {
  onAuthenticated: (session: AuthSession) => void;
  introPlaying?: boolean;
}

export function LoginPage({ onAuthenticated, introPlaying = false }: LoginPageProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const isLogin = mode === 'login';

  function switchMode(next: 'login' | 'signup') {
    setMode(next);
    setError('');
    setNotice('');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (isLogin) {
        const res = await api.login(cleanEmail, password);
        setStoredSession(res.user);
        onAuthenticated(res.user);
      } else {
        const res = await api.signup(cleanEmail, password);
        if (res.needsEmailConfirmation || !res.user) {
          setNotice('Account created. Check your email to confirm, then sign in.');
          setMode('login');
          return;
        }
        setStoredSession(res.user);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={`ap-lg ${introPlaying ? 'wait' : ''}`}>
      <div className="ap-lgc">
        {/* Flat #183462 left panel matching splash exit seamlessly */}
        <section className="ap-feed" data-login-panel="1" aria-label="What ApplyPilot does">
          <WellGridSvg />
          <div className="ap-fin">
            <div className="ap-flogo" data-login-logo="1">
              <ApplyPilotStackLockup tone="dark" className="w-full" />
            </div>

            {isLogin ? (
              <>
                <h2 className="ap-feed-title">Your next job, already filled in.</h2>
                <p className="ap-feed-sub">
                  The agent fills in the form. You check it before it goes.
                </p>
                <ul className="ap-run" aria-label="Sample jobs">
                  <li className="ap-now">
                    <span className="ap-jm" aria-hidden="true">K</span>
                    <span>
                      <b>Frontend Engineer</b>
                      Kiteline, Pune
                    </span>
                    <em>Ready to check</em>
                  </li>
                  <li>
                    <span className="ap-jm" aria-hidden="true">N</span>
                    <span>
                      <b>React Developer</b>
                      Northwind Labs, Remote
                    </span>
                    <em>
                      Filling in
                      <u>
                        <i />
                      </u>
                    </em>
                  </li>
                  <li>
                    <span className="ap-jm" aria-hidden="true">L</span>
                    <span>
                      <b>UI Engineer</b>
                      Loomfield, Bengaluru
                    </span>
                    <em>Next</em>
                  </li>
                </ul>
              </>
            ) : (
              <>
                <h2 className="ap-feed-title">One resume. 14 job sites.</h2>
                <p className="ap-feed-sub">Three steps after you create your account.</p>
                <ol className="ap-run" aria-label="Setup steps">
                  <li>
                    <span className="ap-jm" aria-hidden="true">1</span>
                    <span>
                      <b>Add your resume</b>
                      The agent fills in your profile from it
                    </span>
                    <em />
                  </li>
                  <li>
                    <span className="ap-jm" aria-hidden="true">2</span>
                    <span>
                      <b>Connect your email</b>
                      To write to recruiters and see replies
                    </span>
                    <em />
                  </li>
                  <li>
                    <span className="ap-jm" aria-hidden="true">3</span>
                    <span>
                      <b>Sign in to LinkedIn</b>
                      So the agent can read hiring posts
                    </span>
                    <em />
                  </li>
                </ol>
              </>
            )}

            <p className="ap-fsites">
              Works with LinkedIn, Naukri, Indeed and 11 more job sites.
            </p>
          </div>
        </section>

        {/* Clean white right sign-in form */}
        <section className="ap-lgf">
          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5" noValidate>
            <div>
              <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.025em] text-[#0F1B30]">
                {isLogin ? 'Sign in' : 'Create an account'}
              </h1>
              <p className="mt-1 text-[13px] text-[#55627A]">
                {isLogin
                  ? 'Welcome back. Sign in to open your workspace.'
                  : 'Create your ApplyPilot account to get started.'}
              </p>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-[9px] bg-[#FEF3F2] px-3 py-2.5 text-[12.5px] font-medium text-[#B42318]"
              >
                {error}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="rounded-[9px] bg-[#DCE8FF] px-3 py-2.5 text-[12.5px] font-medium text-[#173566]"
              >
                {notice}
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-email" className="text-[12.5px] font-medium text-[#0F1B30]">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="ap-field !min-h-[40px]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-password" className="text-[12.5px] font-medium text-[#0F1B30]">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="ap-field !min-h-[40px] pr-16"
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-controls="auth-password"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1.5 top-1/2 inline-flex min-h-[30px] -translate-y-1/2 items-center gap-1 rounded-[7px] px-2 text-[12px] font-semibold text-[#204887] hover:bg-[#F1F5FC]"
                >
                  {showPassword ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Show
                    </>
                  )}
                </button>
              </div>
              {!isLogin && (
                <span className="text-[11.5px] text-[#55627A]">At least 6 characters</span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="ap-btn ap-btn-primary mt-1 w-full !min-h-[40px] text-[13px]"
            >
              {submitting
                ? isLogin
                  ? 'Signing in…'
                  : 'Creating account…'
                : isLogin
                  ? 'Sign in'
                  : 'Create account'}
            </button>

            <p className="text-[12.5px] text-[#55627A]">
              {isLogin ? (
                <>
                  New to ApplyPilot?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-[#204887] underline underline-offset-2 hover:text-[#173566]"
                  >
                    Create an account
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#204887] underline underline-offset-2 hover:text-[#173566]"
                  >
                    Sign in
                  </button>
                </>
              )}
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}
