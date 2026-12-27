import { Cookie, RotateCw, ScanSearch, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../api/client';
import { AgentConfigModal } from '../components/AgentConfigModal';
import { AgentTrainingModal } from '../components/AgentTrainingModal';
import { BrandMark } from '../components/BrandMark';
import { PlatformBadge } from '../components/PlatformBadge';
import { StepList, StepRing } from '../components/RunProgress';
import { currentPlanStep } from '../lib/run-steps';
import { motionTokens, springs } from '../lib/motion-tokens';
import type {
  AgentConfigView,
  AgentCursorState,
  AgentPlanStep,
  AgentProviderId,
  AgentRequirements,
  AgentSessionSnapshot,
  AgentStreamEvent,
  CandidateProfile,
  JobOpening,
  PlatformName,
  PlatformSummary,
} from '../types';

const PROVIDER_DISPLAY: Record<AgentProviderId, string> = {
  builtin: 'Built-in Agent',
  claude: 'Claude API',
  antigravity: 'Antigravity',
  openai: 'OpenAI GPT',
  cursor: 'Cursor Agent',
  custom: 'Custom Agent',
};

interface PlatformAgentStudioPageProps {
  platform: PlatformName;
  platforms: PlatformSummary[];
  platformSummary: PlatformSummary | null;
  profile: CandidateProfile;
  onBackToPlatforms: () => void;
  onSwitchPlatform: (platform: PlatformName) => void;
  onPlatformsRefresh: () => Promise<void>;
}

const VIEWPORT_W = 1280;
const VIEWPORT_H = 800;

function statusBadgeConfig(status: AgentSessionSnapshot['status']): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'working':
      return {
        label: 'Working',
        classes: 'bg-sky-soft text-sky-ink',
      };
    case 'waiting_captcha':
      return {
        label: 'CAPTCHA to solve',
        classes: 'bg-need text-need-ink',
      };
    case 'waiting_login':
      return {
        label: 'Sign in needed',
        classes: 'bg-need text-need-ink',
      };
    case 'waiting_review':
      return {
        label: 'Ready to check',
        classes: 'bg-need text-need-ink',
      };
    case 'connecting':
      return {
        label: 'Starting',
        classes: 'bg-soft text-nav',
      };
    case 'error':
      return {
        label: 'Needs a look',
        classes: 'bg-bad text-bad-ink',
      };
    default:
      return {
        label: 'Ready',
        classes: 'bg-ok text-ok-ink',
      };
  }
}

/** Short words beside each step of the agent's plan. */
const PLAN_NOTE: Record<AgentPlanStep['status'], string | undefined> = {
  pending: undefined,
  in_progress: 'Now',
  done: 'Done',
  paused: 'Your turn',
  failed: 'Stopped',
};

const GATE_TITLE: Partial<Record<AgentSessionSnapshot['status'], string>> = {
  waiting_captcha: 'Please solve the CAPTCHA',
  waiting_login: 'Please sign in',
  waiting_review: 'Check it before it goes',
};

