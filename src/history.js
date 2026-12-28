import {
  DEFAULT_SETTINGS,
  isSafeOpenUrl,
  isSafeFaviconUrl,
  domainInitial,
} from './shared/url-utils.js';
import {
  formatDuration,
  formatTotalWatchTime,
  formatDateGroup,
  formatFullDateTime,
  formatBytes,
  videosToCsv,
} from './shared/format.js';
import {
  queryVideos,
  getStats,
  getDomains,
  deleteVideo,
  clearAllVideos,
  exportAllVideos,
  importVideos,
} from './shared/db.js';

const PAGE_SIZE = 50;
const THEME_ORDER = ['auto', 'light', 'dark'];

const topbar = document.getElementById('topbar');
const recordToggle = document.getElementById('recordToggle');
const recordPill = document.getElementById('recordPill');
const recordStatusText = document.getElementById('recordStatusText');
const exportJsonBtn = document.getElementById('exportJsonBtn');
const exportCsvBtn = document.getElementById('exportCsvBtn');
const importBtn = document.getElementById('importBtn');
const importFileInput = document.getElementById('importFileInput');
const settingsBtn = document.getElementById('settingsBtn');

const statTotalVideos = document.getElementById('statTotalVideos');
const statTotalWatch = document.getElementById('statTotalWatch');
const statTodayCount = document.getElementById('statTodayCount');
const statStorage = document.getElementById('statStorage');

const searchField = document.querySelector('.search-field');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearchBtn');
const domainSelect = document.getElementById('domainSelect');
const dateSelect = document.getElementById('dateSelect');
const sortSelect = document.getElementById('sortSelect');
const clearAllBtn = document.getElementById('clearAllBtn');

const historyList = document.getElementById('historyList');
const sentinel = document.getElementById('sentinel');
const loadMoreBtn = document.getElementById('loadMoreBtn');
const emptyState = document.getElementById('emptyState');
const emptyTitle = document.getElementById('emptyTitle');
const emptyDesc = document.getElementById('emptyDesc');

const settingsDialog = document.getElementById('settingsDialog');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const settingsEnabled = document.getElementById('settingsEnabled');
const themeSegmented = document.getElementById('themeSegmented');
const themeButtons = Array.from(themeSegmented.querySelectorAll('.seg-btn'));
const settingsMinSeconds = document.getElementById('settingsMinSeconds');
const ignoredDomainInput = document.getElementById('ignoredDomainInput');
const addIgnoredDomainBtn = document.getElementById('addIgnoredDomainBtn');
const ignoredDomainList = document.getElementById('ignoredDomainList');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');

const clearDialog = document.getElementById('clearDialog');
const closeClearBtn = document.getElementById('closeClearBtn');
const cancelClearBtn = document.getElementById('cancelClearBtn');
const confirmClearBtn = document.getElementById('confirmClearBtn');

const toastEl = document.getElementById('toast');

let settings = { ...DEFAULT_SETTINGS };
let draftIgnoredDomains = [];
let draftTheme = 'auto';
let offset = 0;
let hasMore = false;
let loading = false;
let lastGroupLabel = '';
let lastGroupCard = null;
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
}

function syncThemeSegmented(mode) {
  const safe = THEME_ORDER.includes(mode) ? mode : 'auto';
  draftTheme = safe;
  themeSegmented.dataset.index = String(THEME_ORDER.indexOf(safe));
  for (const btn of themeButtons) {
    btn.setAttribute('aria-checked', btn.dataset.theme === safe ? 'true' : 'false');
  }
}

function showToast(msg, durationMs = 2400) {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, durationMs);
}

function closeDialogSmooth(dialog) {
  if (!dialog.open || dialog.classList.contains('is-closing')) return;
  dialog.classList.add('is-closing');
  setTimeout(() => {
    dialog.classList.remove('is-closing');
    if (dialog.open) dialog.close();
  }, 160);
}

function createTrashIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6');
  svg.appendChild(path);
  return svg;
}

function updateToggleUI(enabled) {
  recordToggle.checked = enabled;
  recordStatusText.textContent = enabled ? '记录中' : '已暂停';
  recordPill.classList.toggle('paused', !enabled);
}

async function loadSettings() {
  const res = await chrome.storage.local.get('settings');
  settings = { ...DEFAULT_SETTINGS, ...(res.settings || {}) };
  updateToggleUI(settings.enabled !== false);
  applyTheme(settings.theme);
}

async function saveSettings(patch) {
  settings = { ...settings, ...patch };
  await chrome.storage.local.set({ settings });
  updateToggleUI(settings.enabled !== false);
  applyTheme(settings.theme);
}

