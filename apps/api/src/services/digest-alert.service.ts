import type { AutomationRunReport, DecryptedEmailOutreachSettings } from '../types.js';
import {
  normalizeEmailAddress,
  sanitizeHeaderValue,
  type MailTransportFactory,
} from './email-outreach.service.js';

export function buildMorningDigestEmail(params: {
  report: AutomationRunReport;
  timeZone?: string;
}): { subject: string; text: string } {
  const r = params.report;
  const gateBadge = r.gateNotes.length > 0 ? ' [Action Needed]' : '';
  const subject = sanitizeHeaderValue(
    `ApplyPilot Digest (${r.runDate}): ${r.appliedCount} applied, ${r.phoneLeadsSaved} phone lead(s)${gateBadge}`,
    220,
  );

  const lines: string[] = [
    `ApplyPilot Daily Automation Report — ${r.runDate}`,
    `Trigger: ${r.triggerType.replace(/_/g, ' ')} | Status: ${r.phase.toUpperCase()}`,
    params.timeZone ? `Timezone: ${params.timeZone}` : '',
    '',
    `Summary: ${r.summary}`,
    '',
    `• Emails Found: ${r.emailsFound}`,
    `• New Drafts Added: ${r.draftsAdded}`,
    `• Applied (Sent): ${r.appliedCount}`,
    `• Failed: ${r.failedCount}`,
    `• Skipped: ${r.skippedCount}`,
    `• Phone-Only Leads Saved: ${r.phoneLeadsSaved}`,
    r.dailyCapHit ? '• Daily send cap reached — remaining items queued for tomorrow.' : '',
  ].filter(Boolean);

  if (r.gateNotes.length > 0) {
    lines.push('', 'ACTION NEEDED / PORTAL NOTICES:');
    for (const note of r.gateNotes) {
      lines.push(`  - ${note}`);
    }
  }

  if (r.appliedCompanies.length > 0) {
    lines.push('', `APPLIED COMPANIES (${r.appliedCompanies.length}):`);
    for (const c of r.appliedCompanies.slice(0, 30)) {
      const loc = c.location ? ` [${c.location}]` : '';
      const role = c.role ? ` — ${c.role}` : '';
      lines.push(`  ✓ ${c.company}${role}${loc} (${c.email})`);
    }
    if (r.appliedCompanies.length > 30) {
      lines.push(`  ...and ${r.appliedCompanies.length - 30} more on your Dashboard.`);
    }
  }

  if (r.notAppliedItems.length > 0) {
    lines.push('', `NOT APPLIED / NEEDS MANUAL ACTION (${r.notAppliedItems.length}):`);
    for (const item of r.notAppliedItems.slice(0, 30)) {
      const contact = item.email || item.phone || 'no contact';
      const role = item.role ? ` — ${item.role}` : '';
      lines.push(`  ! [${item.status}] ${item.company}${role} (${contact}): ${item.reason}`);
    }
    if (r.notAppliedItems.length > 30) {
      lines.push(`  ...and ${r.notAppliedItems.length - 30} more on your Dashboard.`);
    }
  }

  lines.push('', 'Open your ApplyPilot Dashboard (/dashboard) to inspect full details and phone leads.');
  return { subject, text: lines.join('\n') };
}

export async function sendDigestAlertEmail(params: {
  settings: DecryptedEmailOutreachSettings;
  report: AutomationRunReport;
  transportFactory: MailTransportFactory;
  force?: boolean;
}): Promise<{ sent: boolean; recipient: string; message: string }> {
  if (!params.force && !params.settings.digestEmailEnabled) {
    return { sent: false, recipient: '', message: 'Digest email alerts are disabled.' };
  }
  if (!params.settings.isConfigured) {
    return { sent: false, recipient: '', message: 'SMTP is not configured for digest alerts.' };
  }

  const recipient = sanitizeHeaderValue(
    normalizeEmailAddress(
      params.settings.digestRecipientEmail || params.settings.fromEmail || params.settings.smtpUser,
    ),
    200,
  );
  const fromEmail = sanitizeHeaderValue(
    params.settings.fromEmail || params.settings.smtpUser,
    200,
  );
  if (!recipient || !fromEmail) {
    return { sent: false, recipient: '', message: 'No digest recipient email configured.' };
  }

  const { subject, text } = buildMorningDigestEmail({
    report: params.report,
    timeZone: params.settings.automationTimezone,
  });

  const transport = params.transportFactory({
    smtpHost: params.settings.smtpHost,
    smtpPort: params.settings.smtpPort,
    smtpSecure: params.settings.smtpSecure,
    smtpUser: params.settings.smtpUser,
    smtpPass: params.settings.smtpPass,
  });

  try {
    await transport.sendMail({
      from: `"ApplyPilot Alerts" <${fromEmail}>`,
      to: recipient,
      subject,
      text,
    });
    return { sent: true, recipient, message: `Digest sent to ${recipient}.` };
  } catch (err) {
    return {
      sent: false,
      recipient,
      message: err instanceof Error ? err.message.slice(0, 200) : 'Digest send failed.',
    };
  } finally {
    transport.close?.();
  }
}