export function PlatformAgentStudioPage({
  platform,
  platforms,
  platformSummary,
  profile,
  onBackToPlatforms,
  onSwitchPlatform,
  onPlatformsRefresh,
}: PlatformAgentStudioPageProps) {
  const [snapshot, setSnapshot] = useState<AgentSessionSnapshot | null>(null);
  const [hasFirstFrame, setHasFirstFrame] = useState(false);
  const [cursor, setCursor] = useState<AgentCursorState>({
    visible: false,
    x: 640,
    y: 400,
    clicking: false,
    mode: 'idle',
    label: 'Ready',
    highlightBox: null,
  });
  const [urlInput, setUrlInput] = useState<string>(platformSummary?.meta.loginUrl ?? '');
  const [chatInput, setChatInput] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [viewportFocused, setViewportFocused] = useState(false);
  const [sendingChat, setSendingChat] = useState(false);
  const [editingReqs, setEditingReqs] = useState(false);
  const [reqDraft, setReqDraft] = useState<Partial<AgentRequirements>>({});
  const [showQueueDrawer, setShowQueueDrawer] = useState(false);
  const [selectedDrawerIds, setSelectedDrawerIds] = useState<Set<string>>(new Set());
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [trainingModalOpen, setTrainingModalOpen] = useState(false);
  const [trainedCount, setTrainedCount] = useState(0);
  const [agentConfig, setAgentConfig] = useState<AgentConfigView | null>(null);
  const [jobs, setJobs] = useState<JobOpening[]>([]);
  const [newJobTitle, setNewJobTitle] = useState('');
  const [newJobUrl, setNewJobUrl] = useState('');
  const [toastError, setToastError] = useState('');
  const [toastInfo, setToastInfo] = useState('');
  const [cookieModalOpen, setCookieModalOpen] = useState(false);
  const [cookieInput, setCookieInput] = useState('');
  const [importingCookies, setImportingCookies] = useState(false);
  const [restartingBrowser, setRestartingBrowser] = useState(false);
  const [slowLoadHint, setSlowLoadHint] = useState(false);
  const [showDomMarks, setShowDomMarks] = useState(false);
  const [domMarksLoading, setDomMarksLoading] = useState(false);
  const [domArchetype, setDomArchetype] = useState('');
  const [domElements, setDomElements] = useState<
    Array<{
      id: number;
      tag: string;
      type: string;
      text: string;
      label: string;
      required: boolean;
      value: string;
      inViewport: boolean;
      isApplyAction: boolean;
      box: { x: number; y: number; width: number; height: number };
    }>
  >([]);

  const wsRef = useRef<WebSocket | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const pendingFrameRef = useRef<string | null>(null);
  const frameRafRef = useRef<number>(0);
  const frameSeqRef = useRef<number>(0);
  const hasFirstFrameRef = useRef<boolean>(false);
  const urlInputFocusedRef = useRef<boolean>(false);
  const isMouseDownRef = useRef<boolean>(false);
  const lastMouseMoveSentRef = useRef<number>(0);
  const lastJobsSyncRef = useRef<{ extracted: number; completed: number }>({
    extracted: 0,
    completed: -1,
  });

  const paintFrameNow = useCallback((b64: string) => {
    const canvas = canvasRef.current;
    if (!canvas || !b64) return;
    const seq = ++frameSeqRef.current;

    const markFirstFrame = () => {
      if (!hasFirstFrameRef.current) {
        hasFirstFrameRef.current = true;
        setHasFirstFrame(true);
      }
    };

    if (typeof createImageBitmap === 'function') {
      try {
        const raw = window.atob(b64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'image/jpeg' });
        void createImageBitmap(blob)
          .then((bmp) => {
            if (seq < frameSeqRef.current - 2) {
              bmp.close();
              return;
            }
            const ctx = canvasRef.current?.getContext('2d');
            if (ctx) {
              ctx.drawImage(bmp, 0, 0, VIEWPORT_W, VIEWPORT_H);
              markFirstFrame();
            }
            bmp.close();
          })
          .catch(() => undefined);
        return;
      } catch {
        // fallback to Image element below
      }
    }

    const img = new Image();
    img.onload = () => {
      if (seq < frameSeqRef.current - 2) return;
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, VIEWPORT_W, VIEWPORT_H);
      markFirstFrame();
    };
    img.src = `data:image/jpeg;base64,${b64}`;
  }, []);

  const scheduleCanvasFrame = useCallback(
    (b64: string) => {
      pendingFrameRef.current = b64;
      if (!frameRafRef.current) {
        frameRafRef.current = window.requestAnimationFrame(() => {
          frameRafRef.current = 0;
          if (pendingFrameRef.current) {
            paintFrameNow(pendingFrameRef.current);
            pendingFrameRef.current = null;
          }
        });
      }
    },
    [paintFrameNow],
  );

  const loadJobs = useCallback(async () => {
    try {
      const res = await api.listJobs(platform);
      setJobs(res.jobs);
    } catch {
      // ignore transient errors
    }
  }, [platform]);

  useEffect(() => {
    void loadJobs();
    setSelectedDrawerIds(new Set());
    api
      .agentGetConfig()
      .then((res) => setAgentConfig(res.config))
      .catch(() => undefined);
    api
      .agentListTraining()
      .then((res) => setTrainedCount(res.rules.length))
      .catch(() => undefined);
  }, [loadJobs]);

  useEffect(() => {
    hasFirstFrameRef.current = false;
    pendingFrameRef.current = null;
    setSnapshot(null);
    setUrlInput(platforms.find((p) => p.platform === platform)?.meta.loginUrl ?? '');
    setHasFirstFrame(false);
    setSlowLoadHint(false);
    setToastError('');
    setToastInfo('');
    setCookieModalOpen(false);
    setCookieInput('');
    setRestartingBrowser(false);
    setShowDomMarks(false);
    setDomElements([]);
    setDomArchetype('');
    lastJobsSyncRef.current = { extracted: 0, completed: -1 };
    const timer = window.setTimeout(() => {
      if (!hasFirstFrameRef.current) setSlowLoadHint(true);
    }, 6000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform]);

  useEffect(() => {
    // Scroll the chat only. scrollIntoView would move the whole page too.
    const list = chatListRef.current;
    list?.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  }, [snapshot?.messages.length]);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;
    let connectTimer: number | null = null;
    let heartbeatTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      const ws = new WebSocket(api.agentWsUrl(platform));
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        setWsConnected(true);
        setToastError('');
        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        heartbeatTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const event = JSON.parse(evt.data as string) as AgentStreamEvent;
          if (event.type === 'pong') return;
          if (event.type === 'snapshot') {
            setSnapshot(event.snapshot);
            setCursor(event.snapshot.cursor);
            if (event.snapshot.latestFrame) {
              paintFrameNow(event.snapshot.latestFrame);
            }
            if (event.snapshot.currentUrl && !urlInputFocusedRef.current) {
              setUrlInput(event.snapshot.currentUrl);
            }
          } else if (event.type === 'state') {
            setSnapshot((prev) => ({
              ...event.snapshot,
              latestFrame: prev?.latestFrame ?? null,
            }));
            setCursor(event.snapshot.cursor);
            if (event.snapshot.currentUrl && !urlInputFocusedRef.current) {
              setUrlInput(event.snapshot.currentUrl);
            }
            const nextCompleted = event.snapshot.batchQueue?.completed ?? -1;
            const prevSync = lastJobsSyncRef.current;
            if (
              event.snapshot.extractedCount > prevSync.extracted ||
              nextCompleted !== prevSync.completed
            ) {
              lastJobsSyncRef.current = {
                extracted: event.snapshot.extractedCount,
                completed: nextCompleted,
              };
              void loadJobs();
            }
          } else if (event.type === 'frame') {
            scheduleCanvasFrame(event.data);
            if (!urlInputFocusedRef.current && event.url) {
              setUrlInput((prev) => (prev !== event.url ? event.url : prev));
            }
          } else if (event.type === 'cursor') {
            setCursor(event.cursor);
          } else if (event.type === 'error') {
            setToastError(event.error);
          }
        } catch {
          // ignore malformed stream frame
        }
      };

      ws.onclose = () => {
        if (heartbeatTimer) {
          window.clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (disposed) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 1800);
      };

      ws.onerror = () => {
        if (!disposed) setWsConnected(false);
      };
    };

    connectTimer = window.setTimeout(connect, 40);

    return () => {
      disposed = true;
      if (connectTimer) window.clearTimeout(connectTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (frameRafRef.current) window.cancelAnimationFrame(frameRafRef.current);
      const activeWs = wsRef.current;
      wsRef.current = null;
      if (activeWs && activeWs.readyState === WebSocket.OPEN) {
        activeWs.close();
      }
    };
  }, [platform, loadJobs, paintFrameNow, scheduleCanvasFrame]);

  const sendWs = useCallback((payload: unknown): boolean => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const toViewportCoords = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = viewportRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = Math.max(0, Math.min(VIEWPORT_W - 1, Math.round(((clientX - rect.left) / rect.width) * VIEWPORT_W)));
    const y = Math.max(0, Math.min(VIEWPORT_H - 1, Math.round(((clientY - rect.top) / rect.height) * VIEWPORT_H)));
    return { x, y };
  };

  const handleViewportMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    viewportRef.current?.focus();
    setViewportFocused(true);
    const coords = toViewportCoords(e.clientX, e.clientY);
    if (!coords) return;
    isMouseDownRef.current = true;
    sendWs({
      type: 'mouse',
      action: 'down',
      x: coords.x,
      y: coords.y,
      button: e.button === 2 ? 'right' : 'left',
    });
  };

  const handleViewportMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (!isMouseDownRef.current && now - lastMouseMoveSentRef.current < 75) return;
    if (isMouseDownRef.current && now - lastMouseMoveSentRef.current < 35) return;
    const coords = toViewportCoords(e.clientX, e.clientY);
    if (!coords) return;
    lastMouseMoveSentRef.current = now;
    sendWs({ type: 'mouse', action: 'move', x: coords.x, y: coords.y });
  };

  const handleViewportMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isMouseDownRef.current) return;
    isMouseDownRef.current = false;
    const coords = toViewportCoords(e.clientX, e.clientY);
    if (!coords) return;
    sendWs({
      type: 'mouse',
      action: 'up',
      x: coords.x,
      y: coords.y,
      button: e.button === 2 ? 'right' : 'left',
    });
    if (showDomMarks) {
      window.setTimeout(() => {
        void refreshDomMarks();
      }, 450);
    }
  };

  const handleViewportDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const coords = toViewportCoords(e.clientX, e.clientY);
    if (!coords) return;
    sendWs({ type: 'mouse', action: 'dblclick', x: coords.x, y: coords.y, button: 'left' });
  };

  const refreshDomMarks = useCallback(async () => {
    setDomMarksLoading(true);
    try {
      const res = await api.agentDomMap(platform);
      setDomElements(res.elements.filter((el) => el.inViewport));
      setDomArchetype(res.archetype);
    } catch {
      setToastError('Unable to scan element marks on this page.');
    } finally {
      setDomMarksLoading(false);
    }
  }, [platform]);

  const handleToggleDomMarks = async () => {
    if (showDomMarks) {
      setShowDomMarks(false);
      return;
    }
    setShowDomMarks(true);
    await refreshDomMarks();
  };

  const handleViewportPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const pasted = e.clipboardData?.getData('text');
    if (pasted) {
      e.preventDefault();
      sendWs({ type: 'key', action: 'type', text: pasted });
    }
  };

  const handleViewportWheelRef = useRef<(e: WheelEvent) => void>(() => {});
  handleViewportWheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const coords = toViewportCoords(e.clientX, e.clientY);
    sendWs({
      type: 'wheel',
      deltaX: Math.round(e.deltaX),
      deltaY: Math.round(e.deltaY),
      x: coords?.x,
      y: coords?.y,
    });
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => handleViewportWheelRef.current(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  const handleViewportKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || (e.ctrlKey && e.key.toLowerCase() === 'r')) return;

    const specialKeys = [
      'Enter',
      'Backspace',
      'Tab',
      'Escape',
      'Delete',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
    ];

    if (e.ctrlKey) {
      const k = e.key.toLowerCase();
      if (['a', 'c', 'x', 'z', 'y'].includes(k)) {
        e.preventDefault();
        sendWs({ type: 'key', action: 'press', key: `Control+${k.toUpperCase()}` });
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        sendWs({ type: 'key', action: 'press', key: 'Control+Backspace' });
        return;
      }
    }

    if (e.shiftKey && e.key === 'Tab') {
      e.preventDefault();
      sendWs({ type: 'key', action: 'press', key: 'Shift+Tab' });
      return;
    }

    if (specialKeys.includes(e.key)) {
      e.preventDefault();
      sendWs({ type: 'key', action: 'press', key: e.key });
      return;
    }

    if (e.key === ' ') {
      e.preventDefault();
      sendWs({ type: 'key', action: 'type', text: ' ' });
      return;
    }

    if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      sendWs({ type: 'key', action: 'type', text: e.key });
    }
  };

  const handleNavigate = async (targetUrl?: string) => {
    const dest = (targetUrl ?? urlInput).trim();
    if (!dest) return;
    setToastError('');
    try {
      if (sendWs({ type: 'navigate', url: dest })) return;
      const res = await api.agentNavigate(platform, dest);
      setSnapshot(res.snapshot);
      if (res.snapshot.latestFrame) paintFrameNow(res.snapshot.latestFrame);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to navigate');
    }
  };

  const handleChatSend = async (customText?: string) => {
    const msg = (customText ?? chatInput).trim();
    if (!msg) return;
    if (!customText) setChatInput('');
    setToastError('');
    // Stream over live WebSocket when connected so thoughts/cursor/actions appear immediately!
    if (sendWs({ type: 'chat', message: msg })) {
      return;
    }
    setSendingChat(true);
    try {
      const res = await api.agentChat(platform, msg);
      setSnapshot(res.snapshot);
      if (res.snapshot.latestFrame) paintFrameNow(res.snapshot.latestFrame);
      setCursor(res.snapshot.cursor);
      void loadJobs();
      void onPlatformsRefresh();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Agent command failed');
    } finally {
      setSendingChat(false);
    }
  };

  const handleSaveSession = async () => {
    setToastError('');
    try {
      const res = await api.agentSaveSession(platform);
      setSnapshot(res.snapshot);
      await onPlatformsRefresh();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Could not save session');
    }
  };

  const handleRestartBrowser = async () => {
    setToastError('');
    setToastInfo('');
    setRestartingBrowser(true);
    hasFirstFrameRef.current = false;
    setHasFirstFrame(false);
    setSlowLoadHint(false);
    setSnapshot(null);
    try {
      const res = await api.agentRestart(platform);
      setSnapshot((prev) => prev ?? res.snapshot);
      if (!hasFirstFrameRef.current && res.snapshot.latestFrame) {
        paintFrameNow(res.snapshot.latestFrame);
      }
      setToastInfo(`Restarted ${platformSummary?.meta.name ?? platform} browser session cleanly.`);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to restart browser');
    } finally {
      setRestartingBrowser(false);
    }
  };

  const handleImportSessionCookies = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cookieInput.trim()) return;
    setToastError('');
    setToastInfo('');
    setImportingCookies(true);
    try {
      const res = await api.agentImportSession(platform, cookieInput);
      setSnapshot(res.snapshot);
      if (res.snapshot.latestFrame) paintFrameNow(res.snapshot.latestFrame);
      setCookieModalOpen(false);
      setCookieInput('');
      setToastInfo(
        `Synced ${res.importedCount} Chrome cookie(s) for ${platformSummary?.meta.name ?? platform} into your database and reloaded the session.`,
      );
      await onPlatformsRefresh();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Could not import cookies');
    } finally {
      setImportingCookies(false);
    }
  };

  const handleContinue = async () => {
    setToastError('');
    try {
      const res = await api.agentContinue(platform);
      setSnapshot(res.snapshot);
      if (res.snapshot.latestFrame) paintFrameNow(res.snapshot.latestFrame);
      void loadJobs();
      void onPlatformsRefresh();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to continue');
    }
  };

  const handleFocusQueuedJob = async (jobId: string) => {
    setToastError('');
    try {
      const res = await api.agentFocusJob(platform, jobId);
      setSnapshot(res.snapshot);
      if (res.snapshot.latestFrame) paintFrameNow(res.snapshot.latestFrame);
      setCursor(res.snapshot.cursor);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to switch job tab');
    }
  };

  const handleApplyQueuedIds = async (jobIds: string[]) => {
    if (jobIds.length === 0) return;
    setToastError('');
    try {
      const res = await api.agentApplyJobs(platform, {
        jobIds,
        pauseBeforeSubmit: reqs.pauseBeforeSubmit,
      });
      setSnapshot(res.snapshot);
      setCursor(res.snapshot.cursor);
      setShowQueueDrawer(false);
      setSelectedDrawerIds(new Set());
      void loadJobs();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to run agent on job');
    }
  };

  const handleSkipQueuedJob = async () => {
    setToastError('');
    try {
      const res = await api.agentSkipJob(platform);
      setSnapshot(res.snapshot);
      setCursor(res.snapshot.cursor);
      void loadJobs();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to skip queued job');
    }
  };

  const handleStop = async () => {
    try {
      const res = await api.agentStop(platform);
      setSnapshot(res.snapshot);
      setCursor(res.snapshot.cursor);
    } catch {
      // ignore
    }
  };

  const handlePopout = async () => {
    setToastError('');
    setToastInfo('');
    try {
      const res = await api.agentPopout(platform);
      if (!res.opened) {
        setToastInfo(res.message);
        viewportRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        viewportRef.current?.focus();
      }
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to launch Chrome window');
    }
  };

  const handleSaveRequirements = async () => {
    try {
      const res = await api.agentUpdateRequirements(platform, reqDraft);
      setSnapshot(res.snapshot);
      setEditingReqs(false);
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to update requirements');
    }
  };

  const handleAddManualJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newJobTitle.trim() || !newJobUrl.trim()) return;
    try {
      await api.addJob({
        platform,
        title: newJobTitle.trim(),
        jobUrl: newJobUrl.trim(),
      });
      setNewJobTitle('');
      setNewJobUrl('');
      await loadJobs();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Invalid job link');
    }
  };

  const statusMeta = statusBadgeConfig(snapshot?.status ?? 'connecting');
  const reqs = snapshot?.requirements ?? {
    targetRole: profile.preferredRoles[0] || profile.headline || 'Software Engineer',
    location: profile.preferredLocations[0] || profile.location || 'Bengaluru',
    minSalary: profile.expectedCtc || 'Not set',
    noticePeriod: profile.noticePeriod || '30 days',
    workMode: 'Hybrid / Remote',
    autoFillProfile: true,
    pauseOnCaptcha: true,
    pauseBeforeSubmit: true,
    maxJobsPerBatch: 5,
    customNotes: '',
  };

  const parallelWorkers = snapshot?.batchQueue?.parallelWorkers ?? [];
  const hasParallelTabs = parallelWorkers.length > 1;
  const plan = snapshot?.plan ?? [];
  const planStep = currentPlanStep(plan);
  const queuedIds = jobs.filter((j) => j.status === 'queued').map((j) => j.id);

  return (
    <>
      <div className="gp-animate-fade-up flex flex-col gap-3.5">
        <header className="ap-page-head">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={onBackToPlatforms} title="All job sites" aria-label="All job sites" className="rounded-full">
              <PlatformBadge platform={platform} />
            </button>
            <div className="min-w-0">
              <h1 className="truncate">{snapshot?.batchQueue?.activeJobTitle || (platformSummary?.meta.name ?? platform)}</h1>
              <p className="flex flex-wrap items-center gap-2">
                <span className={`ap-chip ${statusMeta.classes}`}>{statusMeta.label}</span>
                {snapshot?.batchQueue && (
                  <span>
                    Job {Math.min(snapshot.batchQueue.completed + 1, snapshot.batchQueue.total)} of {snapshot.batchQueue.total}
                  </span>
                )}
                <span>{wsConnected ? 'Live view is on' : 'Reconnecting to the browser'}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Switch job site"
              value={platform}
              onChange={(e) => onSwitchPlatform(e.target.value as PlatformName)}
              className="ap-field !w-auto"
            >
              {platforms.map((p) => (
                <option key={p.platform} value={p.platform}>
                  {p.meta.name}
                </option>
              ))}
            </select>
            <button type="button" onClick={() => setShowQueueDrawer(true)} className="ap-btn ap-btn-secondary">
              Saved jobs ({jobs.length})
            </button>
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <nav className="ap-tabs" aria-label="Agent views">
            <NavLink to={`/platform/${platform}`} end className="ap-tab">
              Live browser
            </NavLink>
            <NavLink to={`/platform/${platform}/queue`} className="ap-tab">
              Job queue
            </NavLink>
            <NavLink to={`/outreach?platform=${platform}`} className="ap-tab">
              Email outreach
            </NavLink>
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setAgentModalOpen(true)} className="ap-btn ap-btn-sm ap-btn-secondary">
              AI engine: {PROVIDER_DISPLAY[agentConfig?.provider ?? snapshot?.activeProvider ?? 'builtin']}
            </button>
            <button type="button" onClick={() => setTrainingModalOpen(true)} className="ap-btn ap-btn-sm ap-btn-secondary">
              Trained answers ({trainedCount})
            </button>
          </div>
        </div>

        {toastError && (
          <div className="flex items-center justify-between rounded-[24px] bg-bad px-4 py-2.5 text-xs text-bad-ink">
            <span>{toastError}</span>
            <button type="button" onClick={() => setToastError('')} className="font-semibold underline">
              Dismiss
            </button>
          </div>
        )}

        {toastInfo && (
          <div className="flex items-center justify-between rounded-[24px] bg-peach px-4 py-2.5 text-xs text-link">
            <span>{toastInfo}</span>
            <button type="button" onClick={() => setToastInfo('')} className="font-semibold underline">
              Dismiss
            </button>
          </div>
        )}

        {/* BORDERLESS AI COCKPIT SPLIT VIEW */}
        <div className="grid items-start gap-5 xl:grid-cols-12">
          {/* LEFT PANE: Minimal Light Viewport Stage + Parallel Tabs */}
          <section className="ap-card flex flex-col overflow-hidden xl:col-span-7">
            {/* Attached Parallel Worker Tabs when 2–10 concurrent tabs run */}
            {snapshot?.batchQueue && (hasParallelTabs || !snapshot.pauseReason) && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-well px-3 pt-2.5 text-xs">
                <div className="ap-scroll flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {hasParallelTabs ? (
                    parallelWorkers.map((w, idx) => {
                      const isActive = snapshot.batchQueue?.activeJobId === w.jobId;
                      const dotTone =
                        w.status === 'applied'
                          ? 'bg-pri'
                          : w.status === 'waiting_review'
                            ? 'bg-pri'
                            : w.status === 'needs_confirmation'
                              ? 'bg-sky'
                              : w.status === 'waiting_captcha' || w.status === 'waiting_login'
                              ? 'bg-pri'
                              : w.status === 'failed' || w.status === 'skipped'
                                ? 'bg-bad-ink'
                                : 'bg-pri animate-pulse';
                      return (
                        <button
                          key={w.jobId}
                          type="button"
                          onClick={() => void handleFocusQueuedJob(w.jobId)}
                          title={`${w.jobTitle} — ${w.detail || w.status}`}
                          className={`inline-flex max-w-[165px] shrink-0 items-center gap-1.5 rounded-t-xl px-3 py-1.5 text-xs font-semibold transition ${
                            isActive
                              ? 'bg-white text-ink shadow-2xs'
                              : 'bg-white/45 text-nav hover:bg-white/80 hover:text-ink'
                          }`}
                        >
                          <span className={`h-2 w-2 shrink-0 rounded-full ${dotTone}`} />
                          <span className="truncate">
                            {idx + 1}. {w.jobTitle}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="pb-2 text-xs font-semibold text-link">
                      Running {snapshot.batchQueue.completed + 1}/{snapshot.batchQueue.total}:{' '}
                      {snapshot.batchQueue.activeJobTitle || 'Opening job...'}
                    </div>
                  )}
                </div>

                <span className="pb-2 text-xs font-semibold text-link tabular-nums">
                  {hasParallelTabs
                    ? `${parallelWorkers.filter((w) => ['waiting_review', 'needs_confirmation', 'applied', 'waiting_captcha'].includes(w.status)).length}/${snapshot.batchQueue.total} ready`
                    : 'Parallel Mode'}
                </span>
              </div>
            )}

            {/* Borderless Minimal Address Bar */}
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-[#E6E9EC] px-3.5 py-2.5">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="Back"
                  onClick={() => sendWs({ type: 'history', dir: 'back' })}
                  className="rounded-full p-2.5 text-off transition hover:bg-soft hover:text-link"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-none stroke-current stroke-[2]">
                    <path d="M10 3L5 8l5 5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  title="Forward"
                  onClick={() => sendWs({ type: 'history', dir: 'forward' })}
                  className="rounded-full p-2.5 text-off transition hover:bg-soft hover:text-link"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-none stroke-current stroke-[2]">
                    <path d="M6 3l5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  title="Reload"
                  onClick={() => sendWs({ type: 'history', dir: 'reload' })}
                  className="rounded-full p-2.5 text-off transition hover:bg-soft hover:text-link"
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 fill-none stroke-current stroke-[1.8]">
                    <path d="M13.5 8a5.5 5.5 0 1 1-1.4-3.7" strokeLinecap="round" />
                    <path d="M13.5 2.8v2.7h-2.7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleNavigate();
                }}
                className="flex min-w-[220px] flex-1 items-center rounded-full bg-white px-3 py-1 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-pri-line"
              >
                <span className="mr-2 h-2 w-2 shrink-0 rounded-full bg-ok-dot" />
                <input
                  type="text"
                  value={urlInput}
                  onFocus={() => {
                    urlInputFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    urlInputFocusedRef.current = false;
                  }}
                  onChange={(e) => setUrlInput(e.target.value)}
                  aria-label="Browser URL"
                  className="min-w-0 flex-1 bg-transparent text-xs text-nav focus:outline-none"
                  placeholder="https://..."
                />
                <button
                  type="submit"
                  className="ml-2 rounded-full px-2.5 py-1 text-xs font-semibold text-link hover:bg-peach"
                >
                  Go
                </button>
              </form>
              <span className="h-0 basis-full" aria-hidden="true" />

              <button
                type="button"
                onClick={handleSaveSession}
                className="ap-btn ap-btn-sm ap-btn-secondary"
              >
                {snapshot?.sessionSaved ? 'Login saved' : 'Save login'}
              </button>

              <button
                type="button"
                onClick={() => void handleToggleDomMarks()}
                title="Toggle live Set-of-Marks element overlay (shows what the agent sees)"
                aria-pressed={showDomMarks}
                className={`ap-btn ap-btn-sm ap-btn-secondary ${showDomMarks ? 'border-pri-line' : ''}`}
              >
                <ScanSearch className={`h-3.5 w-3.5 ${domMarksLoading ? 'animate-pulse' : ''}`} />
                <span>{showDomMarks ? `Hide marks (${domElements.length})` : 'Show what the agent sees'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCookieModalOpen(true)}
                title="Already logged in inside your own Chrome? Paste cookies JSON or Cookie header to bypass cloud login checks."
                className="ap-btn ap-btn-sm ap-btn-secondary"
              >
                <Cookie className="h-3.5 w-3.5" />
                <span>Use my Chrome login</span>
              </button>

              <button
                type="button"
                disabled={restartingBrowser}
                onClick={handleRestartBrowser}
                title="Restart browser session if page stops responding"
                className="inline-flex items-center gap-1 rounded-full bg-soft p-2.5 text-xs font-semibold text-nav transition hover:bg-track hover:text-link disabled:opacity-50"
              >
                <RotateCw className={`h-3.5 w-3.5 ${restartingBrowser ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handlePopout}
                title="Open external desktop Chrome (when running locally) or focus live Studio browser"
                className="ap-btn ap-btn-sm ap-btn-secondary"
              >
                Open in a window
              </button>
            </div>

            {/* Airy Soft-Framed Live 1280x800 Viewport */}
            <div className="relative flex flex-col items-center bg-soft p-2.5">
              <div
                ref={viewportRef}
                tabIndex={0}
                onMouseDown={handleViewportMouseDown}
                onMouseMove={handleViewportMouseMove}
                onMouseUp={handleViewportMouseUp}
                onMouseLeave={() => {
                  isMouseDownRef.current = false;
                }}
                onDoubleClick={handleViewportDoubleClick}
                onKeyDown={handleViewportKeyDown}
                onPaste={handleViewportPaste}
                onBlur={() => {
                  isMouseDownRef.current = false;
                  setViewportFocused(false);
                }}
                className={`relative aspect-[16/10] w-full max-w-[1280px] cursor-crosshair select-none overflow-hidden rounded-[14px] bg-white outline-none transition ${
                  viewportFocused ? 'ring-2 ring-pri-line' : 'ring-1 ring-line'
                }`}
              >
                <canvas
                  ref={canvasRef}
                  width={VIEWPORT_W}
                  height={VIEWPORT_H}
                  aria-label={`${platformSummary?.meta.name ?? platform} live browser`}
                  className="block h-full w-full object-fill"
                />
                {!hasFirstFrame && (
                  <div className="absolute inset-0 flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-white to-soft p-6 text-center">
                    <div className="h-9 w-9 animate-spin rounded-full border-3 border-pri-line border-t-pri-line" />
                    <div>
                      <div className="text-sm font-semibold text-ink">
                        Opening {platformSummary?.meta.name ?? platform}…
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        Preparing live interactive viewport (1280×800)
                      </p>
                    </div>
                    {slowLoadHint && (
                      <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={handleRestartBrowser}
                          className="ap-btn ap-btn-sm ap-btn-primary"
                        >
                          Retry Browser Launch
                        </button>
                        <button
                          type="button"
                          onClick={() => setCookieModalOpen(true)}
                          className="ap-btn ap-btn-sm ap-btn-secondary"
                        >
                          Sync Chrome Session
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {showDomMarks && domElements.length > 0 && (
                  <div className="pointer-events-none absolute inset-0 z-10">
                    {domArchetype && (
                      <div className="absolute left-2 top-2 rounded-full bg-ink px-2.5 py-0.5 text-xs font-semibold text-white">
                        Page: {domArchetype.replace(/_/g, ' ')} · click a badge or type &quot;click #N&quot;
                      </div>
                    )}
                    {domElements.slice(0, 40).map((el) => {
                      const toneBorder = el.isApplyAction
                        ? 'border-pri-line bg-pri'
                        : el.required && !el.value
                          ? 'border-pri-line bg-pri'
                          : 'border-pri-line bg-pri/5';
                      const toneBg = el.isApplyAction
                        ? 'bg-pri'
                        : el.required && !el.value
                          ? 'bg-pri'
                          : 'bg-pri';
                      return (
                        <div
                          key={el.id}
                          className={`absolute rounded-[3px] border ${toneBorder}`}
                          style={{
                            left: `${(el.box.x / VIEWPORT_W) * 100}%`,
                            top: `${(el.box.y / VIEWPORT_H) * 100}%`,
                            width: `${Math.max(1.2, (el.box.width / VIEWPORT_W) * 100)}%`,
                            height: `${Math.max(1.6, (el.box.height / VIEWPORT_H) * 100)}%`,
                          }}
                        >
                          <button
                            type="button"
                            onMouseDown={(ev) => ev.stopPropagation()}
                            onMouseUp={(ev) => ev.stopPropagation()}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              void handleChatSend(`click #${el.id}`);
                            }}
                            title={`[#${el.id}] <${el.tag}> ${el.label || el.text || el.type}`}
                            className={`pointer-events-auto absolute -top-3.5 left-0 rounded px-1 font-mono text-xs font-semibold leading-[13px] text-on-pri shadow hover:scale-110 ${toneBg}`}
                          >
                            {el.id}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {cursor.visible && cursor.highlightBox && (
                  <div
                    className="pointer-events-none absolute rounded-[14px] border-2 border-pri-line bg-pri/10 shadow-[var(--lift)] transition-all duration-100"
                    style={{
                      left: `${(cursor.highlightBox.x / VIEWPORT_W) * 100}%`,
                      top: `${(cursor.highlightBox.y / VIEWPORT_H) * 100}%`,
                      width: `${(cursor.highlightBox.width / VIEWPORT_W) * 100}%`,
                      height: `${(cursor.highlightBox.height / VIEWPORT_H) * 100}%`,
                    }}
                  />
                )}

                {cursor.visible && (
                  <div
                    className="pointer-events-none absolute z-20 transition-all duration-75 ease-out"
                    style={{
                      left: `${(cursor.x / VIEWPORT_W) * 100}%`,
                      top: `${(cursor.y / VIEWPORT_H) * 100}%`,
                    }}
                  >
                    {cursor.clicking && (
                      <span className="absolute -left-3 -top-3 h-7 w-7 animate-ping rounded-full bg-sky/70" />
                    )}
                    <svg
                      viewBox="0 0 24 24"
                      className={`h-6 w-6 -translate-x-0.5 -translate-y-0.5 drop-shadow-[0_2px_6px_rgba(0,0,0,0.4)] transition-transform ${
                        cursor.clicking ? 'scale-90' : 'scale-100'
                      }`}
                    >
                      <path
                        d="M4 2.5L19.5 11.2L12.2 13.1L15.4 20.4L12.7 21.6L9.5 14.3L4.2 18.6V2.5Z"
                        fill="var(--color-brand)"
                        stroke="white"
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <div
                      className={`mt-1 inline-flex max-w-[230px] items-center gap-1.5 truncate rounded-full px-2.5 py-0.5 text-xs font-semibold text-on-pri shadow-lg ${
                        cursor.x > VIEWPORT_W * 0.72 ? '-translate-x-full -ml-1' : 'ml-3'
                      } ${cursor.y > VIEWPORT_H * 0.85 ? '-translate-y-9' : ''} ${
                        cursor.mode === 'paused'
                          ? 'bg-pri'
                          : cursor.mode === 'typing'
                            ? 'bg-pri'
                            : 'bg-pri'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-white/90" />
                      <span className="truncate">{cursor.label}</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Whisper Quiet Footer Hint */}
              <div className="mt-2 flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      viewportFocused ? 'bg-pri' : 'bg-off'
                    }`}
                  />
                  <span>
                    {viewportFocused
                      ? 'Input active — type or scroll directly inside browser'
                      : 'Click browser frame anytime to interact manually'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => sendWs({ type: 'key', action: 'press', key: 'Tab' })}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Tab
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWs({ type: 'key', action: 'press', key: 'Enter' })}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Enter ↵
                  </button>
                  <button
                    type="button"
                    onClick={() => sendWs({ type: 'wheel', deltaX: 0, deltaY: 420 })}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Scroll ↓
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* RIGHT PANE: Borderless ApplyPilot Agent Brain */}
          <div className="flex min-w-0 flex-col gap-4 xl:col-span-5">
            {(snapshot?.status === 'waiting_captcha' ||
              snapshot?.status === 'waiting_login' ||
              snapshot?.status === 'waiting_review') && (
              <section className="ap-gate space-y-3.5 p-[18px]" aria-label="Waiting for you">
                <div>
                  <h2 className="text-lg font-semibold">{GATE_TITLE[snapshot.status]}</h2>
                  <p className="mt-1">
                    {snapshot.pauseMessage ||
                      'Human verification needed. Interact inside the live browser.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(snapshot.status === 'waiting_login' || snapshot.status === 'waiting_captcha') && (
                    <button
                      type="button"
                      onClick={() => setCookieModalOpen(true)}
                      className="ap-btn ap-btn-sm ap-btn-secondary"
                    >
                      Use my Chrome login
                    </button>
                  )}
                  {snapshot.status === 'waiting_login' && (
                    <button
                      type="button"
                      onClick={handleSaveSession}
                      className="ap-btn ap-btn-sm ap-btn-primary"
                    >
                      Save login
                    </button>
                  )}
                  {snapshot.batchQueue && (
                    <button
                      type="button"
                      onClick={handleSkipQueuedJob}
                      className="ap-btn ap-btn-sm ap-btn-secondary"
                    >
                      Skip job
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleContinue}
                    className="ap-btn ap-btn-sm ap-btn-primary"
                  >
                    {snapshot.batchQueue && snapshot.status === 'waiting_review'
                      ? 'I submitted it'
                      : 'Done, continue'}
                  </button>
                </div>
              </section>
            )}

            {planStep > 0 && (
              <section className="ap-card flex items-center gap-4 p-[18px]" aria-label="Agent progress">
                <StepRing small current={planStep} parts={plan.length} />
                <StepList
                  current={planStep}
                  items={plan.map((step) => ({ label: step.title, note: PLAN_NOTE[step.status] }))}
                />
              </section>
            )}

          <aside className="ap-card flex h-[560px] flex-col overflow-hidden">
            {/* Minimal Header */}
            <div className="px-5 pb-3 pt-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <BrandMark size={34} />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold tracking-tight text-ink">
                      Talk to the agent
                    </h2>
                    <p className="truncate text-xs text-muted">
                      {profile.fullName || 'Your Profile'} · {profile.resumeFilename || 'No resume attached'}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReqDraft(reqs);
                      setEditingReqs((v) => !v);
                    }}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    {editingReqs ? 'Close' : 'Preferences'}
                  </button>
                  {snapshot?.status === 'working' && (
                    <button
                      type="button"
                      onClick={handleStop}
                      className="ap-btn ap-btn-sm ap-btn-secondary text-bad-ink"
                    >
                      Stop
                    </button>
                  )}
                </div>
              </div>

              {!editingReqs ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                  <span className="rounded-full bg-peach px-2.5 py-0.5 font-semibold text-link">
                    {reqs.targetRole || 'Role not set'}
                  </span>
                  <span className="rounded-full bg-soft px-2.5 py-0.5 font-medium text-nav">
                    {reqs.location || 'Any Location'}
                  </span>
                  {reqs.minSalary && (
                    <span className="rounded-full bg-ok px-2.5 py-0.5 font-medium text-ok-ink">
                      {reqs.minSalary}
                    </span>
                  )}
                  <span className="rounded-full bg-peach px-2.5 py-0.5 font-medium text-link">
                    {reqs.pauseBeforeSubmit ? 'You check before it sends' : 'Sends by itself'}
                  </span>
                </div>
              ) : (
                <div className="mt-3 grid gap-2 rounded-[24px] bg-well p-3 text-xs sm:grid-cols-2">
                  <input
                    type="text"
                    value={reqDraft.targetRole ?? ''}
                    onChange={(e) => setReqDraft((d) => ({ ...d, targetRole: e.target.value }))}
                    placeholder="Target role (e.g. React Developer)"
                    className="ap-field !py-1.5 !text-xs"
                  />
                  <input
                    type="text"
                    value={reqDraft.location ?? ''}
                    onChange={(e) => setReqDraft((d) => ({ ...d, location: e.target.value }))}
                    placeholder="Preferred city / Remote"
                    className="ap-field !py-1.5 !text-xs"
                  />
                  <input
                    type="text"
                    value={reqDraft.minSalary ?? ''}
                    onChange={(e) => setReqDraft((d) => ({ ...d, minSalary: e.target.value }))}
                    placeholder="Expected CTC (e.g. 24 LPA)"
                    className="ap-field !py-1.5 !text-xs"
                  />
                  <input
                    type="text"
                    value={reqDraft.noticePeriod ?? ''}
                    onChange={(e) => setReqDraft((d) => ({ ...d, noticePeriod: e.target.value }))}
                    placeholder="Notice period"
                    className="ap-field !py-1.5 !text-xs"
                  />
                  <label className="flex items-center gap-2 text-nav sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={reqDraft.pauseBeforeSubmit ?? true}
                      onChange={(e) =>
                        setReqDraft((d) => ({ ...d, pauseBeforeSubmit: e.target.checked }))
                      }
                      className="accent-link"
                    />
                    Pause before final Submit (CAPTCHA pause always ON)
                  </label>
                  <div className="flex justify-end sm:col-span-2">
                    <button
                      type="button"
                      onClick={handleSaveRequirements}
                      className="ap-btn ap-btn-sm ap-btn-primary"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

            </div>

            {/* Clean Chat Canvas */}
            <div ref={chatListRef} className="ap-scroll flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
              {(snapshot?.messages ?? []).map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[18px] rounded-br-sm bg-peach px-4 py-2.5 text-sm leading-relaxed text-ink">
                        {msg.text}
                      </div>
                    </div>
                  );
                }

                if (msg.kind === 'gate') {
                  return (
                    <div
                      key={msg.id}
                      className="rounded-[24px] bg-peach p-3.5 text-xs text-ink shadow-2xs"
                    >
                      <div className="font-semibold text-ink">Your turn</div>
                      <p className="mt-1 leading-relaxed">{msg.text}</p>
                      {msg.detail && <p className="mt-1 text-xs text-ink">{msg.detail}</p>}
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleContinue}
                          className="ap-btn ap-btn-sm ap-btn-primary"
                        >
                          {snapshot?.batchQueue && snapshot.status === 'waiting_review'
                            ? 'I submitted it'
                            : 'Done, continue'}
                        </button>
                        {snapshot?.batchQueue && (
                          <button
                            type="button"
                            onClick={handleSkipQueuedJob}
                            className="ap-btn ap-btn-sm ap-btn-secondary"
                          >
                            Skip Job
                          </button>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={msg.id}
                    className={`rounded-[24px] p-3.5 text-xs leading-relaxed ${
                      msg.kind === 'action'
                        ? 'bg-well text-ink'
                        : 'bg-well text-ink'
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          msg.kind === 'action' ? 'bg-pri' : 'bg-off'
                        }`}
                      />
                      <span className="text-xs font-semibold text-off">
                        {msg.kind === 'action' ? 'In the browser' : 'Agent'}
                        {msg.providerLabel ? ` · ${msg.providerLabel}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-ink">{msg.text}</p>
                    {msg.detail && <p className="mt-1 text-xs text-muted">{msg.detail}</p>}

                    {msg.jobsPreview && msg.jobsPreview.length > 0 && (
                      <div className="mt-2.5 space-y-1.5 pt-1">
                        {msg.jobsPreview.map((job, idx) => (
                          <div
                            key={`${job.jobUrl}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-[16px] bg-white px-3 py-2 shadow-2xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-ink">{job.title}</div>
                              <div className="truncate text-xs text-muted">
                                {job.company} {job.location ? `· ${job.location}` : ''}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {job.id && (
                                <button
                                  type="button"
                                  onClick={() => void handleApplyQueuedIds([job.id!])}
                                  className="ap-btn ap-btn-sm ap-btn-primary"
                                >
                                  Apply
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleNavigate(job.jobUrl)}
                                className="ap-btn ap-btn-sm ap-btn-secondary"
                              >
                                Open
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Frosted Prompt Composer Dock */}
            <div className="border-t border-line p-3.5">
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {[
                  { label: 'Help me sign in', cmd: 'open login page' },
                  {
                    label: 'Find and apply',
                    cmd: `find ${reqs.targetRole} jobs in ${reqs.location} related to my profile and apply`,
                  },
                  { label: 'Search jobs', cmd: `search ${reqs.targetRole} in ${reqs.location}` },
                  { label: 'Read this page', cmd: 'inspect page' },
                  { label: 'Fill this form', cmd: 'fill this form' },
                  { label: 'Next step', cmd: 'apply' },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={sendingChat}
                    onClick={() => void handleChatSend(preset.cmd)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleChatSend();
                }}
                className="flex items-center gap-2 rounded-full bg-soft p-1 pl-4 transition focus-within:bg-white focus-within:ring-2 focus-within:ring-pri-line"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask the agent to find or fill something"
                  className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-off outline-none"
                />
                <button
                  type="submit"
                  disabled={sendingChat || !chatInput.trim()}
                  className="ap-btn ap-btn-sm ap-btn-primary"
                >
                  {sendingChat ? 'Running…' : 'Send'}
                </button>
              </form>
            </div>
          </aside>
          </div>
        </div>
      </div>

      {/* Non-Blocking Floating Slide-Over Saved Queue Card Drawer inside Studio */}
      <AnimatePresence>
        {showQueueDrawer && (
          <motion.aside
            key="studio-queue-drawer"
            aria-label="Saved queue drawer"
            initial={{ opacity: 0, x: motionTokens.distance.lg, scale: motionTokens.scale.subtle }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: motionTokens.distance.md, scale: motionTokens.scale.subtle }}
            transition={springs.gentle}
            className="fixed bottom-4 right-4 top-4 z-40 flex w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden ap-sheet"
          >
          <div className="flex items-center justify-between px-6 pb-3 pt-5">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-ink">
                {platformSummary?.meta.name ?? platform} saved jobs ({jobs.length})
              </h2>
              <p className="text-xs text-muted">
                Run up to 10 applications concurrently inside this Studio session.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowQueueDrawer(false)}
              aria-label="Close queue drawer"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-soft text-muted transition hover:bg-track hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleAddManualJob} className="space-y-2 px-6 pb-4">
            <input
              type="text"
              value={newJobTitle}
              onChange={(e) => setNewJobTitle(e.target.value)}
              placeholder="Role title..."
              className="ap-field !py-2 !text-xs"
            />
            <div className="flex gap-2">
              <input
                type="url"
                value={newJobUrl}
                onChange={(e) => setNewJobUrl(e.target.value)}
                placeholder="https://job-url..."
                className="ap-field flex-1 !py-2 !text-xs"
              />
              <button
                type="submit"
                className="ap-btn ap-btn-sm ap-btn-primary shrink-0"
              >
                + Add
              </button>
            </div>
          </form>

          {queuedIds.length > 0 && (
            <div className="px-6 pb-3">
              <button
                type="button"
                onClick={() =>
                  void handleApplyQueuedIds(
                    selectedDrawerIds.size > 0
                      ? Array.from(selectedDrawerIds)
                      : queuedIds.slice(0, 10),
                  )
                }
                className="ap-btn ap-btn-primary w-full"
              >
                {selectedDrawerIds.size > 1
                  ? `Apply to ${selectedDrawerIds.size} in Parallel`
                  : queuedIds.length > 1
                    ? `Apply to ${Math.min(10, queuedIds.length)} Queued in Parallel`
                    : 'Apply to Queued Opening'}
              </button>
            </div>
          )}

          <div className="ap-scroll flex-1 space-y-2 overflow-y-auto px-6 pb-6">
            {jobs.length === 0 ? (
              <div className="rounded-[24px] bg-well p-6 text-center text-xs text-muted">
                No saved openings yet. Ask the Copilot to find matching jobs or add one above.
              </div>
            ) : (
              jobs.map((job) => {
                const checked = selectedDrawerIds.has(job.id);
                return (
                  <div
                    key={job.id}
                    className="flex items-center justify-between gap-2.5 rounded-[24px] bg-well p-3 transition hover:bg-well"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedDrawerIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(job.id)) next.delete(job.id);
                            else next.add(job.id);
                            return next;
                          })
                        }
                        className="h-4 w-4 rounded accent-link"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-ink">
                          {job.title}
                        </div>
                        <div className="truncate text-xs text-muted">
                          {job.company || 'Company'} · {job.status}
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {job.status !== 'applied' && (
                        <button
                          type="button"
                          onClick={() => void handleApplyQueuedIds([job.id])}
                          className="ap-btn ap-btn-sm ap-btn-primary"
                        >
                          Apply
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleNavigate(job.jobUrl)}
                        className="ap-btn ap-btn-sm ap-btn-secondary"
                      >
                        Open
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
          </motion.aside>
        )}
      </AnimatePresence>

      <AgentConfigModal
        open={agentModalOpen}
        onClose={() => setAgentModalOpen(false)}
        onSaved={(cfg) => setAgentConfig(cfg)}
      />

      <AgentTrainingModal
        open={trainingModalOpen}
        onClose={() => setTrainingModalOpen(false)}
        onCountChange={(count) => setTrainedCount(count)}
        defaultNoticePeriod={profile.noticePeriod}
      />

      <AnimatePresence>
        {cookieModalOpen && (
          <motion.div
            key="sync-cookie-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center ap-veil p-4"
          >
            <motion.div
              key="sync-cookie-modal"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={springs.snappy}
              className="ap-sheet w-full max-w-lg p-6"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-link">
                    <Cookie className="h-3 w-3" />
                    Your own sign-in
                  </span>
                  <h3 className="mt-2 text-lg font-semibold text-ink">
                    Sync {platformSummary?.meta.name ?? platform} from Your Chrome
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Skip Google Sign-In blocks or Cloudflare security challenges on cloud servers by
                    signing into{' '}
                    <span className="font-semibold text-nav">
                      {platformSummary?.meta.domain ?? platform}
                    </span>{' '}
                    in your own browser once and importing the session cookies here.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCookieModalOpen(false)}
                  className="rounded-full bg-soft p-2.5 text-muted hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 rounded-[24px] bg-well p-3.5 text-xs leading-relaxed text-nav">
                <div className="font-semibold text-ink">How to grab cookies in 10 seconds:</div>
                <ol className="mt-1 list-inside list-decimal space-y-1">
                  <li>
                    Open{' '}
                    <a
                      href={platformSummary?.meta.baseUrl || platformSummary?.meta.loginUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-link underline"
                    >
                      {platformSummary?.meta.name ?? platform}
                    </a>{' '}
                    in a normal browser tab and finish signing in.
                  </li>
                  <li>
                    Use <strong>Cookie-Editor → Export → Export as JSON</strong> (best for HTTP-only
                    cookies), <em>or</em> in DevTools → Network copy the <code>Cookie:</code> header.
                  </li>
                  <li>Paste below — cookies save securely into your database session.</li>
                </ol>
              </div>

              <form onSubmit={handleImportSessionCookies} className="mt-4 space-y-3">
                <textarea
                  rows={5}
                  value={cookieInput}
                  onChange={(e) => setCookieInput(e.target.value)}
                  placeholder='[{"name":"...","value":"...","domain":"..."}]  or  session_id=...; auth_token=...'
                  className="ap-field ap-scroll w-full rounded-[24px] px-3.5 py-2.5 font-mono text-xs text-ink"
                  required
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCookieModalOpen(false)}
                    className="ap-btn ap-btn-sm ap-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={importingCookies || !cookieInput.trim()}
                    className="ap-btn ap-btn-sm ap-btn-primary"
                  >
                    {importingCookies ? 'Syncing Session…' : 'Sync & Connect Studio'}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
