chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'applypilot_extract_post') return;

  const selection = String(window.getSelection?.() || '').trim();
  if (selection.length >= 10) {
    sendResponse({
      text: selection.slice(0, 12000),
      url: location.href,
      title: document.title,
    });
    return;
  }

  // Fallback: collect visible post/article text or page body text containing hiring contact info
  const candidates = Array.from(
    document.querySelectorAll('article, main, [role="article"], .feed-shared-update-v2'),
  )
    .map((el) => String(el.innerText || '').trim())
    .filter((t) => t.length >= 40 && (/@|phone|whatsapp|\+?\d{10}/i.test(t) || /hiring/i.test(t)));

  const best = candidates.length > 0 ? candidates.slice(0, 5).join('\n\n---\n\n') : String(document.body?.innerText || '').trim();
  sendResponse({
    text: best.slice(0, 12000),
    url: location.href,
    title: document.title,
  });
});
