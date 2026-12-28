export const DEFAULT_SETTINGS = {
  enabled: true,
  minWatchSeconds: 1,
  ignoredDomains: [],
  theme: 'auto', // 'auto' | 'light' | 'dark'
};

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'spm_id_from',
  'vd_source',
  'buvid',
  'from_spmid',
  'share_source',
  'share_medium',
  'share_plat',
  'share_session_id',
  'share_tag',
  'share_from',
  'unique_k',
  'timestamp',
  'is_story_h5',
  'plat_id',
  't',
  'time_continue',
  'feature',
  'pp',
  'si',
  'ref',
  'ref_src',
  'ref_url',
]);

const SITE_SUFFIX_PATTERNS = [
  /\s+-\s+YouTube(?:\s+Music)?$/i,
  /[_-]哔哩哔哩[_-]bilibili$/i,
  /_(?:番剧|电影|纪录片)_bilibili_哔哩哔哩$/i,
  /\s+-\s+抖音$/,
  /\s+\|\s+TikTok$/i,
  /\s+-\s+Twitch$/i,
  /\s+on\s+Vimeo$/i,
  /\s+\/\s+(?:X|Twitter)$/i,
];

function stripWww(hostname) {
  return (hostname || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
}

function trimTrailingSlash(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.replace(/\/+$/, '') || '/';
}

/**
 * Normalize a page/video URL into a canonical dedup key, clean playable URL, and domain.
 * Returns null for unsupported protocols or invalid URLs.
 */
export function normalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'file:') {
    return null;
  }

  if (parsed.protocol === 'file:') {
    const cleanFileUrl = `file://${parsed.pathname}`;
    return {
      canonicalUrl: cleanFileUrl,
      cleanUrl: cleanFileUrl,
      domain: 'local-file',
    };
  }

  const host = stripWww(parsed.hostname);
  const pathname = trimTrailingSlash(parsed.pathname);

  // YouTube
  if (
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be'
  ) {
    if (host === 'youtu.be') {
      const id = pathname.slice(1).split('/')[0];
      if (id) {
        const canonical = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
        return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'youtube.com' };
      }
    } else if (pathname === '/watch') {
      const v = parsed.searchParams.get('v');
      if (v) {
        const canonical = `https://www.youtube.com/watch?v=${encodeURIComponent(v)}`;
        return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'youtube.com' };
      }
    } else {
      const shortsMatch = pathname.match(/^\/shorts\/([^/]+)/);
      if (shortsMatch) {
        const canonical = `https://www.youtube.com/shorts/${encodeURIComponent(shortsMatch[1])}`;
        return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'youtube.com' };
      }
      const liveMatch = pathname.match(/^\/live\/([^/]+)/);
      if (liveMatch) {
        const canonical = `https://www.youtube.com/live/${encodeURIComponent(liveMatch[1])}`;
        return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'youtube.com' };
      }
      const embedMatch = pathname.match(/^\/embed\/([^/]+)/);
      if (embedMatch) {
        const canonical = `https://www.youtube.com/watch?v=${encodeURIComponent(embedMatch[1])}`;
        return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'youtube.com' };
      }
    }
  }

  // Bilibili
  if (host === 'bilibili.com' || host === 'm.bilibili.com') {
    const videoMatch = pathname.match(/^\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
    if (videoMatch) {
      const rawId = videoMatch[1];
      const id = /^av/i.test(rawId) ? rawId.toLowerCase() : rawId;
      const p = parsed.searchParams.get('p');
      const suffix = p && p !== '1' && /^\d+$/.test(p) ? `?p=${p}` : '';
      const canonical = `https://www.bilibili.com/video/${id}${suffix}`;
      return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'bilibili.com' };
    }
    const bangumiMatch = pathname.match(/^\/bangumi\/play\/((?:ep|ss)\d+)/i);
    if (bangumiMatch) {
      const canonical = `https://www.bilibili.com/bangumi/play/${bangumiMatch[1].toLowerCase()}`;
      return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'bilibili.com' };
    }
  }

  // X / Twitter
  if (
    host === 'x.com' ||
    host === 'mobile.x.com' ||
    host === 'twitter.com' ||
    host === 'mobile.twitter.com'
  ) {
    const statusMatch = pathname.match(/^\/([^/]+)\/status\/(\d+)/i);
    if (statusMatch) {
      const canonical = `https://x.com/${statusMatch[1]}/status/${statusMatch[2]}`;
      return { canonicalUrl: canonical, cleanUrl: canonical, domain: 'x.com' };
    }
    const normalizedDomain = host.endsWith('x.com') ? 'x.com' : 'twitter.com';
    const kept = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      const lower = k.toLowerCase();
      if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) continue;
      kept.push([k, v]);
    }
    kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const search = kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : '';
    const canonical = `https://${normalizedDomain}${pathname}${search}`;
    return {
      canonicalUrl: canonical,
      cleanUrl: parsed.href,
      domain: normalizedDomain,
    };
  }

  // General websites
  const kept = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    const lower = k.toLowerCase();
    if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) continue;
    kept.push([k, v]);
  }
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const search = kept.length > 0 ? `?${new URLSearchParams(kept).toString()}` : '';
  const hash = parsed.hash && parsed.hash.startsWith('#/') ? parsed.hash : '';
  const origin = `${parsed.protocol}//${parsed.host.toLowerCase()}`;
  const canonicalUrl = `${origin}${pathname}${search}${hash}`;

  return {
    canonicalUrl,
    cleanUrl: parsed.href,
    domain: host,
  };
}

