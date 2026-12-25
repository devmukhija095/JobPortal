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
    <div className="ap-card space-y-2.5 p-3.5">
      <div className="text-[12.5px] font-semibold text-[#0F1B30]">{title}</div>
      {rows.length === 0 ? (
        <div className="text-[12px] text-[#55627A]">No data in this window yet.</div>
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.key} className="space-y-1 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium capitalize text-[#0F1B30]">
                  {r.key.replace(/_/g, ' ')}
                </span>
                <span className="shrink-0 tabular-nums text-[#55627A]">
                  {r.replyRatePct}% · {r.replied}/{r.sent}
                  {r.interviews > 0 ? ` · ${r.interviews} int.` : ''}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EEF2F8]">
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
      <div className="ap-card flex items-center justify-center gap-2 p-10 text-[12.5px] text-[#55627A]">
        <Loader2 className="h-4 w-4 animate-spin text-[#204887]" /> Loading today&apos;s to-do list...
      </div>
    );
  }
  if (error) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#B42318]/20 bg-[#FEF3F2] px-4 py-3 text-[12.5px] font-medium text-[#B42318]"
      >
        <span>{error}</span>
        <button type="button" onClick={() => void load()} className="ap-btn ap-btn-secondary min-h-[30px] text-[12px]">
          Try again
        </button>
      </div>
    );
  }
  if (!data) return null;

  return (
    <section className="space-y-3.5">
      <div className="ap-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <h2 className="text-[14.5px] font-semibold text-[#0F1B30]">To do today</h2>
          <p className="mt-0.5 text-[12px] text-[#55627A]">
            {data.totalActionItems} item(s) need you · about {data.estimatedMinutes} min
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="ap-btn ap-btn-secondary min-h-[32px] text-[12px]"
        >
          Refresh
        </button>
      </div>

      {data.activeGateNotes.length > 0 && (
        <div className="rounded-[12px] border border-[#C6D0E0] bg-[#EAF1FF] p-3.5 text-[12.5px] text-[#0F1B30]">
          <div className="flex items-center gap-1.5 font-semibold text-[#173566]">
            <AlertTriangle className="h-4 w-4 text-[#204887]" /> Job sites waiting for you
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12px] text-[#45536B]">
            {data.activeGateNotes.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3.5 lg:grid-cols-2">
        <div className="ap-card space-y-3 p-4">
          <div className="text-[13.5px] font-semibold text-[#0F1B30]">
            Replies to handle ({data.repliesToHandle.length})
          </div>
          {data.repliesToHandle.length === 0 ? (
            <p className="text-[12.5px] text-[#55627A]">No pending recruiter replies right now.</p>
          ) : (
            <div className="space-y-2.5">
              {data.repliesToHandle.map((r) => (
                <div
                  key={r.id}
                  className="space-y-2 rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[13px] font-semibold text-[#0F1B30]">{r.company}</span>
                      <span className="ml-2 text-[12px] text-[#55627A]">{r.role}</span>
                    </div>
                    <span className="rounded-[7px] bg-[#DCE8FF] px-2 py-0.5 text-[11.5px] font-semibold capitalize text-[#173566]">
                      {r.category.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-[#45536B]">{r.replySnippet}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {r.suggestedReply && (
                      <button
                        type="button"
                        onClick={() => void copy(r.suggestedReply, `sr-${r.id}`)}
                        className="ap-btn ap-btn-primary min-h-[28px] px-2.5 text-[11.5px]"
                      >
                        {copiedKey === `sr-${r.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === `sr-${r.id}` ? 'Copied' : 'Copy reply'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void api.interviewDownloadIcs(r.id, r.company)}
                      className="ap-btn ap-btn-secondary min-h-[28px] px-2.5 text-[11.5px]"
                    >
                      <Calendar className="h-3 w-3" /> .ics
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenPrep(r.id)}
                      className="ap-btn ap-btn-secondary min-h-[28px] px-2.5 text-[11.5px]"
                    >
                      <FileText className="h-3 w-3" /> Prep
                    </button>
                    {r.meetingUrl && (
                      <a
                        href={r.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ap-btn ap-btn-secondary min-h-[28px] border-[#204887] bg-[#EAF1FF] px-2.5 text-[11.5px] text-[#173566]"
                      >
                        <ExternalLink className="h-3 w-3" /> Join meeting
                      </a>
                    )}
                  </div>
                  {activePrep?.id === r.id && (
                    <div className="space-y-1.5 rounded-[9px] border border-[#DEE5F0] bg-white p-2.5 text-[12px]">
                      <div className="font-semibold text-[#0F1B30]">Talking points</div>
                      <ul className="list-disc space-y-0.5 pl-4 text-[#45536B]">
                        {activePrep.prep.talkingPoints.map((p, i) => (
                          <li key={i}>{p}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-3.5">
          <div className="ap-card space-y-3 p-4">
            <div className="text-[13.5px] font-semibold text-[#0F1B30]">
              Phone leads to message ({data.whatsappLeadsToPing.length})
            </div>
            {data.whatsappLeadsToPing.length === 0 ? (
              <p className="text-[12.5px] text-[#55627A]">All phone-only leads are handled.</p>
            ) : (
              <div className="space-y-2">
                {data.whatsappLeadsToPing.map((lead) => (
                  <div
                    key={lead.id}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] px-3 py-2 text-[12.5px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#0F1B30]">
                        {lead.company} · {lead.role || 'Lead'}
                      </div>
                      <div className="text-[12px] tabular-nums text-[#55627A]">
                        {lead.phoneNumber}
                        {lead.contactName ? ` · ${lead.contactName}` : ''}
                      </div>
                    </div>
                    {lead.whatsappUrl && (
                      <a
                        href={lead.whatsappUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="ap-btn ap-btn-primary min-h-[28px] shrink-0 px-2.5 text-[11.5px]"
                      >
                        <MessageCircle className="h-3 w-3" /> WhatsApp
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="ap-card space-y-3 p-4">
            <div className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#0F1B30]">
              <Users className="h-4 w-4 text-[#204887]" /> Warm referral matches ({data.referralOpportunities.length})
            </div>
            {data.referralOpportunities.length === 0 ? (
              <p className="text-[12.5px] text-[#55627A]">
                Import your LinkedIn Connections.csv in Settings → Referrals &amp; Q&amp;A to unlock warm matches.
              </p>
            ) : (
              <div className="space-y-2">
                {data.referralOpportunities.map((ref, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 rounded-[10px] border border-[#DEE5F0] bg-[#F7F9FD] px-3 py-2 text-[12.5px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#0F1B30]">
                        {ref.contactName}{' '}
                        <span className="font-normal text-[#55627A]">at {ref.company}</span>
                      </div>
                      <div className="truncate text-[12px] text-[#55627A]">
                        {ref.position || ref.role}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copy(ref.dmDraft, `ar-${i}`)}
                      className="shrink-0 rounded-[7px] bg-[#EAF1FF] px-2.5 py-1 text-[11.5px] font-semibold text-[#173566] hover:bg-[#DCE8FF]"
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
    <section className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#0F1B30]">
          <BarChart3 className="h-4 w-4 text-[#204887]" /> Response-rate analytics
        </div>
        <div className="inline-flex rounded-[9px] border border-[#DEE5F0] bg-white p-0.5">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-[7px] px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                days === d
                  ? 'border border-[#204887] bg-[#EAF1FF] text-[#173566]'
                  : 'text-[#55627A] hover:text-[#0F1B30]'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {loading || !analytics ? (
        <div className="ap-card flex items-center justify-center gap-2 p-8 text-[12.5px] text-[#55627A]">
          <Loader2 className="h-4 w-4 animate-spin text-[#204887]" /> Loading analytics...
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="ap-card p-3.5">
              <div className="text-[12px] font-medium text-[#55627A]">Sent ({analytics.windowDays}d)</div>
              <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#0F1B30]">
                {analytics.totals.sent}
              </div>
            </div>
            <div className="ap-card p-3.5">
              <div className="text-[12px] font-medium text-[#55627A]">Genuine reply rate</div>
              <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#204887]">
                {analytics.totals.replyRatePct}%
              </div>
              <div className="text-[11.5px] text-[#55627A]">
                {analytics.totals.replied} replied
                {analytics.totals.ooo ? ` · ${analytics.totals.ooo} OOO excl.` : ''}
              </div>
            </div>
            <div className="ap-card p-3.5">
              <div className="text-[12px] font-medium text-[#55627A]">Interviews</div>
              <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#0F1B30]">
                {analytics.totals.interviews}
              </div>
            </div>
            <div className="ap-card p-3.5">
              <div className="text-[12px] font-medium text-[#55627A]">Bounce rate</div>
              <div
                className={`mt-1 text-[22px] font-semibold tabular-nums ${
                  analytics.totals.bounceRatePct > 0 ? 'text-[#B42318]' : 'text-[#0F1B30]'
                }`}
              >
                {analytics.totals.bounceRatePct}%
              </div>
            </div>
          </div>

          <div className="ap-card space-y-2 p-4">
            <div className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#0F1B30]">
              <Sparkles className="h-3.5 w-3.5 text-[#204887]" /> Recommendations
            </div>
            <ul className="list-disc space-y-1 pl-4 text-[12.5px] text-[#45536B]">
              {analytics.recommendations.map((rec, i) => (
                <li key={i}>{rec}</li>
              ))}
            </ul>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
            <BucketList title="By job site" rows={analytics.byPlatform} />
            <BucketList title="By match fit" rows={analytics.byMatchBracket} />
            <BucketList title="By resume version" rows={analytics.byResume} />
            <BucketList title="Follow-up lift" rows={analytics.byFollowUp} />
          </div>
        </>
      )}

      {/* Auto-Saved Call Recall Snapshot Search */}
      <div className="ap-card overflow-hidden">
        <div className="flex flex-col gap-2.5 border-b border-[#DEE5F0] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-[13.5px] font-semibold text-[#0F1B30]">Call recall snapshots</div>
            <p className="text-[12px] text-[#55627A]">
              Every sent email saves a snapshot so you remember what you sent when a recruiter calls.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#55627A]" />
            <input
              type="text"
              value={recallQuery}
              onChange={(e) => setRecallQuery(e.target.value)}
              placeholder="Search company, phone, email..."
              className="ap-field pl-8 text-[12.5px]"
              aria-label="Search call recall snapshots"
            />
          </div>
        </div>
        {loadingRecall ? (
          <div className="p-8 text-center text-[12.5px] text-[#55627A]">Searching snapshots...</div>
        ) : snapshots.length === 0 ? (
          <div className="p-8 text-center text-[12.5px] text-[#55627A]">
            No matching call recall snapshots yet. Snapshots are created automatically when emails are sent.
          </div>
        ) : (
          <div className="ap-scroll max-h-96 divide-y divide-[#DEE5F0] overflow-y-auto">
            {snapshots.map((s) => (
              <div key={s.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-[12.5px]">
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-[#0F1B30]">
                    {s.company} <span className="font-normal text-[#55627A]">· {s.role || 'Role'}</span>
                  </div>
                  <div className="text-[12px] text-[#45536B]">
                    {s.recruiterEmail}
                    {s.contactPhone ? ` · ${s.contactPhone}` : ''}
                    {s.location ? ` · ${s.location}` : ''}
                  </div>
                  <div className="text-[12px] text-[#55627A]">
                    Resume: <strong className="text-[#0F1B30]">{s.resumeUsed || 'None'}</strong>
                    {s.salaryText ? ` · ${s.salaryText}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[12px] text-[#55627A]">
                  <span className="tabular-nums">{new Date(s.appliedAt).toLocaleDateString()}</span>
                  {s.sourceUrl && (
                    <a
                      href={s.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#204887] hover:underline"
                      aria-label={`Open ${s.company} source post`}
                    >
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
