import {
  DEFAULT_SETTINGS,
  normalizeUrl,
  cleanTitle,
  isDomainIgnored,
  isSafeFaviconUrl,
} from './shared/url-utils.js';
import { upsertVideo } from './shared/db.js';

async function getSettings() {
  const res = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
}

function updateBadge(enabled) {
  if (enabled) {
    chrome.action.setBadgeText({ text: '' });
  } else {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#64748B' });
  }
}

async function syncBadge() {
  const settings = await getSettings();
  updateBadge(settings.enabled !== false);
}

async function injectIntoOpenTabs() {
  if (!chrome.scripting?.executeScript || !chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const tab of tabs) {
      if (!tab.id) continue;
      chrome.scripting
        .executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['src/content.js'],
        })
        .catch(() => {});
    }
  } catch {
    // ignore query failures on restricted tabs
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const res = await chrome.storage.local.get('settings');
  if (!res.settings) {
    await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS } });
  }
  await syncBadge();
  await injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  syncBadge();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const next = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
  updateBadge(next.enabled !== false);
});

async function handleVideoRecord(payload, sender) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, reason: 'invalid_payload' };
  }

  const settings = await getSettings();
  if (!settings.enabled) {
    return { ok: false, reason: 'disabled' };
  }

  const isIframe = typeof sender?.frameId === 'number' && sender.frameId !== 0;
  const tabUrl = sender?.tab?.url || '';
  const tabTitle = sender?.tab?.title || '';
  const rawFavIcon = sender?.tab?.favIconUrl || '';
  const favIconUrl = isSafeFaviconUrl(rawFavIcon) ? rawFavIcon.trim() : '';

  // For embedded iframes, prefer parent tab URL so the record points to the page the user actually visited
  let effectiveUrl = payload.url || '';
  if (isIframe && tabUrl) {
    const tabNorm = normalizeUrl(tabUrl);
    if (tabNorm) {
      effectiveUrl = tabUrl;
    }
  } else if (!effectiveUrl && tabUrl) {
    effectiveUrl = tabUrl;
  }

  const norm = normalizeUrl(effectiveUrl);
  if (!norm) {
    return { ok: false, reason: 'invalid_url' };
  }

  if (isDomainIgnored(norm.domain, settings.ignoredDomains)) {
    return { ok: false, reason: 'ignored' };
  }

  let effectiveTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
  if (isIframe && tabTitle) {
    if (!effectiveTitle || effectiveTitle.toLowerCase() === norm.domain || effectiveTitle.length < 3) {
      effectiveTitle = tabTitle;
    }
  } else if (!effectiveTitle && tabTitle) {
    effectiveTitle = tabTitle;
  }

  const title = cleanTitle(effectiveTitle, norm.domain, norm.cleanUrl);

  const duration = Math.max(0, Math.min(86400 * 7, Math.round(Number(payload.duration) || 0)));
  const rawPos = Number(payload.lastPosition);
  const lastPosition = Number.isFinite(rawPos) && rawPos >= 0 ? Math.round(rawPos) : 0;
  const deltaSeconds = Math.max(0, Math.min(120, Math.round(Number(payload.deltaSeconds) || 0)));
  const watchedAt = Number(payload.watchedAt) || Date.now();

  await upsertVideo({
    canonicalUrl: norm.canonicalUrl,
    url: norm.cleanUrl,
    title,
    domain: norm.domain,
    favIconUrl,
    duration,
    lastPosition,
    deltaSeconds,
    watchedAt,
    isNewSession: Boolean(payload.isNewSession),
  });

  // Notify open Popup / History pages so new records appear live
  chrome.runtime.sendMessage({ type: 'VIDEO_SAVED' }).catch(() => {});

  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'VIDEO_RECORD') return false;

  handleVideoRecord(message.payload, sender)
    .then((result) => sendResponse(result))
    .catch((err) => {
      console.error('[Vellum] Failed to record video:', err);
      sendResponse({ ok: false, reason: 'error' });
    });

  return true;
});
