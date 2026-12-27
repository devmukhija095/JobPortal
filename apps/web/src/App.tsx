import { MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { api, ApiError, getStoredSession, setStoredSession } from './api/client';
import { SplashScreen } from './components/SplashScreen';
import { StepHeader, type AppStep } from './components/StepHeader';
import { DashboardPage } from './pages/DashboardPage';
import { EmailOutreachPage } from './pages/EmailOutreachPage';
import { LoginPage } from './pages/LoginPage';
import { PlatformAgentStudioPage } from './pages/PlatformAgentStudioPage';
import { PlatformSelectPage } from './pages/PlatformSelectPage';
import { ProfilePage } from './pages/ProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { WorkspacePage } from './pages/WorkspacePage';
import type {
  AgentSessionSnapshot,
  AuthSession,
  CandidateProfile,
  JobOpening,
  PlatformName,
  PlatformSummary,
  RunnerStateSnapshot,
} from './types';

const KNOWN_PLATFORMS: PlatformName[] = [
  'linkedin',
  'workatastartup',
  'instahyre',
  'wellfound',
  'cutshort',
  'weekday',
  'naukri',
  'indeed',
  'iimjobs',
  'internshala',
  'foundit',
  'hirist',
  'glassdoor',
  'company_ats',
];

const EMPTY_RUNNER: RunnerStateSnapshot = {
  run: null,
  currentJob: null,
  pauseReason: null,
  pauseMessage: null,
  events: [],
};

const PAGE_TITLES: Record<AppStep, string> = {
  dashboard: 'Dashboard — ApplyPilot',
  agent: 'Agent — ApplyPilot',
  workspace: 'Agent — ApplyPilot',
  queue: 'Job queue — ApplyPilot',
  outreach: 'Outreach — ApplyPilot',
  platforms: 'Job sites — ApplyPilot',
  profile: 'Profile — ApplyPilot',
  settings: 'Settings — ApplyPilot',
};

function isKnownPlatform(val: string | undefined): val is PlatformName {
  return Boolean(val && KNOWN_PLATFORMS.includes(val.toLowerCase() as PlatformName));
}

function getActiveStepFromPath(pathname: string): AppStep {
  if (pathname.startsWith('/dashboard')) return 'dashboard';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/outreach')) return 'outreach';
  if (pathname.startsWith('/queue')) return 'queue';
  if (pathname.startsWith('/agent')) return 'agent';
  if (pathname.startsWith('/platform/')) return 'workspace';
  return 'platforms';
}

function pickAgentPlatform(
  jobs: JobOpening[],
  platforms: PlatformSummary[],
  selectedPlatform: PlatformName | null,
): PlatformName | null {
  const waitingJob = jobs.find((j) =>
    ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'].includes(j.status),
  );
  if (waitingJob) return waitingJob.platform;
  const applyingJob = jobs.find((j) => j.status === 'applying');
  if (applyingJob) return applyingJob.platform;
  if (selectedPlatform) return selectedPlatform;
  return platforms.find((p) => p.isSelected)?.platform ?? null;
}

function PlatformRedirectToQueue() {
  const { platform: rawParam } = useParams<{ platform: string }>();
  const normalized = rawParam?.toLowerCase();
  if (isKnownPlatform(normalized)) {
    return <Navigate to={`/queue?site=${normalized}`} replace />;
  }
  return <Navigate to="/queue" replace />;
}

interface AgentRedirectProps {
  platforms: PlatformSummary[];
  selectedPlatform: PlatformName | null;
}

function AgentSmartRedirect({ platforms, selectedPlatform }: AgentRedirectProps) {
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    api
      .listJobs()
      .then((res) => {
        if (cancelled) return;
        const target = pickAgentPlatform(res.jobs, platforms, selectedPlatform);
        navigate(target ? `/platform/${target}` : '/platforms', { replace: true });
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = selectedPlatform ?? platforms.find((p) => p.isSelected)?.platform ?? null;
        navigate(fallback ? `/platform/${fallback}` : '/platforms', { replace: true });
      });
    return () => {
      cancelled = true;
    };
  }, [navigate, platforms, selectedPlatform]);

  return (
    <div className="space-y-3 py-6" aria-label="Opening Agent">
      <div className="gp-skeleton h-7 w-48" />
      <div className="gp-skeleton h-64 w-full" />
    </div>
  );
}

