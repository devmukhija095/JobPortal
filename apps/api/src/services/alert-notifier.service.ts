import type { AutomationRunReport, DecryptedEmailOutreachSettings } from '../types.js';
import { sendDigestAlertEmail } from './digest-alert.service.js';
import type { MailTransportFactory } from './email-outreach.service.js';

export type FetchLike = typeof fetch;

export async function sendTelegramAlert(params: {
  botToken: string;
  chatId: string;
  text: string;
  fetchFn?: FetchLike;
}): Promise<{ ok: boolean; message: string }> {
  const token = params.botToken.trim();
  const chatId = params.chatId.trim();
  if (!token || !chatId) {
    return { ok: false, message: 'Telegram bot token and chat ID are required.' };
  }
  const fetchFn = params.fetchFn ?? fetch;
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: params.text.slice(0, 3900),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      return { ok: false, message: `Telegram returned HTTP ${res.status}.` };
    }
    return { ok: true, message: 'Telegram alert sent.' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message.slice(0, 160) : 'Telegram send failed.' };
  }
}

export async function sendWebhookAlert(params: {
  webhookUrl: string;
  title: string;
  text: string;
  metadata?: Record<string, unknown>;
  fetchFn?: FetchLike;
}): Promise<{ ok: boolean; message: string }> {
  const rawUrl = params.webhookUrl.trim();
  if (!rawUrl) return { ok: false, message: 'Webhook URL is empty.' };
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, message: 'Webhook URL must use http:// or https://.' };
    }
    // Block cloud metadata hosts
    if (['169.254.169.254', 'metadata.google.internal', 'metadata.azure.internal'].includes(parsed.hostname.toLowerCase())) {
      return { ok: false, message: 'Blocked webhook destination.' };
    }
  } catch {
    return { ok: false, message: 'Invalid webhook URL.' };
  }

  const fetchFn = params.fetchFn ?? fetch;
  try {
    const res = await fetchFn(parsed.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: params.title,
        text: params.text,
        content: params.text, // Discord-compatible
        message: params.text, // Generic / WhatsApp gateway compatible
        ...(params.metadata ?? {}),
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      return { ok: false, message: `Webhook returned HTTP ${res.status}.` };
    }
    return { ok: true, message: 'Webhook alert sent.' };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message.slice(0, 160) : 'Webhook failed.' };
  }
}

export function formatPushAlertText(report: AutomationRunReport): string {
  const header =
    report.gateNotes.length > 0
      ? `ApplyPilot [Action Needed] (${report.runDate})`
      : `ApplyPilot Report (${report.runDate})`;
  const lines = [
    header,
    `Applied: ${report.appliedCount} | Failed: ${report.failedCount} | Skipped: ${report.skippedCount} | Phone Leads: ${report.phoneLeadsSaved}`,
    report.summary,
  ];
  if (report.gateNotes.length > 0) {
    lines.push('Gates:', ...report.gateNotes.slice(0, 5).map((g) => `- ${g}`));
  }
  return lines.join('\n');
}

export async function dispatchAllPushAlerts(params: {
  settings: DecryptedEmailOutreachSettings;
  report: AutomationRunReport;
  transportFactory: MailTransportFactory;
  fetchFn?: FetchLike;
  customTitle?: string;
  customText?: string;
}): Promise<{
  email: boolean;
  telegram: boolean;
  webhook: boolean;
}> {
  const text = params.customText ?? formatPushAlertText(params.report);
  const title = params.customTitle ?? `ApplyPilot Alert (${params.report.runDate})`;

  const results = { email: false, telegram: false, webhook: false };

  if (params.settings.digestEmailEnabled && params.settings.isConfigured) {
    const res = await sendDigestAlertEmail({
      settings: params.settings,
      report: params.report,
      transportFactory: params.transportFactory,
    });
    results.email = res.sent;
  }

  if (params.settings.telegramBotToken && params.settings.telegramChatId) {
    const res = await sendTelegramAlert({
      botToken: params.settings.telegramBotToken,
      chatId: params.settings.telegramChatId,
      text,
      fetchFn: params.fetchFn,
    });
    results.telegram = res.ok;
  }

  if (params.settings.alertWebhookUrl) {
    const res = await sendWebhookAlert({
      webhookUrl: params.settings.alertWebhookUrl,
      title,
      text,
      metadata: { runDate: params.report.runDate, phase: params.report.phase },
      fetchFn: params.fetchFn,
    });
    results.webhook = res.ok;
  }

  return results;
}
