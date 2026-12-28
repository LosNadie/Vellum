(() => {
  if (window.__videoLogInitialized) return;
  window.__videoLogInitialized = true;

  const DEFAULT_SETTINGS = {
    enabled: true,
    minWatchSeconds: 1,
    ignoredDomains: [],
    theme: 'auto',
  };

  const HEARTBEAT_MS = 30000;
  const MAX_DELTA_SECONDS = 65;
  const SCAN_THROTTLE_MS = 1500;

  let settings = { ...DEFAULT_SETTINGS };
  let contextValid = true;
  let lastScanAt = 0;

  const videoStates = new WeakMap();
  const activeVideos = new Set();
  const boundRoots = new WeakSet();

  function stripWww(host) {
    return (host || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  }

  function isHostInList(hostname, list) {
    const target = stripWww(hostname);
    if (!target || !Array.isArray(list)) return false;
    for (let i = 0; i < list.length; i++) {
      const entry = stripWww(list[i]);
      if (!entry) continue;
      if (target === entry || target.endsWith('.' + entry)) return true;
    }
    return false;
  }

  function getMinWatchMs() {
    const raw = settings.minWatchSeconds;
    const sec = raw === undefined || raw === null || raw === '' ? 1 : Number(raw);
    const clamped = Number.isFinite(sec) ? Math.max(0, Math.min(60, sec)) : 1;
    return clamped * 1000;
  }

  function loadSettings() {
    try {
      if (!chrome?.storage?.local) return;
      chrome.storage.local.get('settings', (res) => {
        if (chrome.runtime.lastError) return;
        if (res && res.settings) {
          settings = { ...DEFAULT_SETTINGS, ...res.settings };
          if (!settings.enabled || isHostInList(location.hostname, settings.ignoredDomains)) {
            stopAllTracking();
          } else {
            scanPlayingVideos(true);
          }
        }
      });
    } catch {
      contextValid = false;
    }
  }

  function stopAllTracking() {
    for (const video of Array.from(activeVideos)) {
      const state = videoStates.get(video);
      if (state) clearTimers(state);
      activeVideos.delete(video);
    }
  }

  function makeSessionId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function clearTimers(state) {
    if (state.thresholdTimer !== null) {
      clearTimeout(state.thresholdTimer);
      state.thresholdTimer = null;
    }
    if (state.heartbeatTimer !== null) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
  }

  function shouldIgnoreVideo(video) {
    if (!contextValid) return true;
    if (!settings.enabled) return true;
    if (isHostInList(location.hostname, settings.ignoredDomains)) return true;
    if (!(video instanceof HTMLVideoElement)) return true;

    const host = stripWww(location.hostname);

    // Only skip YouTube ad playback so pre-roll ads don't overwrite the real video
    if (host.endsWith('youtube.com')) {
      if (
        video.closest('.ad-showing, .ad-interrupting') ||
        document.querySelector('.html5-video-player.ad-showing')
      ) {
        return true;
      }
    }

    return false;
  }

  const X_GENERIC_TITLES = new Set([
    'x',
    'twitter',
    'home',
    '主页',
    'explore',
    '探索',
    'bookmarks',
    '书签',
    'notifications',
    '通知',
    'messages',
    '私信',
    'following',
    '正在关注',
    'for you',
    '为你推荐',
    'post',
    '帖子',
    'conversation',
    '会话',
    'embedded video',
    '嵌入的视频',
    'video',
    '视频',
  ]);

  const X_EN_TITLE_RE = /^.+?\s+on\s+(?:X|Twitter):\s*[“"](.+?)[”"]\s*(?:\/\s*(?:X|Twitter))?$/i;
  const X_ZH_TITLE_RE = /^(?:X|Twitter)\s*上的\s*.+?[：:]\s*[“"](.+?)[”"]\s*(?:\/\s*(?:X|Twitter))?$/i;

  function cleanInlineText(raw) {
    return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  }

  function isGenericXTitle(raw) {
    const t = cleanInlineText(raw).replace(/^\(\d+\+?\)\s+/, '');
    if (!t) return true;
    return X_GENERIC_TITLES.has(t.toLowerCase());
  }

  function extractXQuotedDocTitle() {
    const raw = cleanInlineText(document.title).replace(/^\(\d+\+?\)\s+/, '');
    if (!raw) return '';
    const en = raw.match(X_EN_TITLE_RE);
    if (en && en[1]) return cleanInlineText(en[1]).slice(0, 140);
    const zh = raw.match(X_ZH_TITLE_RE);
    if (zh && zh[1]) return cleanInlineText(zh[1]).slice(0, 140);
    return '';
  }

  function extractXContext(video) {
    let url = location.href;
    let title = '';

    const article = video.closest('article');
    const dialog = !article
      ? video.closest('[role="dialog"], [aria-modal="true"], [data-testid="swipe-to-dismiss"]')
      : null;
    const scope =
      article ||
      dialog ||
      (/\/status\/\d+/.test(location.pathname) ? document.querySelector('main') || document : null);

    // Check if video sits inside a quoted-tweet card inside an article
    const quotedCard = article ? video.closest('div[role="link"]') : null;
    const validQuotedCard = quotedCard && article.contains(quotedCard) ? quotedCard : null;

    // Permalink extraction
    if (validQuotedCard) {
      const qLink = validQuotedCard.querySelector('a[href*="/status/"]');
      if (qLink && qLink.href) {
        url = qLink.href;
      }
    }
    if (url === location.href && scope) {
      const timeEl = scope.querySelector('a[href*="/status/"] time');
      const tsLink = timeEl ? timeEl.closest('a') : null;
      const statusLink = tsLink || scope.querySelector('a[href*="/status/"]');
      if (statusLink && statusLink.href) {
        if (!dialog || !/\/status\/\d+/.test(location.pathname)) {
          url = statusLink.href;
        }
      }
    }

    // Tier 1: Quoted tweet text
    if (validQuotedCard) {
      const qText = validQuotedCard.querySelector('[data-testid="tweetText"]');
      if (qText && qText.textContent) {
        const cleaned = cleanInlineText(qText.textContent);
        if (!isGenericXTitle(cleaned)) title = cleaned.slice(0, 140);
      }
    }

    // Tier 2: Main tweet text in scope
    if (!title && scope) {
      const tweetText = scope.querySelector('[data-testid="tweetText"]');
      if (tweetText && tweetText.textContent) {
        const cleaned = cleanInlineText(tweetText.textContent);
        if (!isGenericXTitle(cleaned)) title = cleaned.slice(0, 140);
      }
    }

    // Tier 3: X media / card / broadcast title
    if (!title && scope) {
      const cardTitle = scope.querySelector(
        '[data-testid="card.layoutLarge.detail"], [data-testid="card.layoutSmall.detail"], [data-testid="videoTitle"], [data-testid="broadcastTitle"]'
      );
      if (cardTitle && cardTitle.textContent) {
        const cleaned = cleanInlineText(cardTitle.textContent);
        if (!isGenericXTitle(cleaned)) title = cleaned.slice(0, 140);
      }
    }

    // Tier 4: Video aria-label / title attribute
    if (!title) {
      const attrLabel = cleanInlineText(video.getAttribute('aria-label') || video.getAttribute('title') || '');
      if (attrLabel.length >= 3 && !isGenericXTitle(attrLabel)) {
        title = attrLabel.slice(0, 140);
      }
    }

    // Tier 5: X status document.title quote extraction
    if (!title) {
      const quoted = extractXQuotedDocTitle();
      if (quoted && !isGenericXTitle(quoted)) {
        title = quoted;
      }
    }

    // Tier 6: Author display name / @handle fallback for captionless videos
    if (!title && scope) {
      const userNameEl = scope.querySelector('[data-testid="User-Name"]');
      if (userNameEl && userNameEl.textContent) {
        const authorRaw = cleanInlineText(userNameEl.textContent.split('\n')[0]);
        const handleMatch = authorRaw.match(/@[A-Za-z0-9_]+/);
        const author = handleMatch ? handleMatch[0] : authorRaw.split('·')[0].trim().slice(0, 48);
        if (author) {
          title = `${author} 的视频`;
        }
      }
    }

    // Tier 7: Status URL fallback (never fall back to Home / 主页 / X)
    if (!title) {
      try {
        const parsed = new URL(url);
        const m = parsed.pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
        if (m) {
          title = `@${m[1]} 的视频 (#${m[2].slice(-4)})`;
        }
      } catch {
        // ignore invalid URL
      }
    }

    return { url, title, isX: true };
  }

  function extractContext(video) {
    const host = stripWww(location.hostname);
    if (host === 'x.com' || host === 'mobile.x.com' || host === 'twitter.com' || host === 'mobile.twitter.com') {
      return extractXContext(video);
    }

    let url = location.href;
    let title = '';

    // Reddit permalink & title extraction
    if (!title && (host === 'reddit.com' || host.endsWith('.reddit.com'))) {
      const post = video.closest('shreddit-post');
      if (post) {
        const permalink = post.getAttribute('permalink');
        if (permalink) {
          try {
            url = new URL(permalink, location.origin).href;
          } catch {
            // keep location.href
          }
        }
        const postTitle = post.getAttribute('post-title');
        if (postTitle) {
          title = postTitle.replace(/\s+/g, ' ').trim();
        }
      }
    }

    // YouTube specific DOM title
    if (!title && host.endsWith('youtube.com')) {
      if (location.pathname.startsWith('/shorts/')) {
        const shortsTitle = document.querySelector(
          'ytd-reel-video-renderer[is-active] h2.title, ytd-reel-video-renderer[is-active] [class*="ShortsVideoTitle"]'
        );
        if (shortsTitle && shortsTitle.textContent) {
          title = shortsTitle.textContent.replace(/\s+/g, ' ').trim();
        }
      } else {
        const ytTitle = document.querySelector(
          'h1.ytd-watch-metadata yt-formatted-string, #title h1 yt-formatted-string'
        );
        if (ytTitle && ytTitle.textContent) {
          title = ytTitle.textContent.replace(/\s+/g, ' ').trim();
        }
      }
    }

    // Bilibili specific DOM title
    if (!title && host.endsWith('bilibili.com')) {
      const biliTitle = document.querySelector(
        'h1.video-title, .video-info-title-inner, .mediainfo_mediaTitle__Zyiqh'
      );
      if (biliTitle && biliTitle.textContent) {
        title = biliTitle.textContent.replace(/\s+/g, ' ').trim();
      }
    }

    // General fallback: prefer document.title (avoid stale og:title on SPAs)
    if (!title && document.title) {
      title = document.title.replace(/\s+/g, ' ').trim();
    }
    if (!title) {
      const og = document.querySelector('meta[property="og:title"]');
      if (og && og.content) {
        title = og.content.replace(/\s+/g, ' ').trim();
      }
    }

    return { url, title };
  }

  function sendRecord(payload) {
    if (!contextValid) return;
    try {
      chrome.runtime.sendMessage({ type: 'VIDEO_RECORD', payload }, () => {
        if (chrome.runtime.lastError) {
          const msg = chrome.runtime.lastError.message || '';
          if (msg.includes('Extension context invalidated')) {
            contextValid = false;
            stopAllTracking();
          }
        }
      });
    } catch {
      contextValid = false;
      stopAllTracking();
    }
  }

  function foldElapsed(state) {
    const now = Date.now();
    if (state.lastTickAt !== null) {
      state.accumulatedMs = (state.accumulatedMs || 0) + Math.max(0, now - state.lastTickAt);
      state.lastTickAt = now;
    }
  }

  function consumeElapsedSeconds(state) {
    foldElapsed(state);
    const ms = state.accumulatedMs || 0;
    state.accumulatedMs = 0;
    const sec = Math.round(ms / 1000);
    return Math.min(Math.max(0, sec), MAX_DELTA_SECONDS);
  }

  function flushVideo(video, state, isNewSession) {
    if (!state || !state.committed) return;
    const deltaSeconds = consumeElapsedSeconds(state);
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : 0;
    const pos = Number.isFinite(video.currentTime) && video.currentTime >= 0 ? Math.round(video.currentTime) : 0;

    // Refresh title in case SPA finished updating it right after navigation
    const latestCtx = extractContext(video);
    if (latestCtx.url === state.url && latestCtx.title && (!latestCtx.isX || !isGenericXTitle(latestCtx.title))) {
      state.title = latestCtx.title;
    }

    if (!isNewSession && deltaSeconds <= 0 && pos === 0) return;

    sendRecord({
      url: state.url,
      title: state.title,
      duration: dur,
      lastPosition: pos,
      deltaSeconds,
      watchedAt: Date.now(),
      isNewSession: Boolean(isNewSession),
      sessionId: state.sessionId,
      isTopFrame: window === window.top,
    });
  }

  function commitNow(video, state) {
    if (state.committed) return;
    if (state.thresholdTimer !== null) {
      clearTimeout(state.thresholdTimer);
      state.thresholdTimer = null;
    }
    const ctx = extractContext(video);
    if (ctx.url === state.url && ctx.title && (!ctx.isX || !isGenericXTitle(ctx.title))) {
      state.title = ctx.title;
    }
    state.committed = true;
    flushVideo(video, state, true);
    if (!video.paused && !video.ended) {
      startHeartbeat(video, state);
    }
  }

  function resetState(video, ctx) {
    const prev = videoStates.get(video);
    if (prev) {
      clearTimers(prev);
      if (prev.committed) {
        flushVideo(video, prev, false);
      }
    }
    const next = {
      sessionId: makeSessionId(),
      url: ctx.url,
      title: ctx.title,
      committed: false,
      accumulatedMs: 0,
      lastTickAt: Date.now(),
      thresholdTimer: null,
      heartbeatTimer: null,
    };
    videoStates.set(video, next);
    return next;
  }

  function startHeartbeat(video, state) {
    if (state.heartbeatTimer !== null) return;
    state.heartbeatTimer = setInterval(() => {
      if (!contextValid || video.paused || video.ended || shouldIgnoreVideo(video)) {
        clearTimers(state);
        activeVideos.delete(video);
        return;
      }
      const ctx = extractContext(video);
      if (ctx.url !== state.url) {
        handlePlaying(video);
        return;
      }
      flushVideo(video, state, false);
    }, HEARTBEAT_MS);
  }

  function scheduleTimers(video, state) {
    const minMs = getMinWatchMs();

    if (!state.committed) {
      if (state.accumulatedMs >= minMs) {
        commitNow(video, state);
        return;
      }
      // Do NOT cancel and restart an already-pending thresholdTimer on repeated `playing` events
      if (state.thresholdTimer !== null) return;

      const remainingMs = Math.max(100, minMs - (state.accumulatedMs || 0));
      state.thresholdTimer = setTimeout(() => {
        state.thresholdTimer = null;
        if (video.paused || video.ended || shouldIgnoreVideo(video)) {
          activeVideos.delete(video);
          return;
        }
        // Re-check URL for SPA switch
        const ctx = extractContext(video);
        if (ctx.url !== state.url) {
          handlePlaying(video);
          return;
        }
        if (ctx.title) state.title = ctx.title;
        commitNow(video, state);
      }, remainingMs);
    } else {
      startHeartbeat(video, state);
    }
  }

  function handlePlaying(video) {
    if (shouldIgnoreVideo(video)) return;

    const ctx = extractContext(video);
    let state = videoStates.get(video);

    if (!state || state.url !== ctx.url) {
      state = resetState(video, ctx);
    } else {
      // Fold elapsed time first so repeated `play`/`playing` events never lose progress
      if (state.lastTickAt !== null) {
        foldElapsed(state);
      } else {
        state.lastTickAt = Date.now();
      }
      if (ctx.title && (!state.title || ctx.title !== state.title)) {
        state.title = ctx.title;
      }
    }

    activeVideos.add(video);
    scheduleTimers(video, state);
  }

  function handlePauseOrEnd(video, isEnded) {
    if (!(video instanceof HTMLVideoElement)) return;
    const state = videoStates.get(video);
    if (!state) return;

    foldElapsed(state);
    state.lastTickAt = null;
    clearTimers(state);

    const minMs = getMinWatchMs();
    const actuallyPlayed = (state.accumulatedMs || 0) >= 250 || (Number.isFinite(video.currentTime) && video.currentTime > 0);

    if (!state.committed) {
      if (actuallyPlayed && (isEnded || (state.accumulatedMs || 0) >= minMs) && !shouldIgnoreVideo(video)) {
        commitNow(video, state);
      }
    } else {
      flushVideo(video, state, false);
    }

    activeVideos.delete(video);
  }

  function handleEmptied(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    const state = videoStates.get(video);
    if (!state) return;
    foldElapsed(state);
    state.lastTickAt = null;
    clearTimers(state);
    if (state.committed) {
      flushVideo(video, state, false);
    }
    activeVideos.delete(video);
    videoStates.delete(video);
  }

  function bindRoot(root) {
    if (!root || boundRoots.has(root)) return;
    boundRoots.add(root);

    root.addEventListener('play', (e) => handlePlaying(e.target), true);
    root.addEventListener('playing', (e) => handlePlaying(e.target), true);
    root.addEventListener('pause', (e) => handlePauseOrEnd(e.target, false), true);
    root.addEventListener('ended', (e) => handlePauseOrEnd(e.target, true), true);
    root.addEventListener('emptied', (e) => handleEmptied(e.target), true);
  }

  function discoverShadowRoots(event) {
    const path = event.composedPath?.();
    if (!path) return;
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot && !boundRoots.has(node)) {
        bindRoot(node);
      }
    }
  }

  function scanPlayingVideos(force = false) {
    if (!contextValid || !settings.enabled) return;
    if (isHostInList(location.hostname, settings.ignoredDomains)) return;

    const now = Date.now();
    if (!force && now - lastScanAt < SCAN_THROTTLE_MS) return;
    lastScanAt = now;

    const videos = document.querySelectorAll('video');
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      if (!v.paused && !v.ended && v.readyState >= 2 && !activeVideos.has(v)) {
        handlePlaying(v);
      }
    }
  }

  function flushAllActive() {
    for (const video of Array.from(activeVideos)) {
      const state = videoStates.get(video);
      if (!state) continue;
      if (state.committed) {
        flushVideo(video, state, false);
      }
      if (video.paused || video.ended) {
        clearTimers(state);
        activeVideos.delete(video);
      }
    }
  }

  // Initialize settings & live updates
  loadSettings();
  try {
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      settings = { ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) };
      if (!settings.enabled || isHostInList(location.hostname, settings.ignoredDomains)) {
        stopAllTracking();
      } else {
        scanPlayingVideos(true);
      }
    });
  } catch {
    contextValid = false;
  }

  // Bind document capture listeners (zero MutationObserver, zero timeupdate)
  bindRoot(document);

  // Lazy Shadow DOM listener binding on pointer/wheel interaction
  document.addEventListener('pointerdown', discoverShadowRoots, { capture: true, passive: true });
  let lastWheelScanAt = 0;
  document.addEventListener(
    'wheel',
    (e) => {
      const now = Date.now();
      if (now - lastWheelScanAt < SCAN_THROTTLE_MS) return;
      lastWheelScanAt = now;
      discoverShadowRoots(e);
    },
    { capture: true, passive: true }
  );

  // Lightweight throttled scroll scan catches auto-playing feed videos missed on bind
  window.addEventListener('scroll', () => scanPlayingVideos(false), { capture: true, passive: true });

  // Flush on tab hide / unload; rescan when returning to tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushAllActive();
    } else {
      scanPlayingVideos(true);
    }
  });
  window.addEventListener('pagehide', flushAllActive);

  // Initial scan for videos already playing when content script loads
  scanPlayingVideos(true);
})();