interface PlatformRouteProps {
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  selectedPlatform: PlatformName | null;
  onSyncSelectedPlatform: (platform: PlatformName) => void;
  onSwitchPlatform: (platform: PlatformName) => Promise<void>;
  onRefreshPlatforms: () => Promise<void>;
}

function PlatformStudioRoute({
  platforms,
  profile,
  selectedPlatform,
  onSyncSelectedPlatform,
  onSwitchPlatform,
  onRefreshPlatforms,
}: PlatformRouteProps) {
  const { platform: rawParam } = useParams<{ platform: string }>();
  const navigate = useNavigate();

  const normalized = rawParam?.toLowerCase();
  const validPlatform = isKnownPlatform(normalized);

  useEffect(() => {
    if (validPlatform && selectedPlatform !== normalized) {
      onSyncSelectedPlatform(normalized);
      void api.selectPlatform(normalized).then(onRefreshPlatforms).catch(() => undefined);
    }
  }, [validPlatform, normalized, selectedPlatform, onSyncSelectedPlatform, onRefreshPlatforms]);

  if (!validPlatform) {
    return <Navigate to="/platforms" replace />;
  }

  return (
    <PlatformAgentStudioPage
      platform={normalized}
      platforms={platforms}
      platformSummary={platforms.find((p) => p.platform === normalized) ?? null}
      profile={profile}
      onBackToPlatforms={() => navigate('/platforms')}
      onSwitchPlatform={(p) => {
        void onSwitchPlatform(p);
      }}
      onPlatformsRefresh={onRefreshPlatforms}
    />
  );
}

interface UnifiedQueueRouteProps {
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  runnerState: RunnerStateSnapshot;
  activeAgentRuns: Array<Omit<AgentSessionSnapshot, 'latestFrame'>>;
  selectedPlatform: PlatformName | null;
  onSwitchPlatform: (platform: PlatformName) => Promise<void>;
  onRunnerSnapshot: (snapshot: RunnerStateSnapshot) => void;
  onAgentRunsRefresh: () => Promise<void>;
}

