import {
  DEFAULT_SETTINGS,
  normalizeUrl,
  isDomainIgnored,
  isSafeOpenUrl,
  isSafeFaviconUrl,
  domainInitial,
} from './shared/url-utils.js';
import {
  formatDuration,
  formatTotalWatchTime,
  formatRelativeTime,
} from './shared/format.js';
import {
  queryVideos,
  getStats,
  deleteVideo,
  exportAllVideos,
} from './shared/db.js';

const PAGE_SIZE = 30;
const THEME_ORDER = ['auto', 'light', 'dark'];
const THEME_LABELS = {
  auto: '切换主题（跟随系统）',
  light: '切换主题（当前浅色）',
  dark: '切换主题（当前深色）',
};

const totalBadge = document.getElementById('totalBadge');
const themeBtn = document.getElementById('themeBtn');
const recordToggle = document.getElementById('recordToggle');
const searchField = document.querySelector('.search-field');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const ignoreSiteBtn = document.getElementById('ignoreSiteBtn');
const ignoreSiteLabel = document.getElementById('ignoreSiteLabel');
const videoList = document.getElementById('videoList');
const loadMoreBtn = document.getElementById('loadMoreBtn');
const emptyState = document.getElementById('emptyState');
const emptyTitle = document.getElementById('emptyTitle');
const emptyDesc = document.getElementById('emptyDesc');
const openHistoryBtn = document.getElementById('openHistoryBtn');
const exportJsonBtn = document.getElementById('exportJsonBtn');
const toastEl = document.getElementById('toast');

let settings = { ...DEFAULT_SETTINGS };
let activeDomain = '';
let currentQuery = '';
let offset = 0;
let loading = false;
let searchTimer = null;
let toastTimer = null;
let liveRefreshTimer = null;

function applyTheme(theme) {
  const mode = THEME_ORDER.includes(theme) ? theme : 'auto';
  if (mode === 'auto') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = mode;
  }
  themeBtn.dataset.mode = mode;
  themeBtn.title = THEME_LABELS[mode];
}

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 2000);
}

function createDeleteIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M18 6 6 18M6 6l12 12');
  svg.appendChild(path);
  return svg;
}