function getDateRange(preset) {
  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { dateFrom: start.getTime(), dateTo: 0 };
  }
  if (preset === '7d') {
    return { dateFrom: Date.now() - 7 * 86400000, dateTo: 0 };
  }
  if (preset === '30d') {
    return { dateFrom: Date.now() - 30 * 86400000, dateTo: 0 };
  }
  return { dateFrom: 0, dateTo: 0 };
}

async function refreshStatsAndDomains() {
  try {
    const [stats, domains] = await Promise.all([getStats(), getDomains()]);
    statTotalVideos.textContent = String(stats.totalVideos || 0);
    statTotalWatch.textContent = formatTotalWatchTime(stats.totalWatchedSeconds || 0);
    statTodayCount.textContent = String(stats.todayCount || 0);

    const prevDomain = domainSelect.value;
    domainSelect.textContent = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = '全部站点';
    domainSelect.appendChild(allOpt);

    for (const d of domains) {
      const opt = document.createElement('option');
      opt.value = d.domain;
      opt.textContent = `${d.domain} (${d.count})`;
      domainSelect.appendChild(opt);
    }
    if (prevDomain && domains.some((d) => d.domain === prevDomain)) {
      domainSelect.value = prevDomain;
    }
  } catch (err) {
    console.error('[Vellum] Stats error:', err);
  }

  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const used = formatBytes(est.usage || 0);
      statStorage.textContent = `${used} / 无限制`;
    } else {
      statStorage.textContent = '无限制';
    }
  } catch {
    statStorage.textContent = '无限制';
  }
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

function createVideoRow(v, sortBy, indexInBatch) {
  const row = document.createElement('div');
  row.className = 'video-row';
  const delay = Math.min(indexInBatch, 10) * 20;
  row.style.setProperty('--enter-delay', `${delay}ms`);

  row.appendChild(createSiteIcon(v));

  const main = document.createElement('div');
  main.className = 'row-main';

  const titleEl = document.createElement(isSafeOpenUrl(v.url) ? 'a' : 'span');
  titleEl.className = 'row-title';
  titleEl.textContent = v.title || v.url || '未命名视频';
  titleEl.title = v.url || '';
  if (titleEl.tagName === 'A') {
    titleEl.href = v.url;
    titleEl.target = '_blank';
    titleEl.rel = 'noopener noreferrer';
  }
  main.appendChild(titleEl);

  const meta = document.createElement('div');
  meta.className = 'row-meta';

  const domainSpan = document.createElement('span');
  domainSpan.textContent = v.domain || '未知站点';
  meta.appendChild(domainSpan);

  if ((v.watchedSeconds || 0) > 0) {
    const watchSpan = document.createElement('span');
    watchSpan.textContent = `· 累计观看 ${formatTotalWatchTime(v.watchedSeconds)}`;
    meta.appendChild(watchSpan);
  }

  if ((v.watchCount || 1) > 1) {
    const dot = document.createElement('span');
    dot.textContent = '·';
    meta.appendChild(dot);

    const repeatSpan = document.createElement('span');
    repeatSpan.className = 'meta-repeat';
    repeatSpan.textContent = `观看 ${v.watchCount} 次`;
    meta.appendChild(repeatSpan);
  }

  main.appendChild(meta);

  if ((v.duration || 0) > 0 && (v.lastPosition || 0) > 0) {
    const pct = Math.max(0, Math.min(100, Math.round((v.lastPosition / v.duration) * 100)));
    const prog = document.createElement('div');
    prog.className = 'row-progress';
    const track = document.createElement('div');
    track.className = 'progress-track';
    const fill = document.createElement('div');
    fill.className = 'progress-fill';
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    prog.appendChild(track);

    const label = document.createElement('span');
    label.className = 'progress-label';
    label.textContent = `${formatDuration(v.lastPosition)} / ${formatDuration(v.duration)} (${pct}%)`;
    prog.appendChild(label);

    main.appendChild(prog);
  }

  row.appendChild(main);

  const side = document.createElement('div');
  side.className = 'row-side';

  const timeEl = document.createElement('span');
  timeEl.className = 'row-time';
  const ts = sortBy === 'firstWatchedAt' ? v.firstWatchedAt : v.lastWatchedAt;
  timeEl.textContent = formatFullDateTime(ts);
  side.appendChild(timeEl);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'row-delete';
  delBtn.appendChild(createTrashIcon());
  const delText = document.createElement('span');
  delText.textContent = '删除';
  delBtn.appendChild(delText);
  delBtn.addEventListener('click', async () => {
    row.classList.add('is-removing');
    await Promise.all([
      deleteVideo(v.id),
      new Promise((resolve) => setTimeout(resolve, 220)),
    ]);
    const parentCard = row.parentElement;
    row.remove();
    if (parentCard && parentCard.children.length === 0) {
      const prevHeader = parentCard.previousElementSibling;
      if (prevHeader && prevHeader.classList.contains('date-group-header')) {
        prevHeader.remove();
      }
      parentCard.remove();
    }
    offset = Math.max(0, offset - 1);
    await refreshStatsAndDomains();
    if (historyList.children.length === 0) {
      emptyState.hidden = false;
    }
    showToast('已删除该记录');
  });
  side.appendChild(delBtn);

  row.appendChild(side);
  return row;
}