const X_EN_TITLE_RE = /^.+?\s+on\s+(?:X|Twitter):\s*[“"](.+?)[”"]\s*(?:\/\s*(?:X|Twitter))?$/i;
const X_ZH_TITLE_RE = /^(?:X|Twitter)\s*上的\s*.+?[：:]\s*[“"](.+?)[”"]\s*(?:\/\s*(?:X|Twitter))?$/i;

/**
 * Clean a raw document/video title by stripping unread counters and site suffixes.
 * Also extracts the quoted post text from X / Twitter document titles.
 */
export function cleanTitle(rawTitle, domain = '', fallbackUrl = '') {
  let title = typeof rawTitle === 'string' ? rawTitle.replace(/\s+/g, ' ').trim() : '';

  // Remove leading notification counts like "(3) " or "(12) "
  title = title.replace(/^\(\d+\+?\)\s+/, '');

  // Extract actual tweet content from X/Twitter status page titles
  const enMatch = title.match(X_EN_TITLE_RE);
  if (enMatch && enMatch[1]) {
    title = enMatch[1].trim();
  } else {
    const zhMatch = title.match(X_ZH_TITLE_RE);
    if (zhMatch && zhMatch[1]) {
      title = zhMatch[1].trim();
    }
  }

  for (const pattern of SITE_SUFFIX_PATTERNS) {
    title = title.replace(pattern, '').trim();
  }

  if (title) return title;

  // Fallback derived from URL filename/pathname
  if (fallbackUrl) {
    try {
      const u = new URL(fallbackUrl);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length > 0) {
        const last = decodeURIComponent(parts[parts.length - 1]);
        if (last) return last;
      }
    } catch {
      // ignore invalid URL
    }
  }

  return domain || '未命名视频';
}

/**
 * Check if a domain matches any entry in the ignored domain list (exact or subdomain).
 */
export function isDomainIgnored(domain, ignoredDomains = []) {
  const target = stripWww((domain || '').trim());
  if (!target || !Array.isArray(ignoredDomains) || ignoredDomains.length === 0) return false;

  for (const rawEntry of ignoredDomains) {
    if (typeof rawEntry !== 'string') continue;
    const entry = stripWww(rawEntry.trim());
    if (!entry) continue;
    if (target === entry || target.endsWith(`.${entry}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Guard external links so only http/https/file URLs can be opened.
 */
export function isSafeOpenUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

/**
 * Guard favicon URLs so only http/https/data:image URLs are rendered.
 */
export function isSafeFaviconUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i.test(trimmed)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Deterministic muted HSL color for a domain badge (fallback when favicon unavailable).
 */
export function domainColor(domain) {
  const str = (domain || 'video').toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue}, 58%, 46%)`;
}

/**
 * Short 1-character badge label for a domain.
 */
export function domainInitial(domain) {
  const clean = stripWww(domain || '?');
  if (!clean) return '?';
  return clean.charAt(0).toUpperCase();
}