function getChromeFaviconUrl(v) {
  const target = v.domain && v.domain !== 'local-file' ? `https://${v.domain}/` : (v.url || '');
  if (!target || !chrome?.runtime?.getURL) return '';
  return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(target)}&size=32`);
}

function createSiteIcon(v) {
  const plate = document.createElement('span');
  plate.className = 'site-favicon-plate';

  const candidates = [];
  if (isSafeFaviconUrl(v.favIconUrl)) {
    candidates.push(v.favIconUrl.trim());
  }
  const chromeFav = getChromeFaviconUrl(v);
  if (chromeFav && !candidates.includes(chromeFav)) {
    candidates.push(chromeFav);
  }

  const showFallback = () => {
    plate.textContent = '';
    const fb = document.createElement('span');
    fb.className = 'site-favicon-fallback';
    fb.textContent = domainInitial(v.domain);
    plate.appendChild(fb);
  };

  if (candidates.length === 0) {
    showFallback();
    return plate;
  }

  const img = document.createElement('img');
  img.className = 'site-favicon-img';
  img.alt = '';
  img.decoding = 'async';
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';

  let idx = 0;
  img.addEventListener('error', () => {
    idx += 1;
    if (idx < candidates.length) {
      img.src = candidates[idx];
    } else {
      showFallback();
    }
  });
  img.src = candidates[0];
  plate.appendChild(img);
  return plate;
}

async function loadSettings() {
  const res = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
  recordToggle.checked = settings.enabled !== false;
  applyTheme(settings.theme);
  updateIgnoreButton();
}

async function saveSettings(patch) {
  settings = { ...settings, ...patch };
  await chrome.storage.local.set({ settings });
  applyTheme(settings.theme);
  updateIgnoreButton();
}

async function detectActiveTabDomain() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) return;
    const norm = normalizeUrl(tab.url);
    if (norm && norm.domain && norm.domain !== 'local-file') {
      activeDomain = norm.domain;
      ignoreSiteBtn.disabled = false;
      updateIgnoreButton();
    }
  } catch {
    // ignore restricted tabs
  }
}

function updateIgnoreButton() {
  if (!activeDomain) {
    ignoreSiteBtn.disabled = true;
    ignoreSiteLabel.textContent = '屏蔽';
    ignoreSiteBtn.classList.remove('active');
    return;
  }
  const ignored = isDomainIgnored(activeDomain, settings.ignoredDomains);
  ignoreSiteBtn.disabled = false;
  if (ignored) {
    ignoreSiteLabel.textContent = '已屏蔽';
    ignoreSiteBtn.title = `取消屏蔽 ${activeDomain}`;
    ignoreSiteBtn.classList.add('active');
  } else {
    ignoreSiteLabel.textContent = '屏蔽';
    ignoreSiteBtn.title = `不记录 ${activeDomain}`;
    ignoreSiteBtn.classList.remove('active');
  }
}

async function refreshStats() {
  try {
    const stats = await getStats();
    totalBadge.textContent = String(stats.totalVideos || 0);
  } catch (err) {
    console.error('[Vellum] Popup stats error:', err);
  }
}

function buildVideoItem(v, indexInBatch) {
  const row = document.createElement('div');
  row.className = 'video-item';
  row.dataset.id = String(v.id);
  const delay = Math.min(indexInBatch, 10) * 22;
  row.style.setProperty('--enter-delay', `${delay}ms`);

  // Meta row with official favicon stamp plate
  const meta = document.createElement('div');
  meta.className = 'item-meta';
  meta.appendChild(createSiteIcon(v));

  const domainSpan = document.createElement('span');
  domainSpan.className = 'item-domain';
  domainSpan.textContent = v.domain || '未知站点';
  domainSpan.title = v.domain || '';
  meta.appendChild(domainSpan);

  const sep = document.createElement('span');
  sep.className = 'item-sep';
  sep.textContent = '·';
  meta.appendChild(sep);

  const timeSpan = document.createElement('span');
  timeSpan.className = 'item-time';
  timeSpan.textContent = formatRelativeTime(v.lastWatchedAt);
  meta.appendChild(timeSpan);

  if ((v.watchCount || 1) > 1) {
    const sep2 = document.createElement('span');
    sep2.className = 'item-sep';
    sep2.textContent = '·';
    meta.appendChild(sep2);

    const countSpan = document.createElement('span');
    countSpan.className = 'item-repeat';
    countSpan.textContent = `${v.watchCount} 次`;
    meta.appendChild(countSpan);
  }

  row.appendChild(meta);

  // Title link (safe URL check, textContent only)
  const titleEl = document.createElement(isSafeOpenUrl(v.url) ? 'a' : 'span');
  titleEl.className = 'item-title';
  titleEl.textContent = v.title || v.url || '未命名视频';
  titleEl.title = v.url || '';
  if (titleEl.tagName === 'A') {
    titleEl.href = v.url;
    titleEl.target = '_blank';
    titleEl.rel = 'noopener noreferrer';
  }
  row.appendChild(titleEl);

  // Progress / watched duration row
  const hasProgress = (v.duration || 0) > 0 && (v.lastPosition || 0) > 0;
  const hasWatched = (v.watchedSeconds || 0) > 0;
  if (hasProgress || hasWatched) {
    const progRow = document.createElement('div');
    progRow.className = 'item-progress-row';

    if (hasProgress) {
      const pct = Math.max(0, Math.min(100, Math.round((v.lastPosition / v.duration) * 100)));
      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      progRow.appendChild(track);

      const durText = document.createElement('span');
      durText.className = 'item-duration';
      durText.textContent = `${formatDuration(v.lastPosition)} / ${formatDuration(v.duration)}`;
      progRow.appendChild(durText);
    } else {
      const durText = document.createElement('span');
      durText.className = 'item-duration';
      durText.textContent = `已看 ${formatTotalWatchTime(v.watchedSeconds)}`;
      progRow.appendChild(durText);
    }

    row.appendChild(progRow);
  }

  // Delete button
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'delete-btn';
  delBtn.title = '删除这条记录';
  delBtn.setAttribute('aria-label', '删除这条记录');
  delBtn.appendChild(createDeleteIcon());
  delBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    row.classList.add('is-removing');
    await Promise.all([
      deleteVideo(v.id),
      new Promise((resolve) => setTimeout(resolve, 220)),
    ]);
    row.remove();
    offset = Math.max(0, offset - 1);
    await refreshStats();
    if (videoList.children.length === 0) {
      emptyState.hidden = false;
    }
    showToast('已删除');
  });
  row.appendChild(delBtn);

  return row;
}

async function loadVideos(reset = false) {
  if (loading) return;
  loading = true;
  if (reset) {
    offset = 0;
    videoList.textContent = '';
    loadMoreBtn.hidden = true;
  }

  try {
    const { items, hasMore } = await queryVideos({
      query: currentQuery,
      offset,
      limit: PAGE_SIZE,
    });

    const frag = document.createDocumentFragment();
    for (let i = 0; i < items.length; i++) {
      frag.appendChild(buildVideoItem(items[i], i));
    }
    videoList.appendChild(frag);
    offset += items.length;
    loadMoreBtn.hidden = !hasMore;

    if (videoList.children.length === 0) {
      emptyState.hidden = false;
      if (currentQuery) {
        emptyTitle.textContent = '未找到匹配的视频';
        emptyDesc.textContent = '换个关键词试试';
      } else {
        emptyTitle.textContent = '还没有视频记录';
        emptyDesc.textContent = '任意网站播放视频都会自动落纸成档';
      }
    } else {
      emptyState.hidden = true;
    }
  } catch (err) {
    console.error('[Vellum] Popup load error:', err);
    showToast('读取记录失败');
  } finally {
    loading = false;
  }
}

themeBtn.addEventListener('click', async () => {
  const cur = THEME_ORDER.includes(settings.theme) ? settings.theme : 'auto';
  const next = THEME_ORDER[(THEME_ORDER.indexOf(cur) + 1) % THEME_ORDER.length];
  await saveSettings({ theme: next });
  const textMap = { auto: '主题：跟随系统', light: '主题：浅色纸皮', dark: '主题：纯黑纸皮' };
  showToast(textMap[next]);
});

recordToggle.addEventListener('change', async () => {
  await saveSettings({ enabled: recordToggle.checked });
  showToast(recordToggle.checked ? '已开启自动记录' : '已暂停记录');
});

searchInput.addEventListener('input', () => {
  const val = searchInput.value;
  searchField.classList.toggle('has-value', val.length > 0);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    currentQuery = val.trim();
    loadVideos(true);
  }, 150);
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  searchField.classList.remove('has-value');
  currentQuery = '';
  searchInput.focus();
  loadVideos(true);
});

ignoreSiteBtn.addEventListener('click', async () => {
  if (!activeDomain) return;
  const list = Array.isArray(settings.ignoredDomains) ? [...settings.ignoredDomains] : [];
  if (isDomainIgnored(activeDomain, list)) {
    const next = list.filter((d) => {
      const clean = d.toLowerCase().replace(/^www\./, '');
      return !(activeDomain === clean || activeDomain.endsWith(`.${clean}`));
    });
    await saveSettings({ ignoredDomains: next });
    showToast(`已恢复记录 ${activeDomain}`);
  } else {
    list.push(activeDomain);
    await saveSettings({ ignoredDomains: list });
    showToast(`已屏蔽 ${activeDomain}`);
  }
});

loadMoreBtn.addEventListener('click', () => loadVideos(false));

openHistoryBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/history.html') });
});

exportJsonBtn.addEventListener('click', async () => {
  try {
    const data = await exportAllVideos();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `vellum-history-${dateStr}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出 ${data.length} 条记录`);
  } catch (err) {
    console.error(err);
    showToast('导出失败');
  }
});

// Live sync when new videos are recorded or settings change
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'VIDEO_SAVED') return;
  clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(() => {
    refreshStats();
    loadVideos(true);
  }, 400);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
  recordToggle.checked = settings.enabled !== false;
  applyTheme(settings.theme);
  updateIgnoreButton();
});

// Initialize
loadSettings();
detectActiveTabDomain();
refreshStats();
loadVideos(true);
