import type { CandidateProfile, CandidateProject } from '../types.js';

function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(text: string, maxChars = 88): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a clean, valid single/multi-page PDF 1.4 document with standard Helvetica font
 * using zero external dependencies.
 */
export function generateSimplePdfBuffer(params: { title: string; body: string }): Buffer {
  const allLines: string[] = [];
  for (const rawPara of params.body.replace(/\r\n/g, '\n').split('\n')) {
    if (!rawPara.trim()) {
      allLines.push('');
      continue;
    }
    allLines.push(...wrapLine(rawPara, 88));
  }

  const linesPerPage = 48;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, allLines.length); i += linesPerPage) {
    pages.push(allLines.slice(i, i + linesPerPage));
  }

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageObjNums: number[] = [];
  const nextObjStart = 4;

  pages.forEach((_, idx) => {
    pageObjNums.push(nextObjStart + idx * 2);
  });

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  );

  pages.forEach((lines, idx) => {
    const pageNum = nextObjStart + idx * 2;
    const contentNum = pageNum + 1;
    const cmds: string[] = ['BT'];
    if (idx === 0 && params.title.trim()) {
      cmds.push(`/F1 15 Tf`);
      cmds.push(`54 748 Td`);
      cmds.push(`(${escapePdfText(params.title.trim())}) Tj`);
      cmds.push(`/F1 10.5 Tf`);
      cmds.push(`0 -28 Td`);
    } else {
      cmds.push(`/F1 10.5 Tf`);
      cmds.push(`54 748 Td`);
    }

    for (let li = 0; li < lines.length; li++) {
      if (li > 0) cmds.push(`0 -14.5 Td`);
      const line = lines[li] ?? '';
      if (line) cmds.push(`(${escapePdfText(line)}) Tj`);
    }
    cmds.push('ET');
    const streamData = cmds.join('\n');

    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${Buffer.byteLength(streamData, 'utf8')} >>\nstream\n${streamData}\nendstream\nendobj\n`,
    );
  });

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export function buildCoverLetterText(params: {
  profile: CandidateProfile;
  company: string;
  role: string;
  location?: string;
  recipientName?: string;
  matchedSkills?: string[];
  projects?: CandidateProject[];
}): { title: string; body: string; filename: string } {
  const name = params.profile.fullName.trim() || 'Candidate';
  const role = params.role.trim() || 'Software Engineer';
  const company = params.company.trim() || 'your team';
  const greeting = params.recipientName?.trim()
    ? `Dear ${params.recipientName.trim().split(/\s+/)[0]},`
    : `Dear Hiring Team at ${company},`;
  const skills = (
    params.matchedSkills?.length ? params.matchedSkills : params.profile.skills
  )
    .slice(0, 6)
    .join(', ');
  const exp =
    params.profile.yearsExperience > 0 ? `${params.profile.yearsExperience}+ years` : 'hands-on';

  const contactHeader = [
    params.profile.email.trim(),
    params.profile.phone.trim(),
    params.profile.location.trim(),
  ]
    .filter(Boolean)
    .join(' | ');
  const links = [
    params.profile.linkedinUrl.trim(),
    params.profile.githubUrl.trim(),
    params.profile.portfolioUrl.trim(),
  ]
    .filter(Boolean)
    .join(' | ');

  const today = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const sections: string[] = [
    contactHeader,
    links,
    '',
    today,
    `Application: ${role} at ${company}${params.location?.trim() ? ` (${params.location.trim()})` : ''}`,
    '',
    greeting,
    '',
    `I am writing to express my strong interest in the ${role} position at ${company}. With ${exp} of experience${skills ? ` working with ${skills}` : ''}, I focus on shipping reliable, maintainable software with measurable impact.`,
  ];

  if (params.profile.summary.trim()) {
    sections.push('', params.profile.summary.trim().slice(0, 500));
  }

  if (params.projects && params.projects.length > 0) {
    sections.push('', 'Selected Relevant Work:');
    for (const p of params.projects.slice(0, 2)) {
      sections.push(`- ${p.name}: ${p.description || p.url} (${p.url})`);
    }
  } else if (params.profile.achievements && params.profile.achievements.length > 0) {
    sections.push('', 'Key Highlights:');
    for (const ach of params.profile.achievements.slice(0, 3)) {
      sections.push(`- ${ach}`);
    }
  }

  if (params.profile.noticePeriod.trim()) {
    sections.push('', `Availability / Notice Period: ${params.profile.noticePeriod.trim()}.`);
  }

  sections.push(
    '',
    'Thank you for your time and consideration. I have attached my resume and would welcome the opportunity to discuss how I can contribute.',
    '',
    'Sincerely,',
    name,
  );

  const safeCompany = company.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || 'Company';
  const safeName = name.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'Candidate';

  return {
    title: name,
    body: sections.filter((l, i) => !(l === '' && sections[i - 1] === '')).join('\n').trim(),
    filename: `Cover_Letter_${safeName}_${safeCompany}.pdf`,
  };
}