async function loadVideos(reset = false) {
  if (loading) return;
  loading = true;

  if (reset) {
    offset = 0;
    hasMore = false;
    lastGroupLabel = '';
    lastGroupCard = null;
    historyList.textContent = '';
    loadMoreBtn.hidden = true;
  }

  const query = searchInput.value.trim();
  const domain = domainSelect.value;
  const sortBy = sortSelect.value;
  const { dateFrom, dateTo } = getDateRange(dateSelect.value);
  const groupByDate = sortBy === 'lastWatchedAt' || sortBy === 'firstWatchedAt';

  try {
    const res = await queryVideos({
      query,
      domain,
      dateFrom,
      dateTo,
      sortBy,
      offset,
      limit: PAGE_SIZE,
    });

    hasMore = res.hasMore;
    offset += res.items.length;

    for (let i = 0; i < res.items.length; i++) {
      const v = res.items[i];
      const groupLabel = groupByDate
        ? formatDateGroup(sortBy === 'firstWatchedAt' ? v.firstWatchedAt : v.lastWatchedAt)
        : '全部结果';

      if (!lastGroupCard || groupLabel !== lastGroupLabel) {
        if (groupByDate) {
          const header = document.createElement('div');
          header.className = 'date-group-header';
          header.textContent = groupLabel;
          historyList.appendChild(header);
        }
        const card = document.createElement('div');
        card.className = 'group-card';
        historyList.appendChild(card);
        lastGroupLabel = groupLabel;
        lastGroupCard = card;
      }

      lastGroupCard.appendChild(createVideoRow(v, sortBy, i));
    }

    loadMoreBtn.hidden = !hasMore;

    if (offset === 0) {
      emptyState.hidden = false;
      if (query || domain || dateSelect.value !== 'all') {
        emptyTitle.textContent = '没有符合筛选条件的记录';
        emptyDesc.textContent = '尝试清空搜索词或切换站点/时间筛选。';
      } else {
        emptyTitle.textContent = '暂无观看记录';
        emptyDesc.textContent = '在任意网站播放视频达到设定时长后，记录会自动出现在这里。';
      }
    } else {
      emptyState.hidden = true;
    }
  } catch (err) {
    console.error('[Vellum] Query error:', err);
    showToast('加载记录失败');
  } finally {
    loading = false;
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function renderIgnoredDomains() {
  ignoredDomainList.textContent = '';
  for (let i = 0; i < draftIgnoredDomains.length; i++) {
    const domain = draftIgnoredDomains[i];
    const li = document.createElement('li');
    li.className = 'ignored-chip';
    const text = document.createElement('span');
    text.textContent = domain;
    li.appendChild(text);

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.textContent = '×';
    rm.title = `移除 ${domain}`;
    rm.addEventListener('click', () => {
      li.classList.add('is-removing');
      setTimeout(() => {
        const idx = draftIgnoredDomains.indexOf(domain);
        if (idx >= 0) draftIgnoredDomains.splice(idx, 1);
        renderIgnoredDomains();
      }, 150);
    });
    li.appendChild(rm);
    ignoredDomainList.appendChild(li);
  }
}

function addIgnoredDomainFromInput() {
  const raw = ignoredDomainInput.value.trim().toLowerCase();
  if (!raw) return;
  const cleaned = raw.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').trim();
  if (!cleaned) return;
  if (!draftIgnoredDomains.includes(cleaned)) {
    draftIgnoredDomains.push(cleaned);
    renderIgnoredDomains();
  }
  ignoredDomainInput.value = '';
}

// Sticky header scroll elevation
window.addEventListener(
  'scroll',
  () => {
    topbar.classList.toggle('is-scrolled', window.scrollY > 10);
  },
  { passive: true }
);

// Event bindings
recordToggle.addEventListener('change', async () => {
  await saveSettings({ enabled: recordToggle.checked });
  showToast(recordToggle.checked ? '已开启自动记录' : '已暂停记录');
});

searchInput.addEventListener('input', () => {
  const val = searchInput.value;
  searchField.classList.toggle('has-value', val.length > 0);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadVideos(true), 180);
});

clearSearchBtn.addEventListener('click', () => {
  searchInput.value = '';
  searchField.classList.remove('has-value');
  searchInput.focus();
  loadVideos(true);
});

domainSelect.addEventListener('change', () => loadVideos(true));
dateSelect.addEventListener('change', () => loadVideos(true));
sortSelect.addEventListener('change', () => loadVideos(true));
loadMoreBtn.addEventListener('click', () => loadVideos(false));

// Auto-load on scroll near bottom
if (typeof IntersectionObserver !== 'undefined') {
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && hasMore && !loading) {
        loadVideos(false);
      }
    },
    { rootMargin: '200px' }
  );
  observer.observe(sentinel);
}

