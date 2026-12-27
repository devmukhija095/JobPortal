import { useState, type FormEvent } from 'react';
import { api, setStoredSession } from '../api/client';
import { ApplyPilotStackLockup } from '../components/BrandMark';
import { GlassIcon } from '../components/GlassIcon';
import { StepList, StepRing, type StepListItem } from '../components/RunProgress';
import type { AuthSession } from '../types';

interface LoginPageProps {
  onAuthenticated: (session: AuthSession) => void;
  introPlaying?: boolean;
}

const SAMPLE_RUN: StepListItem[] = [
  { label: 'Opened the page', note: '8 questions' },
  { label: 'Filled your details', note: '6 of 6' },
  { label: 'Asked for your notice period', note: '30 days' },
  { label: 'You check every answer', note: 'Now' },
  { label: 'Sent, with proof', note: 'Next' },
];

const SETUP_STEPS: StepListItem[] = [
  { label: 'Add your resume', note: 'Fills your profile' },
  { label: 'Connect your email', note: 'To write to recruiters' },
  { label: 'Sign in to LinkedIn', note: 'To read hiring posts' },
];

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
    <div className={`ap-login ${introPlaying ? 'wait' : ''}`}>
      <div className="ap-login-win">
        <section className="ap-login-form">
          <div className="ap-login-logo" data-login-logo="1">
            <ApplyPilotStackLockup />
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate>
            <div>
              <h1>{isLogin ? 'Welcome back' : 'Create your account'}</h1>
              <p className="mt-1.5 text-muted">
                {isLogin
                  ? 'Sign in to see what your agent found.'
                  : 'You add your resume in the next step.'}
              </p>
            </div>

            {error && (
              <p role="alert" className="rounded-[14px] bg-bad px-[15px] py-[11px] text-bad-ink">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="rounded-[14px] bg-ok px-[15px] py-[11px] text-ok-ink">
                {notice}
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-email" className="font-medium">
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
                className="ap-field"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-password" className="font-medium">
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
                  className="ap-field pr-[76px]"
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-controls="auth-password"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-[5px] top-1/2 min-h-9 -translate-y-1/2 rounded-full px-[13px] font-semibold text-link hover:bg-peach"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {!isLogin && <span className="text-xs text-muted">At least 6 characters</span>}
            </div>

            <button type="submit" disabled={submitting} className="ap-btn ap-btn-primary">
              {submitting
                ? isLogin
                  ? 'Signing in…'
                  : 'Creating account…'
                : isLogin
                  ? 'Sign in'
                  : 'Create account'}
            </button>

            <p className="text-muted">
              {isLogin ? 'New to ApplyPilot? ' : 'Already have an account? '}
              <button
                type="button"
                onClick={() => switchMode(isLogin ? 'signup' : 'login')}
                className="ap-link"
              >
                {isLogin ? 'Create an account' : 'Sign in'}
              </button>
            </p>
          </form>

          <p className="text-muted">Works with LinkedIn, Naukri, Indeed and 11 more job sites.</p>
        </section>

        <section className="ap-login-show" aria-label="What ApplyPilot does">
          {isLogin ? (
            <>
              <h2>Your next job, already filled in.</h2>
              <p className="text-muted">The agent fills in the form. You check it before it goes.</p>
              <div className="ap-card mt-2 flex flex-col gap-3 px-[22px] py-5" role="img" aria-label="Example: an application that is ready for you to check">
                <div className="flex items-center gap-3">
                  <span className="ap-mono">K</span>
                  <span className="min-w-0 flex-1">
                    <b className="block font-semibold">Kiteline</b>
                    <span className="text-xs text-muted">Frontend Engineer, Pune</span>
                  </span>
                  <span className="ap-chip bg-need text-need-ink">Ready to check</span>
                </div>
                <div className="ap-login-run">
                  <StepRing current={4} />
                  <StepList current={4} items={SAMPLE_RUN} />
                </div>
              </div>
            </>
          ) : (
            <>
              <h2>One resume. 14 job sites.</h2>
              <p className="text-muted">Three steps after you create your account.</p>
              <div className="ap-card mt-2 px-[22px] py-5">
                <div className="ap-login-run">
                  <StepRing current={0} parts={3} big="3" caption="short steps" />
                  <StepList current={1} items={SETUP_STEPS} />
                </div>
              </div>
            </>
          )}

          <div className="ap-login-tiles">
            <div className="ap-tile">
              <GlassIcon kind="globe" hue="sky" />
              <b>14 job sites</b>
              <span>In one place</span>
            </div>
            <div className="ap-tile">
              <GlassIcon kind="ask" hue="mint" />
              <b>Asks, never guesses</b>
              <span>If an answer is missing</span>
            </div>
            <div className="ap-tile">
              <GlassIcon kind="check" hue="coral" />
              <b>You approve each one</b>
              <span>Nothing goes without you</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
