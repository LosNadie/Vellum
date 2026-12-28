const DB_NAME = 'video_recorder_db';
const DB_VERSION = 1;
const STORE_VIDEOS = 'videos';
const STORE_META = 'meta';
const STATS_KEY = 'stats';

const SORT_INDEX_MAP = {
  lastWatchedAt: 'by_lastWatchedAt',
  firstWatchedAt: 'by_firstWatchedAt',
  watchedSeconds: 'by_watchedSeconds',
  watchCount: 'by_watchCount',
};

let dbPromise = null;

const GENERIC_TITLES = new Set([
  'x',
  'twitter',
  'home',
  '主页',
  'explore',
  '探索',
  'notifications',
  '通知',
  'bookmarks',
  '书签',
  'messages',
  '私信',
  'following',
  '正在关注',
  'for you',
  '为你推荐',
  'youtube',
  'bilibili',
  '哔哩哔哩',
  'tiktok',
  '抖音',
  '未命名视频',
]);

function isGenericTitle(title, domain, url) {
  const t = (title || '').trim();
  if (!t) return true;
  const lower = t.toLowerCase();
  if (GENERIC_TITLES.has(lower)) return true;
  if (domain && lower === domain.toLowerCase()) return true;
  if (url && t === url) return true;
  return false;
}

/**
 * Pure merge helper used for both live upserts and unit tests.
 */
export function mergeVideoRecord(existing, incoming) {
  const now = Number(incoming.watchedAt) || Date.now();
  const deltaSeconds = Math.max(0, Number(incoming.deltaSeconds) || 0);
  const incomingDuration = Number(incoming.duration) || 0;
  const incomingPos = Number(incoming.lastPosition);
  const validPos = Number.isFinite(incomingPos) && incomingPos >= 0 ? incomingPos : -1;
  const incomingFavIcon = typeof incoming.favIconUrl === 'string' ? incoming.favIconUrl.trim() : '';

  if (!existing) {
    return {
      canonicalUrl: incoming.canonicalUrl,
      url: incoming.url || incoming.canonicalUrl,
      title: (incoming.title || '').trim() || incoming.domain || '未命名视频',
      domain: incoming.domain || '',
      favIconUrl: incomingFavIcon,
      duration: incomingDuration > 0 ? incomingDuration : 0,
      lastPosition: validPos >= 0 ? validPos : 0,
      watchedSeconds: deltaSeconds,
      watchCount: 1,
      firstWatchedAt: Number(incoming.firstWatchedAt) || now,
      lastWatchedAt: now,
    };
  }

  const incomingHasGoodTitle = !isGenericTitle(incoming.title, incoming.domain || existing.domain, incoming.url || existing.url);
  const existingIsGeneric = isGenericTitle(existing.title, existing.domain, existing.url);

  let nextTitle = existing.title;
  if (incomingHasGoodTitle || (existingIsGeneric && (incoming.title || '').trim())) {
    nextTitle = incoming.title.trim();
  }

  return {
    ...existing,
    url: incoming.url || existing.url,
    title: nextTitle,
    domain: existing.domain || incoming.domain || '',
    favIconUrl: incomingFavIcon || existing.favIconUrl || '',
    duration: incomingDuration > 0 ? incomingDuration : (existing.duration || 0),
    lastPosition: validPos >= 0 ? validPos : (existing.lastPosition || 0),
    watchedSeconds: (Number(existing.watchedSeconds) || 0) + deltaSeconds,
    watchCount: (Number(existing.watchCount) || 1) + (incoming.isNewSession ? 1 : 0),
    firstWatchedAt: Math.min(Number(existing.firstWatchedAt) || now, Number(incoming.firstWatchedAt) || now),
    lastWatchedAt: Math.max(Number(existing.lastWatchedAt) || 0, now),
  };
}

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_VIDEOS)) {
        const store = db.createObjectStore(STORE_VIDEOS, { keyPath: 'id', autoIncrement: true });
        store.createIndex('by_canonicalUrl', 'canonicalUrl', { unique: true });
        store.createIndex('by_lastWatchedAt', 'lastWatchedAt');
        store.createIndex('by_firstWatchedAt', 'firstWatchedAt');
        store.createIndex('by_watchedSeconds', 'watchedSeconds');
        store.createIndex('by_watchCount', 'watchCount');
        store.createIndex('by_domain', 'domain');
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };

    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open blocked'));
    };
  });

  return dbPromise;
}

