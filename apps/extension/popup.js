const apiUrlInput = document.getElementById('apiUrl');
const tokenInput = document.getElementById('token');
const platformSelect = document.getElementById('platform');
const syncCookiesBtn = document.getElementById('syncCookiesBtn');
const sendPostBtn = document.getElementById('sendPostBtn');
const statusEl = document.getElementById('status');

function setStatus(message, kind = '') {
  statusEl.textContent = message;
  statusEl.className = kind;
  statusEl.style.display = 'block';
}

function detectPlatformFromUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.includes('linkedin.')) return 'linkedin';
    if (host.includes('naukri.')) return 'naukri';
    if (host.includes('indeed.')) return 'indeed';
    if (host.includes('wellfound.') || host.includes('angel.co')) return 'wellfound';
    if (host.includes('instahyre.')) return 'instahyre';
    if (host.includes('cutshort.')) return 'cutshort';
    if (host.includes('foundit.') || host.includes('monsterindia.')) return 'foundit';
    if (host.includes('internshala.')) return 'internshala';
    if (host.includes('glassdoor.')) return 'glassdoor';
  } catch {
    // ignore
  }
  return 'company_ats';
}

function normalizeSameSite(val) {
  const s = String(val || '').toLowerCase();
  if (s === 'strict') return 'Strict';
  if (s === 'lax') return 'Lax';
  if (s === 'no_restriction' || s === 'none') return 'None';
  return 'Lax';
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !tab.url) {
    throw new Error('Open a job portal or hiring post tab first.');
  }
  return tab;
}

async function saveConfig() {
  const apiUrl = apiUrlInput.value.trim().replace(/\/+$/, '');
  const token = tokenInput.value.trim();
  const platform = platformSelect.value;
  await chrome.storage.local.set({ apiUrl, token, platform });
  return { apiUrl, token, platform };
}

async function init() {
  const saved = await chrome.storage.local.get(['apiUrl', 'token', 'platform']);
  apiUrlInput.value = saved.apiUrl || 'http://localhost:4000';
  tokenInput.value = saved.token || '';
  if (saved.platform) platformSelect.value = saved.platform;

  try {
    const tab = await getActiveTab();
    if (/^https?:/i.test(tab.url || '')) {
      const detected = detectPlatformFromUrl(tab.url);
      if (detected && (detected !== 'company_ats' || !saved.platform)) {
        platformSelect.value = detected;
      }
    }
  } catch {
    // ignore
  }
}

syncCookiesBtn.addEventListener('click', async () => {
  syncCookiesBtn.disabled = true;
  try {
    const { apiUrl, token, platform } = await saveConfig();
    if (!apiUrl || !token) {
      throw new Error('Enter your ApplyPilot API URL and Bearer Token.');
    }
    const tab = await getActiveTab();
    if (!/^https?:/i.test(tab.url || '')) {
      throw new Error('Active tab must be an http/https webpage.');
    }

    const cookies = await chrome.cookies.getAll({ url: tab.url });
    if (!cookies || cookies.length === 0) {
      throw new Error('No cookies found for this tab. Sign in on the site first.');
    }

    const normalized = cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path || '/',
      expires: typeof c.expirationDate === 'number' ? c.expirationDate : -1,
      httpOnly: Boolean(c.httpOnly),
      secure: Boolean(c.secure),
      sameSite:
        normalizeSameSite(c.sameSite) === 'None' && !c.secure
          ? 'Lax'
          : normalizeSameSite(c.sameSite),
    }));

    const res = await fetch(`${apiUrl}/api/agent/${encodeURIComponent(platform)}/import-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ rawCookies: JSON.stringify(normalized) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `API returned HTTP ${res.status}`);
    }
    setStatus(`Synced ${data.importedCount ?? normalized.length} cookie(s) to ${platform}.`, 'ok');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Cookie sync failed.', 'err');
  } finally {
    syncCookiesBtn.disabled = false;
  }
});

async function extractPostFromTab(tab) {
  try {
    const resp = await chrome.tabs.sendMessage(tab.id, { type: 'applypilot_extract_post' });
    if (resp && resp.text) return resp;
  } catch {
    // Content script may not be loaded on a tab opened before extension install
  }
  const [injected] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const sel = String(window.getSelection?.() || '').trim();
      const text = sel.length >= 10 ? sel : String(document.body?.innerText || '').trim();
      return { text: text.slice(0, 12000), url: location.href };
    },
  });
  return injected?.result || { text: '', url: tab.url || '' };
}

sendPostBtn.addEventListener('click', async () => {
  sendPostBtn.disabled = true;
  try {
    const { apiUrl, token, platform } = await saveConfig();
    if (!apiUrl || !token) {
      throw new Error('Enter your ApplyPilot API URL and Bearer Token.');
    }
    const tab = await getActiveTab();
    const extracted = await extractPostFromTab(tab);
    if (!extracted.text || extracted.text.trim().length < 3) {
      throw new Error('Select a hiring post or open a page containing hiring text first.');
    }

    const res = await fetch(`${apiUrl}/api/outreach/items/import-text`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        text: extracted.text,
        platform,
        sourceUrl: extracted.url || tab.url || '',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `API returned HTTP ${res.status}`);
    }
    setStatus(
      `Sent! Emails found: ${data.foundCount ?? 0} (${data.addedCount ?? 0} drafted), Phone leads: ${data.phoneLeadsAddedCount ?? 0}.`,
      'ok',
    );
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Send failed.', 'err');
  } finally {
    sendPostBtn.disabled = false;
  }
});

init();
