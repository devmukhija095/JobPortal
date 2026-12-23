import type { CandidateProfile, CandidateProject } from '../types.js';
import { pickRelevantProjects } from './whatsapp-projects.service.js';

export interface GeneratedQaItem {
  questionPattern: string;
  category: string;
  answer: string;
}

export function generateUniversalQaAndPitches(params: {
  profile: CandidateProfile;
  projects: CandidateProject[];
  company?: string;
  role?: string;
  jobDescription?: string;
}): GeneratedQaItem[] {
  const p = params.profile;
  const company = params.company?.trim() || 'your company';
  const role = params.role?.trim() || p.preferredRoles[0] || 'Software Engineer';
  const name = p.fullName.trim() || 'I';
  const exp = p.yearsExperience > 0 ? `${p.yearsExperience}+ years` : 'hands-on';
  const topSkills = p.skills.slice(0, 5).join(', ') || 'full-stack software engineering';
  const matchedProjects = pickRelevantProjects({
    projects: params.projects,
    jobText: `${role} ${company} ${params.jobDescription ?? ''}`,
    limit: 2,
  });
  const topProject = matchedProjects[0];
  const achievement = p.achievements?.[0] || '';

  const qa: GeneratedQaItem[] = [
    {
      questionPattern: 'tell me about yourself',
      category: 'intro',
      answer: `${name === 'I' ? 'I am' : `I'm ${name},`} a ${p.headline || role} with ${exp} of experience building production systems with ${topSkills}.${
        achievement ? ` Recently, ${achievement.charAt(0).toLowerCase() + achievement.slice(1)}` : ''
      } I am excited about contributing to ${company} in the ${role} role.`,
    },
    {
      questionPattern: 'why do you want to work here',
      category: 'motivation',
      answer: `I am drawn to ${company} because the ${role} opening closely matches my hands-on strengths in ${topSkills}. I enjoy owning features end to end and delivering reliable, user-facing software.`,
    },
    {
      questionPattern: 'biggest technical challenge',
      category: 'behavioral',
      answer: topProject
        ? `While building ${topProject.name} (${topProject.url}), ${
            topProject.description || 'I tackled performance and reliability bottlenecks end to end'
          }. Breaking the problem down systematically, validating assumptions with metrics, and shipping iteratively helped deliver a dependable result.`
        : achievement
          ? `One key highlight was: ${achievement}. I focused on clean architecture, thorough testing, and measurable outcomes.`
          : `I routinely tackle complex debugging and integration problems by isolating root causes, writing targeted tests, and shipping clean incremental fixes.`,
    },
    {
      questionPattern: 'notice period',
      category: 'logistics',
      answer: p.noticePeriod.trim() || 'Available to join on short notice / negotiable',
    },
    {
      questionPattern: 'expected ctc',
      category: 'compensation',
      answer: p.expectedCtc.trim() || 'Open to market-competitive compensation for this role',
    },
    {
      questionPattern: 'current ctc',
      category: 'compensation',
      answer: p.currentCtc.trim() || 'Happy to discuss during our conversation',
    },
    {
      questionPattern: 'years of experience',
      category: 'experience',
      answer: String(p.yearsExperience || 0),
    },
  ];

  if (topProject) {
    qa.push({
      questionPattern: 'project pitch',
      category: 'projects',
      answer: `${topProject.name} — ${topProject.description || 'Production project showcasing core skills'}${
        topProject.tags.length ? ` (Stack: ${topProject.tags.join(', ')})` : ''
      }. Live / Repo: ${topProject.url}`,
    });
  }

  return qa;
}