function waitTx(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function startOfTodayMs() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function recomputeStatsInTx(videosStore, metaStore) {
  return new Promise((resolve, reject) => {
    let totalVideos = 0;
    let totalWatchedSeconds = 0;
    const req = videosStore.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        totalVideos += 1;
        totalWatchedSeconds += Math.max(0, Number(cursor.value.watchedSeconds) || 0);
        cursor.continue();
      } else {
        const stats = { key: STATS_KEY, totalVideos, totalWatchedSeconds };
        metaStore.put(stats);
        resolve(stats);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function upsertVideo(incoming) {
  const db = await openDB();
  const tx = db.transaction([STORE_VIDEOS, STORE_META], 'readwrite');
  const videosStore = tx.objectStore(STORE_VIDEOS);
  const metaStore = tx.objectStore(STORE_META);
  const urlIndex = videosStore.index('by_canonicalUrl');

  let savedRecord = null;
  const done = waitTx(tx);

  const getReq = urlIndex.get(incoming.canonicalUrl);
  getReq.onsuccess = () => {
    const existing = getReq.result || null;
    const merged = mergeVideoRecord(existing, incoming);
    const addedSeconds = Math.max(0, Number(incoming.deltaSeconds) || 0);

    const putReq = videosStore.put(merged);
    putReq.onsuccess = () => {
      savedRecord = { ...merged, id: putReq.result };
    };

    const statsReq = metaStore.get(STATS_KEY);
    statsReq.onsuccess = () => {
      const currentStats = statsReq.result;
      if (!currentStats) {
        recomputeStatsInTx(videosStore, metaStore);
      } else {
        metaStore.put({
          key: STATS_KEY,
          totalVideos: currentStats.totalVideos + (existing ? 0 : 1),
          totalWatchedSeconds: Math.max(0, (currentStats.totalWatchedSeconds || 0) + addedSeconds),
        });
      }
    };
  };

  await done;
  return savedRecord;
}

export async function queryVideos({
  query = '',
  domain = '',
  dateFrom = 0,
  dateTo = 0,
  sortBy = 'lastWatchedAt',
  offset = 0,
  limit = 50,
} = {}) {
  const db = await openDB();
  const tx = db.transaction(STORE_VIDEOS, 'readonly');
  const store = tx.objectStore(STORE_VIDEOS);
  const indexName = SORT_INDEX_MAP[sortBy] || 'by_lastWatchedAt';
  const index = store.index(indexName);

  const q = query.trim().toLowerCase();
  const targetDomain = domain.trim().toLowerCase();
  const from = Number(dateFrom) || 0;
  const to = Number(dateTo) || 0;
  const safeOffset = Math.max(0, Number(offset) || 0);
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  const items = [];
  let matched = 0;
  let hasMore = false;

  await new Promise((resolve, reject) => {
    const req = index.openCursor(null, 'prev');
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }

      const v = cursor.value;
      let ok = true;

      if (targetDomain && (v.domain || '').toLowerCase() !== targetDomain) {
        ok = false;
      }
      if (ok && from > 0 && (v.lastWatchedAt || 0) < from) {
        ok = false;
      }
      if (ok && to > 0 && (v.lastWatchedAt || 0) > to) {
        ok = false;
      }
      if (ok && q) {
        const hayTitle = (v.title || '').toLowerCase();
        const hayDomain = (v.domain || '').toLowerCase();
        const hayUrl = (v.url || '').toLowerCase();
        if (!hayTitle.includes(q) && !hayDomain.includes(q) && !hayUrl.includes(q)) {
          ok = false;
        }
      }

      if (ok) {
        if (matched >= safeOffset) {
          if (items.length < safeLimit) {
            items.push(v);
          } else {
            hasMore = true;
            resolve();
            return;
          }
        }
        matched += 1;
      }

      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  return { items, hasMore };
}

export async function getStats() {
  const db = await openDB();
  const tx = db.transaction([STORE_VIDEOS, STORE_META], 'readwrite');
  const videosStore = tx.objectStore(STORE_VIDEOS);
  const metaStore = tx.objectStore(STORE_META);
  const done = waitTx(tx);

  let stats = await reqPromise(metaStore.get(STATS_KEY));
  if (!stats) {
    stats = await recomputeStatsInTx(videosStore, metaStore);
  }

  const todayStart = startOfTodayMs();
  const lastIndex = videosStore.index('by_lastWatchedAt');
  const todayCount = await reqPromise(lastIndex.count(IDBKeyRange.lowerBound(todayStart)));

  await done;
  return {
    totalVideos: stats.totalVideos || 0,
    totalWatchedSeconds: stats.totalWatchedSeconds || 0,
    todayCount: todayCount || 0,
  };
}

export async function getDomains() {
  const db = await openDB();
  const tx = db.transaction(STORE_VIDEOS, 'readonly');
  const index = tx.objectStore(STORE_VIDEOS).index('by_domain');
  const counts = new Map();

  await new Promise((resolve, reject) => {
    const req = index.openKeyCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const d = cursor.key || '';
      if (d) {
        counts.set(d, (counts.get(d) || 0) + 1);
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  return Array.from(counts.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain));
}

export async function deleteVideo(id) {
  const db = await openDB();
  const tx = db.transaction([STORE_VIDEOS, STORE_META], 'readwrite');
  const videosStore = tx.objectStore(STORE_VIDEOS);
  const metaStore = tx.objectStore(STORE_META);
  const done = waitTx(tx);

  const getReq = videosStore.get(id);
  getReq.onsuccess = () => {
    const record = getReq.result;
    if (!record) return;
    videosStore.delete(id);

    const statsReq = metaStore.get(STATS_KEY);
    statsReq.onsuccess = () => {
      const current = statsReq.result;
      if (!current) {
        recomputeStatsInTx(videosStore, metaStore);
      } else {
        metaStore.put({
          key: STATS_KEY,
          totalVideos: Math.max(0, (current.totalVideos || 0) - 1),
          totalWatchedSeconds: Math.max(
            0,
            (current.totalWatchedSeconds || 0) - Math.max(0, Number(record.watchedSeconds) || 0)
          ),
        });
      }
    };
  };

  await done;
}

export async function clearAllVideos() {
  const db = await openDB();
  const tx = db.transaction([STORE_VIDEOS, STORE_META], 'readwrite');
  const done = waitTx(tx);
  tx.objectStore(STORE_VIDEOS).clear();
  tx.objectStore(STORE_META).put({ key: STATS_KEY, totalVideos: 0, totalWatchedSeconds: 0 });
  await done;
}

export async function exportAllVideos() {
  const db = await openDB();
  const tx = db.transaction(STORE_VIDEOS, 'readonly');
  const index = tx.objectStore(STORE_VIDEOS).index('by_lastWatchedAt');
  const results = [];

  await new Promise((resolve, reject) => {
    const req = index.openCursor(null, 'prev');
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      const { id, ...clean } = cursor.value;
      results.push(clean);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  return results;
}

/**
 * Import records in batches of 300 per transaction, deduplicating by canonicalUrl.
 */
export async function importVideos(records, onProgress) {
  if (!Array.isArray(records) || records.length === 0) {
    return { imported: 0, updated: 0, skipped: 0 };
  }

  const db = await openDB();
  const BATCH_SIZE = 300;
  let imported = 0;
  let updated = 0;
  let skipped = 0;

  for (let start = 0; start < records.length; start += BATCH_SIZE) {
    const batch = records.slice(start, start + BATCH_SIZE);
    const tx = db.transaction(STORE_VIDEOS, 'readwrite');
    const store = tx.objectStore(STORE_VIDEOS);
    const urlIndex = store.index('by_canonicalUrl');
    const done = waitTx(tx);

    for (const raw of batch) {
      if (!raw || typeof raw !== 'object' || typeof raw.canonicalUrl !== 'string' || !raw.canonicalUrl.trim()) {
        skipped += 1;
        continue;
      }
      const canonicalUrl = raw.canonicalUrl.trim();
      const getReq = urlIndex.get(canonicalUrl);
      getReq.onsuccess = () => {
        const existing = getReq.result || null;
        const firstAt = Number(raw.firstWatchedAt) || Number(raw.lastWatchedAt) || Date.now();
        const lastAt = Number(raw.lastWatchedAt) || firstAt;
        const watchedSeconds = Math.max(0, Number(raw.watchedSeconds) || 0);
        const duration = Math.max(0, Number(raw.duration) || 0);
        const lastPosition = Math.max(0, Number(raw.lastPosition) || 0);
        const watchCount = Math.max(1, Math.floor(Number(raw.watchCount) || 1));

        const incomingFavIcon = typeof raw.favIconUrl === 'string' ? raw.favIconUrl.trim() : '';

        if (!existing) {
          store.put({
            canonicalUrl,
            url: typeof raw.url === 'string' && raw.url ? raw.url : canonicalUrl,
            title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : (raw.domain || '未命名视频'),
            domain: typeof raw.domain === 'string' ? raw.domain : '',
            favIconUrl: incomingFavIcon,
            duration,
            lastPosition,
            watchedSeconds,
            watchCount,
            firstWatchedAt: firstAt,
            lastWatchedAt: lastAt,
          });
          imported += 1;
        } else {
          const existingIsGeneric = isGenericTitle(existing.title, existing.domain, existing.url);
          const incomingGood = !isGenericTitle(raw.title, raw.domain || existing.domain, raw.url || existing.url);
          store.put({
            ...existing,
            url: existing.url || raw.url || canonicalUrl,
            title: existingIsGeneric && incomingGood ? raw.title.trim() : existing.title,
            domain: existing.domain || raw.domain || '',
            favIconUrl: existing.favIconUrl || incomingFavIcon || '',
            duration: Math.max(existing.duration || 0, duration),
            lastPosition: lastAt >= (existing.lastWatchedAt || 0) ? lastPosition : (existing.lastPosition || 0),
            watchedSeconds: Math.max(existing.watchedSeconds || 0, watchedSeconds),
            watchCount: Math.max(existing.watchCount || 1, watchCount),
            firstWatchedAt: Math.min(existing.firstWatchedAt || firstAt, firstAt),
            lastWatchedAt: Math.max(existing.lastWatchedAt || 0, lastAt),
          });
          updated += 1;
        }
      };
    }

    await done;
    if (typeof onProgress === 'function') {
      onProgress(Math.min(start + BATCH_SIZE, records.length), records.length);
    }
  }

  // Recompute meta.stats accurately once after import
  const statsTx = db.transaction([STORE_VIDEOS, STORE_META], 'readwrite');
  const statsDone = waitTx(statsTx);
  await recomputeStatsInTx(statsTx.objectStore(STORE_VIDEOS), statsTx.objectStore(STORE_META));
  await statsDone;

  return { imported, updated, skipped };
}