// Export JSON
exportJsonBtn.addEventListener('click', async () => {
  try {
    const data = await exportAllVideos();
    const dateStr = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, `vellum-history-${dateStr}.json`);
    showToast(`已导出 ${data.length} 条记录（JSON）`);
  } catch (err) {
    console.error(err);
    showToast('导出 JSON 失败');
  }
});

// Export CSV
exportCsvBtn.addEventListener('click', async () => {
  try {
    const data = await exportAllVideos();
    const dateStr = new Date().toISOString().slice(0, 10);
    const csv = videosToCsv(data);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    downloadBlob(blob, `vellum-history-${dateStr}.csv`);
    showToast(`已导出 ${data.length} 条记录（CSV）`);
  } catch (err) {
    console.error(err);
    showToast('导出 CSV 失败');
  }
});

// Import JSON
importBtn.addEventListener('click', () => {
  importFileInput.value = '';
  importFileInput.click();
});

importFileInput.addEventListener('change', async () => {
  const file = importFileInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.records) ? parsed.records : null);
    if (!list) {
      showToast('备份文件格式不正确');
      return;
    }
    showToast(`正在导入 ${list.length} 条记录…`, 10000);
    const result = await importVideos(list);
    await refreshStatsAndDomains();
    await loadVideos(true);
    showToast(`导入完成：新增 ${result.imported}，合并 ${result.updated}，跳过 ${result.skipped}`, 3500);
  } catch (err) {
    console.error('[Vellum] Import error:', err);
    showToast('导入失败：JSON 解析错误');
  }
});

// Settings dialog
settingsBtn.addEventListener('click', () => {
  settingsEnabled.checked = settings.enabled !== false;
  settingsMinSeconds.value = String(
    settings.minWatchSeconds !== undefined && settings.minWatchSeconds !== null
      ? settings.minWatchSeconds
      : 1
  );
  syncThemeSegmented(settings.theme);
  draftIgnoredDomains = Array.isArray(settings.ignoredDomains) ? [...settings.ignoredDomains] : [];
  renderIgnoredDomains();
  settingsDialog.showModal();
});

for (const btn of themeButtons) {
  btn.addEventListener('click', () => {
    syncThemeSegmented(btn.dataset.theme);
    applyTheme(draftTheme);
  });
}

closeSettingsBtn.addEventListener('click', () => {
  applyTheme(settings.theme);
  closeDialogSmooth(settingsDialog);
});

settingsDialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  applyTheme(settings.theme);
  closeDialogSmooth(settingsDialog);
});

addIgnoredDomainBtn.addEventListener('click', addIgnoredDomainFromInput);
ignoredDomainInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addIgnoredDomainFromInput();
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const rawMin = Number(settingsMinSeconds.value);
  const minSec = Number.isFinite(rawMin) ? Math.max(0, Math.min(60, Math.round(rawMin))) : 1;
  await saveSettings({
    enabled: settingsEnabled.checked,
    minWatchSeconds: minSec,
    ignoredDomains: draftIgnoredDomains,
    theme: draftTheme,
  });
  closeDialogSmooth(settingsDialog);
  showToast('设置已保存');
});

// Clear all dialog
clearAllBtn.addEventListener('click', () => clearDialog.showModal());
closeClearBtn.addEventListener('click', () => closeDialogSmooth(clearDialog));
cancelClearBtn.addEventListener('click', () => closeDialogSmooth(clearDialog));
clearDialog.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeDialogSmooth(clearDialog);
});

confirmClearBtn.addEventListener('click', async () => {
  await clearAllVideos();
  closeDialogSmooth(clearDialog);
  await refreshStatsAndDomains();
  await loadVideos(true);
  showToast('已清空所有记录');
});

// Live sync when new videos are recorded or settings change
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.type !== 'VIDEO_SAVED') return;
  clearTimeout(liveRefreshTimer);
  liveRefreshTimer = setTimeout(() => {
    refreshStatsAndDomains();
    loadVideos(true);
  }, 400);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
  updateToggleUI(settings.enabled !== false);
  applyTheme(settings.theme);
});

// Initialize
loadSettings();
refreshStatsAndDomains();
loadVideos(true);
