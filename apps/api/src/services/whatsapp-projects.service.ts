import type { CandidateProfile, CandidateProject, PhoneOutreachLead } from '../types.js';

export function formatWhatsAppDigits(rawPhone: string): string {
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits.slice(1))) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

export function buildPrefilledWhatsAppMessage(params: {
  lead: Pick<PhoneOutreachLead, 'contactName' | 'company' | 'role' | 'location'>;
  profile: CandidateProfile;
}): string {
  const firstName = params.lead.contactName.trim().split(/\s+/)[0] ?? '';
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const rolePart = params.lead.role.trim() || 'the open role';
  const companyPart = params.lead.company.trim() ? ` at ${params.lead.company.trim()}` : '';
  const locPart = params.lead.location.trim() ? ` (${params.lead.location.trim()})` : '';
  const skills = (params.profile.skills ?? []).slice(0, 4).join(', ');
  const exp = params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ years` : 'hands-on';
  const links = [params.profile.linkedinUrl, params.profile.githubUrl, params.profile.portfolioUrl]
    .map((u) => u.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' | ');

  const lines = [
    `${greeting} I came across your hiring post for ${rolePart}${companyPart}${locPart} and would love to apply.`,
    skills
      ? `I have ${exp} of experience with ${skills}.`
      : `I have ${exp} of relevant experience.`,
    params.profile.noticePeriod.trim() ? `Notice period: ${params.profile.noticePeriod.trim()}.` : '',
    links ? `Links: ${links}` : '',
    `Happy to share my resume here right away. — ${params.profile.fullName.trim() || 'Candidate'}`,
  ].filter(Boolean);

  return lines.join(' ');
}

export function buildPrefilledWhatsAppUrl(params: {
  phone: string;
  lead: Pick<PhoneOutreachLead, 'contactName' | 'company' | 'role' | 'location'>;
  profile: CandidateProfile;
}): string {
  const digits = formatWhatsAppDigits(params.phone);
  if (!digits) return '';
  const text = buildPrefilledWhatsAppMessage({ lead: params.lead, profile: params.profile });
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

// ---- Dynamic Project / GitHub Proof Picker ----

export function pickRelevantProjects(params: {
  projects: CandidateProject[];
  jobText: string;
  limit?: number;
}): CandidateProject[] {
  const list = (params.projects ?? []).filter((p) => p.name.trim() && p.url.trim());
  if (list.length === 0) return [];
  const hay = params.jobText.toLowerCase();

  const scored = list.map((project, idx) => {
    let score = 0;
    for (const tag of project.tags ?? []) {
      const clean = tag.trim().toLowerCase();
      if (clean && hay.includes(clean)) score += 3;
    }
    for (const word of `${project.name} ${project.description}`
      .toLowerCase()
      .split(/[^a-z0-9+#.]+/)
      .filter((w) => w.length >= 3)) {
      if (hay.includes(word)) score += 1;
    }
    return { project, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, Math.max(1, params.limit ?? 2)).map((s) => s.project);
}

export function formatProjectsLine(projects: CandidateProject[]): string {
  if (projects.length === 0) return '';
  const parts = projects.map((p) => {
    const brief = p.description.trim() ? ` (${p.description.trim().slice(0, 70)})` : '';
    return `- ${p.name.trim()}${brief}: ${p.url.trim()}`;
  });
  return `Relevant work:\n${parts.join('\n')}`;
}
