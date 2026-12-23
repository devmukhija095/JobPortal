import { MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { api, ApiError, getStoredSession, setStoredSession } from './api/client';
import { SplashScreen } from './components/SplashScreen';
import { StepHeader, type AppStep } from './components/StepHeader';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { EmailOutreachPage } from './pages/EmailOutreachPage';
import { SettingsPage } from './pages/SettingsPage';
import { PlatformAgentStudioPage } from './pages/PlatformAgentStudioPage';
import { PlatformSelectPage } from './pages/PlatformSelectPage';
import { ProfilePage } from './pages/ProfilePage';
import { WorkspacePage } from './pages/WorkspacePage';
import type {
  AuthSession,
  CandidateProfile,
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

function isKnownPlatform(val: string | undefined): val is PlatformName {
  return Boolean(val && KNOWN_PLATFORMS.includes(val.toLowerCase() as PlatformName));
}

function getActiveStepFromPath(pathname: string): AppStep {
  if (pathname.startsWith('/dashboard')) return 'dashboard';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/profile')) return 'profile';
  if (pathname.startsWith('/outreach')) return 'outreach';
  if (pathname.startsWith('/platform/')) return 'workspace';
  return 'platforms';
}

interface PlatformRouteProps {
  mode: 'studio' | 'queue';
  platforms: PlatformSummary[];
  profile: CandidateProfile;
  runnerState: RunnerStateSnapshot;
  selectedPlatform: PlatformName | null;
  onSyncSelectedPlatform: (platform: PlatformName) => void;
  onSwitchPlatform: (platform: PlatformName) => Promise<void>;
  onRefreshPlatforms: () => Promise<void>;
  onRunnerSnapshot: (snapshot: RunnerStateSnapshot) => void;
}

function PlatformWorkspaceRoute({
  mode,
  platforms,
  profile,
  runnerState,
  selectedPlatform,
  onSyncSelectedPlatform,
  onSwitchPlatform,
  onRefreshPlatforms,
  onRunnerSnapshot,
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
    <div className="mx-auto w-full max-w-[1520px] px-4 pb-6 pt-1 sm:px-6">
      {mode === 'studio' ? (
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
      ) : (
        <WorkspacePage
          platform={normalized}
          platforms={platforms}
          profile={profile}
          runnerState={runnerState}
          onChangePlatform={(p) => {
            void onSwitchPlatform(p);
          }}
          onRunnerSnapshot={onRunnerSnapshot}
        />
      )}
    </div>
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
  const [bootstrapping, setBootstrapping] = useState(true);

  const [showSplash, setShowSplash] = useState(() => !getStoredSession());

  const handleSplashDone = useCallback(() => {
    setShowSplash(false);
  }, []);

  const refreshPlatforms = useCallback(async () => {
    const refreshed = await api.getPlatforms();
    setPlatforms(refreshed.platforms);
  }, []);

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

  const isQueueRoute = location.pathname.endsWith('/queue');
  const hasActiveBatchRun =
    runnerState.run?.status === 'running' ||
    runnerState.run?.status === 'waiting_captcha' ||
    runnerState.run?.status === 'waiting_login' ||
    runnerState.run?.status === 'waiting_review';

  useEffect(() => {
    if (!session?.accessToken) return;
    if (isQueueRoute && !hasActiveBatchRun) {
      api.runnerStatus().then(setRunnerState).catch(() => undefined);
      return;
    }
    if (!hasActiveBatchRun) return;
    const unsubscribe = api.subscribeRunnerEvents((snapshot) => {
      setRunnerState(snapshot);
    });
    return () => unsubscribe();
  }, [session?.accessToken, isQueueRoute, hasActiveBatchRun]);

  const handleAuthenticated = useCallback(
    (nextSession: AuthSession) => {
      setShowSplash(false);
      setSession(nextSession);
      navigate('/profile', { replace: true });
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
    navigate('/login', { replace: true });
  }, [navigate]);

  const handleQuickSwitchPlatform = useCallback(
    async (platform: PlatformName) => {
      const res = await api.selectPlatform(platform);
      setPlatforms(res.platforms);
      setSelectedPlatform(platform);
      navigate(`/platform/${platform}`);
    },
    [navigate],
  );

  const profileReady = Boolean(
    profile?.fullName.trim() &&
      profile?.email.trim() &&
      profile?.phone.trim() &&
      profile?.resumeFilename,
  );
  const defaultSignedInRoute = profileReady ? '/dashboard' : '/profile';

  const activeStep = getActiveStepFromPath(location.pathname);
  const selectedPlatformName =
    platforms.find((p) => p.platform === selectedPlatform)?.meta.name ?? selectedPlatform;
  const totalAppliedCount = platforms.reduce((acc, p) => acc + p.counts.applied, 0);

  return (
    <MotionConfig reducedMotion="user">
      {showSplash && !session && (
        <SplashScreen
          mode="login"
          message="Preparing your live ApplyPilot career desk…"
          beatMs={2650}
          ready={!bootstrapping}
          onComplete={handleSplashDone}
        />
      )}

      {!session ? (
        <Routes>
          <Route
            path="/login"
            element={<LoginPage onAuthenticated={handleAuthenticated} />}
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
          totalAppliedCount={totalAppliedCount}
          onLogout={handleLogout}
        >
          {!profile ? (
            <div className="mx-auto max-w-5xl space-y-5 px-4 py-8 sm:px-6">
              <div className="ap-card space-y-3 p-8">
                <div className="gp-skeleton h-4 w-44" />
                <div className="gp-skeleton h-8 w-72" />
                <div className="gp-skeleton h-3 w-96 max-w-full" />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="ap-card space-y-2.5 p-6">
                    <div className="gp-skeleton h-4 w-28" />
                    <div className="gp-skeleton h-8 w-20" />
                    <div className="gp-skeleton h-3 w-full" />
                  </div>
                ))}
              </div>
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
                path="/platform/:platform"
                element={
                  <PlatformWorkspaceRoute
                    mode="studio"
                    platforms={platforms}
                    profile={profile}
                    runnerState={runnerState}
                    selectedPlatform={selectedPlatform}
                    onSyncSelectedPlatform={setSelectedPlatform}
                    onSwitchPlatform={handleQuickSwitchPlatform}
                    onRefreshPlatforms={refreshPlatforms}
                    onRunnerSnapshot={setRunnerState}
                  />
                }
              />
              <Route
                path="/platform/:platform/queue"
                element={
                  <PlatformWorkspaceRoute
                    mode="queue"
                    platforms={platforms}
                    profile={profile}
                    runnerState={runnerState}
                    selectedPlatform={selectedPlatform}
                    onSyncSelectedPlatform={setSelectedPlatform}
                    onSwitchPlatform={handleQuickSwitchPlatform}
                    onRefreshPlatforms={refreshPlatforms}
                    onRunnerSnapshot={setRunnerState}
                  />
                }
              />
              <Route
                path="/dashboard"
                element={
                  <DashboardPage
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
