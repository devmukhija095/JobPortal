import type {
  AutomationRunReport,
  CandidateProfile,
  EmailOutreachItem,
  LinkedInConnection,
  PhoneOutreachLead,
} from '../types.js';
import { buildReferralDmDraft, findReferralMatches } from './referral.service.js';
import { buildPrefilledWhatsAppUrl } from './whatsapp-projects.service.js';

export interface BucketStats {
  key: string;
  sent: number;
  replied: number;
  interviews: number;
  bounced: number;
  failed: number;
  replyRatePct: number;
  bounceRatePct: number;
}

function finalizeBuckets(map: Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>): BucketStats[] {
  return Array.from(map.values())
    .map((b) => ({
      ...b,
      replyRatePct: b.sent > 0 ? Math.round((b.replied / b.sent) * 1000) / 10 : 0,
      bounceRatePct: b.sent > 0 ? Math.round((b.bounced / b.sent) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.replyRatePct - a.replyRatePct || b.sent - a.sent);
}

export function buildWeeklyAnalytics(params: {
  items: EmailOutreachItem[];
  days?: number;
  now?: Date;
}) {
  const days = Math.max(1, Math.min(90, params.days ?? 7));
  const cutoffMs = (params.now ?? new Date()).getTime() - days * 86_400_000;
  const recentSent = params.items.filter((i) => {
    if (i.status !== 'sent' && i.status !== 'failed') return false;
    const ts = new Date(i.sentAt || i.createdAt).getTime();
    return !Number.isNaN(ts) && ts >= cutoffMs;
  });

  const add = (
    map: Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>,
    key: string,
    item: EmailOutreachItem,
  ) => {
    const cleanKey = key || 'unknown';
    let b = map.get(cleanKey);
    if (!b) {
      b = { key: cleanKey, sent: 0, replied: 0, interviews: 0, bounced: 0, failed: 0 };
      map.set(cleanKey, b);
    }
    if (item.status === 'sent') b.sent++;
    if (item.status === 'failed') b.failed++;
    if (item.replyStatus === 'replied' && item.replyCategory !== 'ooo') b.replied++;
    if (item.replyCategory === 'interview_invite') b.interviews++;
    if (item.replyStatus === 'bounced') b.bounced++;
  };

  const byPlatform = new Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>();
  const bySource = new Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>();
  const byMatchBracket = new Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>();
  const byResume = new Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>();
  const byFollowUp = new Map<string, Omit<BucketStats, 'replyRatePct' | 'bounceRatePct'>>();

  let totalSent = 0;
  let totalReplied = 0;
  let totalOoo = 0;
  let totalInterviews = 0;
  let totalBounced = 0;

  for (const item of recentSent) {
    if (item.status === 'sent') totalSent++;
    if (item.replyStatus === 'replied' && item.replyCategory === 'ooo') totalOoo++;
    else if (item.replyStatus === 'replied') totalReplied++;
    if (item.replyCategory === 'interview_invite') totalInterviews++;
    if (item.replyStatus === 'bounced') totalBounced++;

    add(byPlatform, item.platform, item);
    add(bySource, item.sourceType, item);
    const s = item.matchScore ?? 0;
    const bracket = s >= 80 ? '80-100%' : s >= 60 ? '60-79%' : s >= 40 ? '40-59%' : '0-39%';
    add(byMatchBracket, bracket, item);
    add(byResume, item.attachedResumeName || 'No Resume', item);
    add(byFollowUp, (item.followUpCount ?? 0) > 0 ? 'Followed Up' : 'Single Email', item);
  }

  const platformStats = finalizeBuckets(byPlatform);
  const matchStats = finalizeBuckets(byMatchBracket);
  const followUpStats = finalizeBuckets(byFollowUp);

  const recommendations: string[] = [];
  if (platformStats.length >= 2 && platformStats[0]!.sent >= 2 && platformStats[0]!.replyRatePct > 0) {
    recommendations.push(
      `Best-converting platform: ${platformStats[0]!.key} (${platformStats[0]!.replyRatePct}% reply rate). Focus daily cap here.`,
    );
  }
  const highFit = matchStats.find((m) => m.key === '80-100%');
  const lowFit = matchStats.find((m) => m.key === '0-39%');
  if (highFit && lowFit && highFit.replyRatePct > lowFit.replyRatePct) {
    recommendations.push(
      `High-fit roles (80-100%) outperform low-fit (${highFit.replyRatePct}% vs ${lowFit.replyRatePct}%). Raising minMatchScore saves daily cap.`,
    );
  }
  if (totalSent >= 5 && totalBounced / totalSent >= 0.08) {
    recommendations.push(
      `Bounce rate is ${Math.round((totalBounced / totalSent) * 100)}% — keep pre-flight MX verification enabled to protect sender reputation.`,
    );
  }
  const fu = followUpStats.find((f) => f.key === 'Followed Up');
  if (fu && fu.replied > 0) {
    recommendations.push(
      `Auto-follow-ups generated ${fu.replied} reply(ies) (${fu.replyRatePct}% rate).`,
    );
  }
  if (recommendations.length === 0) {
    recommendations.push('Send more targeted applications and sync IMAP replies to unlock conversion insights.');
  }

  return {
    windowDays: days,
    totals: {
      sent: totalSent,
      replied: totalReplied,
      ooo: totalOoo,
      interviews: totalInterviews,
      bounced: totalBounced,
      replyRatePct: totalSent > 0 ? Math.round((totalReplied / totalSent) * 1000) / 10 : 0,
      bounceRatePct: totalSent > 0 ? Math.round((totalBounced / totalSent) * 1000) / 10 : 0,
    },
    byPlatform: platformStats,
    bySource: finalizeBuckets(bySource),
    byMatchBracket: matchStats,
    byResume: finalizeBuckets(byResume),
    byFollowUp: followUpStats,
    recommendations,
  };
}

// ---- 5-Minute "Only Human Needed" Daily Action Sheet ----

export function buildDailyActionSheet(params: {
  profile: CandidateProfile;
  outreachItems: EmailOutreachItem[];
  phoneLeads: PhoneOutreachLead[];
  latestReports: AutomationRunReport[];
  connections: LinkedInConnection[];
}) {
  const needsReply = params.outreachItems
    .filter(
      (i) =>
        i.replyStatus === 'replied' &&
        (i.replyCategory === 'interview_invite' ||
          i.replyCategory === 'assessment' ||
          i.replyCategory === 'question' ||
          i.replyCategory === 'replied'),
    )
    .slice(0, 15)
    .map((i) => ({
      id: i.id,
      company: i.company || 'Unknown',
      role: i.role,
      recruiterEmail: i.recipientEmail,
      category: i.replyCategory || 'replied',
      replySnippet: i.replySnippet,
      suggestedReply: i.suggestedReply,
      meetingUrl: i.meetingUrl,
      interviewAt: i.interviewAt,
      calendarIcsUrl: `/api/interviews/${i.id}/calendar.ics`,
      prepSheetUrl: `/api/interviews/${i.id}/prep`,
    }));

  const phoneActions = params.phoneLeads
    .filter((l) => l.status === 'new')
    .slice(0, 15)
    .map((lead) => ({
      id: lead.id,
      company: lead.company || 'Unknown',
      role: lead.role,
      contactName: lead.contactName,
      phoneNumber: lead.phoneNumber,
      location: lead.location,
      whatsappUrl: buildPrefilledWhatsAppUrl({
        phone: lead.phoneNumber,
        lead,
        profile: params.profile,
      }),
      sourceUrl: lead.sourceUrl,
    }));

  const latestGateNotes = params.latestReports.find((r) => r.gateNotes.length > 0)?.gateNotes ?? [];

  const referralOpportunities: Array<{
    company: string;
    role: string;
    contactName: string;
    position: string;
    profileUrl: string;
    dmDraft: string;
  }> = [];
  const seenRefKey = new Set<string>();
  for (const item of params.outreachItems) {
    if (!item.company || item.matchScore < 60) continue;
    const matches = findReferralMatches({
      connections: params.connections,
      company: item.company,
    });
    for (const c of matches.slice(0, 2)) {
      const key = `${item.company.toLowerCase()}::${c.id}`;
      if (seenRefKey.has(key)) continue;
      seenRefKey.add(key);
      referralOpportunities.push({
        company: item.company,
        role: item.role,
        contactName: c.fullName,
        position: c.position,
        profileUrl: c.profileUrl,
        dmDraft: buildReferralDmDraft({
          connection: c,
          company: item.company,
          role: item.role,
          jobUrl: item.sourceUrl,
          profile: params.profile,
        }),
      });
    }
    if (referralOpportunities.length >= 10) break;
  }

  return {
    totalActionItems: needsReply.length + phoneActions.length + latestGateNotes.length,
    estimatedMinutes: Math.max(1, Math.min(15, Math.ceil((needsReply.length * 1.5 + phoneActions.length * 0.75 + latestGateNotes.length * 1) ))),
    repliesToHandle: needsReply,
    whatsappLeadsToPing: phoneActions,
    activeGateNotes: latestGateNotes,
    referralOpportunities,
  };
}
