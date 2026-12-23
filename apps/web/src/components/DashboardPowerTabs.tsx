import {
  AlertTriangle,
  BarChart3,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  MessageCircle,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type {
  AnalyticsBucketStats,
  CallRecallSnapshot,
  DailyActionSheetResponse,
  InterviewPrepSheet,
  WeeklyAnalyticsResponse,
} from '../types';

function BucketList({ title, rows }: { title: string; rows: AnalyticsBucketStats[] }) {
  return (
    <div className="ap-card space-y-2.5 p-4">
      <div className="text-xs font-bold text-slate-800">{title}</div>
      {rows.length === 0 ? (
        <div className="text-[11px] text-slate-500">No data in this window yet.</div>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.key} className="space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold capitalize text-slate-800">
                  {r.key.replace(/_/g, ' ')}
                </span>
                <span className="shrink-0 tabular-nums text-slate-500">
                  {r.replyRatePct}% · {r.replied}/{r.sent}
                  {r.interviews > 0 ? ` · ${r.interviews} int.` : ''}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-[#204887]"
                  style={{ width: `${Math.min(100, Math.max(r.sent > 0 ? 4 : 0, r.replyRatePct))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ActionSheetTab() {
  const [data, setData] = useState<DailyActionSheetResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [activePrep, setActivePrep] = useState<{ id: string; prep: InterviewPrepSheet } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.actionSheetGet();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load action sheet.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const handleOpenPrep = async (id: string) => {
    if (activePrep?.id === id) {
      setActivePrep(null);
      return;
    }
    try {
      const res = await api.interviewPrep(id);
      setActivePrep({ id, prep: res.prep });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load prep sheet.');
    }
  };

  if (loading) {
    return (
      <div className="ap-card flex items-center justify-center gap-2 p-12 text-xs text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading today&apos;s action sheet...
      </div>
    );
  }
  if (error) {
    return (
      <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 ring-1 ring-rose-200">
        {error}
      </div>
    );
  }
  if (!data) return null;

  return (
    <section className="space-y-4">
      <div className="ap-card flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            5-Minute &quot;Only Human Needed&quot; Action Sheet
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {data.totalActionItems} item(s) need your eyes · estimated ~{data.estimatedMinutes} min
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="rounded-full bg-slate-100 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
        >
          Refresh
        </button>
      </div>

      {data.activeGateNotes.length > 0 && (
        <div className="rounded-2xl bg-amber-50 p-4 text-xs text-amber-900 ring-1 ring-amber-200">
          <div className="flex items-center gap-1.5 font-bold">
            <AlertTriangle className="h-4 w-4" /> Portal Gates Waiting
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px]">
            {data.activeGateNotes.map((g, i) => <li key={i}>{g}</li>)}
          </ul>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="ap-card space-y-3 p-5">
          <div className="text-xs font-bold text-slate-900">
            Replies to Handle ({data.repliesToHandle.length})
          </div>
          {data.repliesToHandle.length === 0 ? (
            <p className="text-xs text-slate-500">No pending recruiter replies right now.</p>
          ) : (
            <div className="space-y-3">
              {data.repliesToHandle.map((r) => (
                <div key={r.id} className="space-y-2 rounded-2xl bg-slate-50/90 p-3.5 ring-1 ring-slate-200/70">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-900">{r.company}</span>
                      <span className="ml-2 text-[11px] text-slate-600">{r.role}</span>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold capitalize text-emerald-700 ring-1 ring-emerald-200">
                      {r.category.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">{r.replySnippet}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {r.suggestedReply && (
                      <button
                        type="button"
                        onClick={() => void copy(r.suggestedReply, `sr-${r.id}`)}
                        className="inline-flex items-center gap-1 rounded-full bg-[#204887] px-2.5 py-1 text-[10px] font-semibold text-white"
                      >
                        {copiedKey === `sr-${r.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === `sr-${r.id}` ? 'Copied' : 'Copy Reply'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void api.interviewDownloadIcs(r.id, r.company)}
                      className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                    >
                      <Calendar className="h-3 w-3" /> .ics
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenPrep(r.id)}
                      className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200"
                    >
                      <FileText className="h-3 w-3" /> Prep
                    </button>
                    {r.meetingUrl && (
                      <a
                        href={r.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white"
                      >
                        <ExternalLink className="h-3 w-3" /> Meet
                      </a>
                    )}
                  </div>
                  {activePrep?.id === r.id && (
                    <div className="space-y-1.5 rounded-xl bg-white p-3 text-[11px] ring-1 ring-slate-200">
                      <div className="font-bold text-slate-800">Talking Points</div>
                      <ul className="list-disc space-y-0.5 pl-4 text-slate-600">
                        {activePrep.prep.talkingPoints.map((p, i) => <li key={i}>{p}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4">
          <div className="ap-card space-y-3 p-5">
            <div className="text-xs font-bold text-slate-900">
              WhatsApp Leads to Ping ({data.whatsappLeadsToPing.length})
            </div>
            {data.whatsappLeadsToPing.length === 0 ? (
              <p className="text-xs text-slate-500">All phone-only leads are handled.</p>
            ) : (
              <div className="space-y-2">
                {data.whatsappLeadsToPing.map((lead) => (
                  <div
                    key={lead.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs ring-1 ring-slate-200/70"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-bold text-slate-900">
                        {lead.company} · {lead.role || 'Lead'}
                      </div>
                      <div className="text-[11px] tabular-nums text-slate-500">
                        {lead.phoneNumber}{lead.contactName ? ` · ${lead.contactName}` : ''}
                      </div>
                    </div>
                    {lead.whatsappUrl && (
                      <a
                        href={lead.whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-[10px] font-semibold text-white"
                      >
                        <MessageCircle className="h-3 w-3" /> WhatsApp
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ap-card space-y-3 p-5">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Users className="h-4 w-4 text-[#204887]" /> Warm Referral Opportunities ({data.referralOpportunities.length})
            </div>
            {data.referralOpportunities.length === 0 ? (
              <p className="text-xs text-slate-500">
                Import your LinkedIn Connections.csv in Settings → Referrals &amp; Q&amp;A to unlock warm matches.
              </p>
            ) : (
              <div className="space-y-2">
                {data.referralOpportunities.map((ref, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs ring-1 ring-slate-200/70">
                    <div className="min-w-0">
                      <div className="truncate font-bold text-slate-900">
                        {ref.contactName} <span className="font-normal text-slate-500">at {ref.company}</span>
                      </div>
                      <div className="truncate text-[11px] text-slate-500">{ref.position || ref.role}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copy(ref.dmDraft, `ar-${i}`)}
                      className="shrink-0 rounded-full bg-[#eef4ff] px-2.5 py-1 text-[10px] font-semibold text-[#204887]"
                    >
                      {copiedKey === `ar-${i}` ? 'Copied DM' : 'Copy DM'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function AnalyticsRecallTab() {
  const [days, setDays] = useState(7);
  const [analytics, setAnalytics] = useState<WeeklyAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [recallQuery, setRecallQuery] = useState('');
  const [snapshots, setSnapshots] = useState<CallRecallSnapshot[]>([]);
  const [loadingRecall, setLoadingRecall] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .analyticsWeekly(days)
      .then((res) => {
        if (active) setAnalytics(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days]);

  const loadRecall = useCallback(async (q: string) => {
    setLoadingRecall(true);
    try {
      const res = await api.recallSearch(q);
      setSnapshots(res.snapshots);
    } finally {
      setLoadingRecall(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadRecall(recallQuery), 180);
    return () => window.clearTimeout(timer);
  }, [recallQuery, loadRecall]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
          <BarChart3 className="h-4 w-4 text-[#204887]" /> Response-Rate Optimization
        </div>
        <div className="inline-flex rounded-full bg-white p-1 ring-1 ring-slate-200">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                days === d ? 'bg-[#204887] text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {loading || !analytics ? (
        <div className="ap-card flex items-center justify-center gap-2 p-10 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading analytics...
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="ap-card p-4">
              <div className="text-[11px] font-semibold text-slate-500">Sent ({analytics.windowDays}d)</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{analytics.totals.sent}</div>
            </div>
            <div className="ap-card p-4">
              <div className="text-[11px] font-semibold text-slate-500">Genuine Reply Rate</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
                {analytics.totals.replyRatePct}%
              </div>
              <div className="text-[11px] text-slate-500">
                {analytics.totals.replied} replied{analytics.totals.ooo ? ` · ${analytics.totals.ooo} OOO excl.` : ''}
              </div>
            </div>
            <div className="ap-card p-4">
              <div className="text-[11px] font-semibold text-slate-500">Interviews</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-[#204887]">
                {analytics.totals.interviews}
              </div>
            </div>
            <div className="ap-card p-4">
              <div className="text-[11px] font-semibold text-slate-500">Bounce Rate</div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-rose-700">
                {analytics.totals.bounceRatePct}%
              </div>
            </div>
          </div>

          <div className="ap-card space-y-2 p-4">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <Sparkles className="h-3.5 w-3.5 text-[#204887]" /> Recommendations
            </div>
            <ul className="list-disc space-y-1 pl-4 text-xs text-slate-600">
              {analytics.recommendations.map((rec, i) => <li key={i}>{rec}</li>)}
            </ul>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <BucketList title="By Platform" rows={analytics.byPlatform} />
            <BucketList title="By Match Fit" rows={analytics.byMatchBracket} />
            <BucketList title="By Resume Variant" rows={analytics.byResume} />
            <BucketList title="Follow-Up Lift" rows={analytics.byFollowUp} />
          </div>
        </>
      )}

      {/* Auto-Saved Call Recall Snapshot Search */}
      <div className="ap-card overflow-hidden">
        <div className="flex flex-col gap-2.5 border-b border-slate-100 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-xs font-bold text-slate-900">Instant Call Recall Snapshots</div>
            <p className="text-[11px] text-slate-500">
              Every sent email saves an immutable snapshot so you remember what you sent when a recruiter calls.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={recallQuery}
              onChange={(e) => setRecallQuery(e.target.value)}
              placeholder="Search company, phone, email..."
              className="w-full rounded-full border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-xs outline-none focus:border-[#204887]"
            />
          </div>
        </div>
        {loadingRecall ? (
          <div className="p-8 text-center text-xs text-slate-500">Searching snapshots...</div>
        ) : snapshots.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No matching Call Recall snapshots yet. Snapshots are created automatically when emails are sent.
          </div>
        ) : (
          <div className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {snapshots.map((s) => (
              <div key={s.id} className="flex flex-wrap items-start justify-between gap-2 px-5 py-3.5 text-xs">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-slate-900">
                    {s.company} <span className="font-normal text-slate-500">· {s.role || 'Role'}</span>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {s.recruiterEmail}
                    {s.contactPhone ? ` · ${s.contactPhone}` : ''}
                    {s.location ? ` · ${s.location}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Resume: <strong>{s.resumeUsed || 'None'}</strong>
                    {s.salaryText ? ` · ${s.salaryText}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-slate-400">
                  <span className="tabular-nums">{new Date(s.appliedAt).toLocaleDateString()}</span>
                  {s.sourceUrl && (
                    <a href={s.sourceUrl} target="_blank" rel="noreferrer" className="text-[#204887] hover:underline">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