function UnifiedQueueRoute({
  platforms,
  profile,
  runnerState,
  activeAgentRuns,
  selectedPlatform,
  onSwitchPlatform,
  onRunnerSnapshot,
  onAgentRunsRefresh,
}: UnifiedQueueRouteProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const siteParam = searchParams.get('site')?.toLowerCase();
  const activeSite: PlatformName | 'all' = isKnownPlatform(siteParam) ? siteParam : 'all';
  const defaultAddPlatform: PlatformName = isKnownPlatform(siteParam)
    ? siteParam
    : selectedPlatform ?? platforms.find((p) => p.isSelected)?.platform ?? 'naukri';

  return (
    <WorkspacePage
      platform={defaultAddPlatform}
      filterSite={activeSite}
      platforms={platforms}
      profile={profile}
      runnerState={runnerState}
      activeAgentRuns={activeAgentRuns}
      onChangePlatform={(p) => {
        setSearchParams({ site: p }, { replace: true });
        void onSwitchPlatform(p);
      }}
      onChangeFilterSite={(site) => {
        if (site === 'all') {
          setSearchParams({}, { replace: true });
        } else {
          setSearchParams({ site }, { replace: true });
        }
      }}
      onRunnerSnapshot={onRunnerSnapshot}
      onAgentRunsRefresh={onAgentRunsRefresh}
    />
  );
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const [session, setSession] = useState<AuthSession | null>(() => getStoredSession());
  const [profile, setProfile] = useState<CandidateProfile | null>(null);
  const [platforms, setPlatforms] = useState<PlatformSummary[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformName | null>(null);
  const [runnerState, setRunnerState] = useState<RunnerStateSnapshot>(EMPTY_RUNNER);
  const [activeAgentRuns, setActiveAgentRuns] = useState<Array<Omit<AgentSessionSnapshot, 'latestFrame'>>>([]);
  const [waitingCount, setWaitingCount] = useState(0);
  const [draftsCount, setDraftsCount] = useState(0);
  const [bootstrapping, setBootstrapping] = useState(true);

  const [showSplash, setShowSplash] = useState(() => !getStoredSession());

  const handleSplashDone = useCallback(() => {
    setShowSplash(false);
  }, []);

  const refreshPlatforms = useCallback(async () => {
    const refreshed = await api.getPlatforms();
    setPlatforms(refreshed.platforms);
  }, []);

  const refreshBadges = useCallback(async () => {
    if (!session?.accessToken) return;
    try {
      const [jobsRes, dashRes] = await Promise.all([
        api.listJobs().catch(() => null),
        api.dashboardGetSummary().catch(() => null),
      ]);
      if (jobsRes) {
        setWaitingCount(
          jobsRes.jobs.filter((j) =>
            ['waiting_captcha', 'waiting_login', 'waiting_review', 'needs_confirmation'].includes(
              j.status,
            ),
          ).length,
        );
      }
      if (dashRes?.kpis) {
        setDraftsCount(dashRes.kpis.emailQueued ?? 0);
      }
    } catch {
      // keep previous badge numbers quietly
    }
  }, [session?.accessToken]);

  useEffect(() => {
    if (!session) {
      setBootstrapping(false);
      return;
    }

    let cancelled = false;
    async function loadUserWorkspace(retryCount = 0) {
      setBootstrapping(true);
      try {
        const [, profileRes, platformsRes, statusRes] = await Promise.all([
          api.me(),
          api.getProfile(),
          api.getPlatforms(),
          api.runnerStatus(),
        ]);
        if (cancelled) return;
        setProfile(profileRes.profile);
        setPlatforms(platformsRes.platforms);
        setRunnerState(statusRes);

        const activePlat = platformsRes.platforms.find((p) => p.isSelected)?.platform ?? null;
        setSelectedPlatform(activePlat);
      } catch (err) {
        if (cancelled) return;
        const isUnauthorized = err instanceof ApiError && err.status === 401;
        if (!isUnauthorized && retryCount < 2) {
          setTimeout(() => {
            if (!cancelled) void loadUserWorkspace(retryCount + 1);
          }, 700);
          return;
        }
        if (isUnauthorized) {
          setStoredSession(null);
          setSession(null);
          navigateRef.current('/login', { replace: true });
        }
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    }

    void loadUserWorkspace();
    return () => {
      cancelled = true;
    };
  }, [session?.accessToken]);

  // Refresh sidebar badges on navigation and every 60s while tab is visible (never opens agent WebSocket)
  useEffect(() => {
    if (!session?.accessToken) return;
    void refreshBadges();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshBadges();
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [session?.accessToken, location.pathname, refreshBadges]);

  const refreshAgentRuns = useCallback(async () => {
    if (!session?.accessToken) return;
    try {
      const res = await api.agentActiveRuns();
      setActiveAgentRuns(res.runs);
    } catch {
      // keep previous snapshot silently
    }
  }, [session?.accessToken]);

  const isQueueRoute = location.pathname.startsWith('/queue') || location.pathname.endsWith('/queue');
  const hasActiveAgentRun = activeAgentRuns.length > 0;

  useEffect(() => {
    if (!session?.accessToken) return;
    void refreshAgentRuns();
    const intervalMs = hasActiveAgentRun ? 3000 : isQueueRoute ? 6000 : 30_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshAgentRuns();
        if (hasActiveAgentRun) void refreshBadges();
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [session?.accessToken, isQueueRoute, hasActiveAgentRun, refreshAgentRuns, refreshBadges]);

  const handleAuthenticated = useCallback(
    async (nextSession: AuthSession) => {
      setShowSplash(false);
      setSession(nextSession);
      try {
        const res = await api.getProfile();
        const ready = Boolean(
          res.profile.fullName.trim() &&
            res.profile.email.trim() &&
            res.profile.phone.trim() &&
            res.profile.resumeFilename,
        );
        navigate(ready ? '/dashboard' : '/profile', { replace: true });
      } catch {
        navigate('/profile', { replace: true });
      }
    },
    [navigate],
  );

  const handleLogout = useCallback(() => {
    setShowSplash(false);
    setStoredSession(null);
    setSession(null);
    setProfile(null);
    setPlatforms([]);
    setSelectedPlatform(null);
    setRunnerState(EMPTY_RUNNER);
    setActiveAgentRuns([]);
    setWaitingCount(0);
    setDraftsCount(0);
    navigate('/login', { replace: true });
  }, [navigate]);

  const handleQuickSwitchPlatform = useCallback(
    async (platform: PlatformName) => {
      const res = await api.selectPlatform(platform);
      setPlatforms(res.platforms);
      setSelectedPlatform(platform);
      if (!location.pathname.startsWith('/queue')) {
        navigate(`/platform/${platform}`);
      }
    },
    [location.pathname, navigate],
  );

  const profileReady = Boolean(
    profile?.fullName.trim() &&
      profile?.email.trim() &&
      profile?.phone.trim() &&
      profile?.resumeFilename,
  );
  const defaultSignedInRoute = profileReady ? '/dashboard' : '/profile';

  const activeStep = getActiveStepFromPath(location.pathname);
  useEffect(() => {
    document.title = session ? PAGE_TITLES[activeStep] : 'Sign in — ApplyPilot';
  }, [session, activeStep]);

  const selectedPlatformName =
    platforms.find((p) => p.platform === selectedPlatform)?.meta.name ?? selectedPlatform;
  const totalAppliedCount = platforms.reduce((acc, p) => acc + p.counts.applied, 0);

  return (
    <MotionConfig reducedMotion="user">
      {showSplash && !session && (
        <SplashScreen
          beatMs={2650}
          ready={!bootstrapping}
          onComplete={handleSplashDone}
        />
      )}

      {!session ? (
        <Routes>
          <Route
            path="/login"
            element={
              <LoginPage
                introPlaying={showSplash}
                onAuthenticated={(next) => {
                  void handleAuthenticated(next);
                }}
              />
            }
          />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      ) : (
        <StepHeader
          email={session.email}
          fullName={profile?.fullName}
          activeStep={activeStep}
          selectedPlatform={selectedPlatform}
          selectedPlatformName={selectedPlatformName}
          profileReady={profileReady}
          waitingCount={waitingCount}
          draftsCount={draftsCount}
          totalAppliedCount={totalAppliedCount}
          onLogout={handleLogout}
        >
          {!profile ? (
            <div className="space-y-4 py-4" aria-label="Loading">
              <div className="gp-skeleton h-8 w-56" />
              <div className="gp-skeleton h-4 w-80 max-w-full" />
              <div className="grid gap-3 sm:grid-cols-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="gp-skeleton h-24" />
                ))}
              </div>
              <div className="gp-skeleton h-52 w-full" />
            </div>
          ) : (
            <Routes>
              <Route path="/" element={<Navigate to={defaultSignedInRoute} replace />} />
              <Route path="/login" element={<Navigate to={defaultSignedInRoute} replace />} />
              <Route
                path="/profile"
                element={
                  <ProfilePage
                    profile={profile}
                    onProfileUpdated={setProfile}
                    onContinueToPlatforms={() => navigate('/platforms')}
                  />
                }
              />
              <Route
                path="/platforms"
                element={
                  <PlatformSelectPage
                    platforms={platforms}
                    selectedPlatform={selectedPlatform}
                    onPlatformsUpdated={setPlatforms}
                    onPlatformChosen={(platform) => {
                      setSelectedPlatform(platform);
                      navigate(`/platform/${platform}`);
                    }}
                  />
                }
              />
              <Route
                path="/agent"
                element={
                  <AgentSmartRedirect
                    platforms={platforms}
                    selectedPlatform={selectedPlatform}
                  />
                }
              />
              <Route
                path="/queue"
                element={
                  <UnifiedQueueRoute
                    platforms={platforms}
                    profile={profile}
                    runnerState={runnerState}
                    activeAgentRuns={activeAgentRuns}
                    selectedPlatform={selectedPlatform}
                    onSwitchPlatform={handleQuickSwitchPlatform}
                    onRunnerSnapshot={setRunnerState}
                    onAgentRunsRefresh={refreshAgentRuns}
                  />
                }
              />
              <Route
                path="/platform/:platform"
                element={
                  <PlatformStudioRoute
                    platforms={platforms}
                    profile={profile}
                    selectedPlatform={selectedPlatform}
                    onSyncSelectedPlatform={setSelectedPlatform}
                    onSwitchPlatform={handleQuickSwitchPlatform}
                    onRefreshPlatforms={refreshPlatforms}
                  />
                }
              />
              <Route path="/platform/:platform/queue" element={<PlatformRedirectToQueue />} />
              <Route
                path="/dashboard"
                element={
                  <DashboardPage
                    firstName={profile.fullName.trim().split(/\s+/)[0]}
                    platforms={platforms}
                    onNavigateProfile={() => navigate('/profile')}
                    onNavigatePlatform={(p) => navigate(`/platform/${p}`)}
                  />
                }
              />
              <Route
                path="/settings"
                element={<SettingsPage platforms={platforms} profile={profile} />}
              />
              <Route
                path="/outreach"
                element={
                  <EmailOutreachPage
                    platforms={platforms}
                    profile={profile}
                    selectedPlatform={selectedPlatform}
                  />
                }
              />
              <Route path="*" element={<Navigate to={defaultSignedInRoute} replace />} />
            </Routes>
          )}
        </StepHeader>
      )}
    </MotionConfig>
  );
}
