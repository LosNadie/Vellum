import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SETTINGS,
  normalizeUrl,
  cleanTitle,
  isDomainIgnored,
  isSafeOpenUrl,
  isSafeFaviconUrl,
} from '../src/shared/url-utils.js';

import {
  formatDuration,
  formatTotalWatchTime,
  formatRelativeTime,
  formatDateGroup,
  escapeCsvCell,
  videosToCsv,
} from '../src/shared/format.js';

import { mergeVideoRecord } from '../src/shared/db.js';

describe('DEFAULT_SETTINGS', () => {
  it('defaults to 1-second capture threshold and auto theme', () => {
    assert.equal(DEFAULT_SETTINGS.enabled, true);
    assert.equal(DEFAULT_SETTINGS.minWatchSeconds, 1);
    assert.equal(DEFAULT_SETTINGS.theme, 'auto');
    assert.deepEqual(DEFAULT_SETTINGS.ignoredDomains, []);
  });
});

describe('normalizeUrl', () => {
  it('normalizes X and Twitter status URLs', () => {
    const xVideo = normalizeUrl('https://x.com/OpenAI/status/1876543210123456789/video/1?s=20');
    assert.equal(xVideo.canonicalUrl, 'https://x.com/OpenAI/status/1876543210123456789');
    assert.equal(xVideo.cleanUrl, 'https://x.com/OpenAI/status/1876543210123456789');
    assert.equal(xVideo.domain, 'x.com');

    const tw = normalizeUrl('https://twitter.com/nasa/status/999888777?t=abc&s=19');
    assert.equal(tw.canonicalUrl, 'https://x.com/nasa/status/999888777');
    assert.equal(tw.domain, 'x.com');

    const mob = normalizeUrl('https://mobile.x.com/someone/status/123456/analytics');
    assert.equal(mob.canonicalUrl, 'https://x.com/someone/status/123456');
    assert.equal(mob.domain, 'x.com');
  });

  it('normalizes YouTube watch, youtu.be, shorts, live, and embed URLs', () => {
    const watch = normalizeUrl('https://www.youtube.com/watch?v=abc123&t=45s&si=xyz&utm_source=x');
    assert.equal(watch.canonicalUrl, 'https://www.youtube.com/watch?v=abc123');
    assert.equal(watch.domain, 'youtube.com');

    const short = normalizeUrl('https://youtu.be/abc123?si=999&t=12');
    assert.equal(short.canonicalUrl, 'https://www.youtube.com/watch?v=abc123');
    assert.equal(short.domain, 'youtube.com');

    const shorts = normalizeUrl('https://m.youtube.com/shorts/short99?feature=share');
    assert.equal(shorts.canonicalUrl, 'https://www.youtube.com/shorts/short99');
    assert.equal(shorts.domain, 'youtube.com');

    const live = normalizeUrl('https://www.youtube.com/live/live77?si=1');
    assert.equal(live.canonicalUrl, 'https://www.youtube.com/live/live77');

    const embed = normalizeUrl('https://www.youtube.com/embed/emb55?autoplay=1');
    assert.equal(embed.canonicalUrl, 'https://www.youtube.com/watch?v=emb55');
  });

  it('normalizes Bilibili BV/av videos keeping p>1 and bangumi', () => {
    const bv1 = normalizeUrl('https://www.bilibili.com/video/BV1xx411c7mD/?spm_id_from=333.1007&vd_source=abc&p=1');
    assert.equal(bv1.canonicalUrl, 'https://www.bilibili.com/video/BV1xx411c7mD');
    assert.equal(bv1.domain, 'bilibili.com');

    const bv2 = normalizeUrl('https://m.bilibili.com/video/BV1xx411c7mD?p=2&buvid=123');
    assert.equal(bv2.canonicalUrl, 'https://www.bilibili.com/video/BV1xx411c7mD?p=2');

    const ep = normalizeUrl('https://www.bilibili.com/bangumi/play/ep123456/?from_spmid=666');
    assert.equal(ep.canonicalUrl, 'https://www.bilibili.com/bangumi/play/ep123456');
  });

  it('strips tracking params, sorts remaining params, trims trailing slash, and preserves hash SPA routes', () => {
    const gen = normalizeUrl('https://example.com/watch/?b=2&utm_campaign=foo&fbclid=bar&a=1#comments');
    assert.equal(gen.canonicalUrl, 'https://example.com/watch?a=1&b=2');
    assert.equal(gen.domain, 'example.com');

    const spa = normalizeUrl('https://spa.example.com/#/video/42');
    assert.equal(spa.canonicalUrl, 'https://spa.example.com/#/video/42');
  });

  it('handles file:// and rejects unsupported protocols', () => {
    const local = normalizeUrl('file:///Users/demo/movie.mp4');
    assert.equal(local.domain, 'local-file');
    assert.equal(local.canonicalUrl, 'file:///Users/demo/movie.mp4');

    assert.equal(normalizeUrl('chrome://extensions'), null);
    assert.equal(normalizeUrl('javascript:alert(1)'), null);
    assert.equal(normalizeUrl('not-a-url'), null);
    assert.equal(normalizeUrl(''), null);
  });
});

describe('cleanTitle', () => {
  it('removes notification counts and known site suffixes', () => {
    assert.equal(cleanTitle('(3) Amazing Talk - YouTube', 'youtube.com'), 'Amazing Talk');
    assert.equal(cleanTitle('测试视频_哔哩哔哩_bilibili', 'bilibili.com'), '测试视频');
    assert.equal(cleanTitle('精彩瞬间 - 抖音', 'douyin.com'), '精彩瞬间');
    assert.equal(cleanTitle('Cool clip / X', 'x.com'), 'Cool clip');
    assert.equal(cleanTitle('Live Stream - Twitch', 'twitch.tv'), 'Live Stream');
  });

  it('extracts tweet video text from X English and Chinese status document titles', () => {
    assert.equal(
      cleanTitle('OpenAI on X: "Introducing our new model" / X', 'x.com'),
      'Introducing our new model'
    );
    assert.equal(
      cleanTitle('X 上的 某某作者：“今天分享一个超棒的视频” / X', 'x.com'),
      '今天分享一个超棒的视频'
    );
  });

  it('falls back to URL pathname or domain when empty', () => {
    assert.equal(cleanTitle('   ', 'example.com', 'https://example.com/videos/demo.mp4'), 'demo.mp4');
    assert.equal(cleanTitle('', 'example.com', ''), 'example.com');
  });
});

describe('isDomainIgnored', () => {
  it('matches exact and subdomain entries without false positives', () => {
    const list = ['www.example.com', 'blocked.org'];
    assert.equal(isDomainIgnored('example.com', list), true);
    assert.equal(isDomainIgnored('m.example.com', list), true);
    assert.equal(isDomainIgnored('sub.blocked.org', list), true);
    assert.equal(isDomainIgnored('notexample.com', list), false);
    assert.equal(isDomainIgnored('unblocked.net', list), false);
  });
});

describe('isSafeOpenUrl', () => {
  it('allows http, https, file and blocks unsafe schemes', () => {
    assert.equal(isSafeOpenUrl('https://example.com'), true);
    assert.equal(isSafeOpenUrl('http://localhost:8080/v'), true);
    assert.equal(isSafeOpenUrl('file:///C:/video.mp4'), true);
    assert.equal(isSafeOpenUrl('javascript:alert(1)'), false);
    assert.equal(isSafeOpenUrl('data:text/html,hi'), false);
    assert.equal(isSafeOpenUrl(''), false);
  });
});

describe('isSafeFaviconUrl', () => {
  it('allows http, https, and data:image URLs and rejects unsafe schemes', () => {
    assert.equal(isSafeFaviconUrl('https://abs.twimg.com/favicons/twitter.3.ico'), true);
    assert.equal(isSafeFaviconUrl('http://localhost/favicon.ico'), true);
    assert.equal(isSafeFaviconUrl('data:image/png;base64,iVBORw0KGgo='), true);
    assert.equal(isSafeFaviconUrl('javascript:alert(1)'), false);
    assert.equal(isSafeFaviconUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeFaviconUrl(''), false);
  });
});

describe('format helpers', () => {
  it('formats durations and total watch times', () => {
    assert.equal(formatDuration(0), '');
    assert.equal(formatDuration(65), '1:05');
    assert.equal(formatDuration(3661), '1:01:01');
    assert.equal(formatTotalWatchTime(0), '0 分钟');
    assert.equal(formatTotalWatchTime(45), '45 秒');
    assert.equal(formatTotalWatchTime(720), '12 分钟');
    assert.equal(formatTotalWatchTime(3600 * 3 + 25 * 60), '3 小时 25 分钟');
    assert.equal(formatTotalWatchTime(3600 * 5), '5 小时');
  });

  it('formats relative time and date groups', () => {
    const now = new Date(2026, 11, 28, 12, 0, 0).getTime();
    assert.equal(formatRelativeTime(now - 10 * 1000, now), '刚刚');
    assert.equal(formatRelativeTime(now - 5 * 60 * 1000, now), '5 分钟前');
    assert.equal(formatRelativeTime(now - 2 * 3600 * 1000, now), '2 小时前');
    assert.equal(formatDateGroup(now, now), '今天');
    assert.equal(formatDateGroup(now - 24 * 3600 * 1000, now), '昨天');
  });

  it('escapes CSV cells and generates UTF-8 BOM CSV', () => {
    assert.equal(escapeCsvCell('simple'), 'simple');
    assert.equal(escapeCsvCell('a,b'), '"a,b"');
    assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
    const csv = videosToCsv([
      {
        title: '视频, "测试"',
        url: 'https://example.com/v',
        domain: 'example.com',
        watchedSeconds: 120,
        duration: 300,
        lastPosition: 120,
        watchCount: 2,
        firstWatchedAt: new Date(2026, 11, 28, 10, 0, 0).getTime(),
        lastWatchedAt: new Date(2026, 11, 28, 11, 0, 0).getTime(),
      },
    ]);
    assert.ok(csv.startsWith('\uFEFF标题,网址,域名,'));
    assert.ok(csv.includes('"视频, ""测试"""'));
  });
});

describe('mergeVideoRecord', () => {
  it('inserts new record with watchCount 1', () => {
    const rec = mergeVideoRecord(null, {
      canonicalUrl: 'https://www.youtube.com/watch?v=1',
      url: 'https://www.youtube.com/watch?v=1',
      title: 'Test Video',
      domain: 'youtube.com',
      duration: 180,
      lastPosition: 10,
      deltaSeconds: 3,
      watchedAt: 1000,
      isNewSession: true,
    });
    assert.equal(rec.watchCount, 1);
    assert.equal(rec.watchedSeconds, 3);
    assert.equal(rec.firstWatchedAt, 1000);
    assert.equal(rec.lastWatchedAt, 1000);
  });

  it('accumulates heartbeat time without incrementing watchCount', () => {
    const first = mergeVideoRecord(null, {
      canonicalUrl: 'https://www.youtube.com/watch?v=1',
      url: 'https://www.youtube.com/watch?v=1',
      title: 'youtube.com',
      domain: 'youtube.com',
      duration: 0,
      lastPosition: 3,
      deltaSeconds: 3,
      watchedAt: 1000,
      isNewSession: true,
    });

    const updated = mergeVideoRecord(first, {
      canonicalUrl: 'https://www.youtube.com/watch?v=1',
      url: 'https://www.youtube.com/watch?v=1',
      title: 'Real Title',
      domain: 'youtube.com',
      duration: 240,
      lastPosition: 33,
      deltaSeconds: 30,
      watchedAt: 31000,
      isNewSession: false,
    });

    assert.equal(updated.watchCount, 1);
    assert.equal(updated.watchedSeconds, 33);
    assert.equal(updated.title, 'Real Title');
    assert.equal(updated.duration, 240);
    assert.equal(updated.lastPosition, 33);
    assert.equal(updated.firstWatchedAt, 1000);
    assert.equal(updated.lastWatchedAt, 31000);
  });

  it('increments watchCount on new session and preserves earlier firstWatchedAt', () => {
    const first = {
      canonicalUrl: 'https://www.bilibili.com/video/BV1abc',
      url: 'https://www.bilibili.com/video/BV1abc',
      title: '好视频',
      domain: 'bilibili.com',
      duration: 500,
      lastPosition: 100,
      watchedSeconds: 100,
      watchCount: 1,
      firstWatchedAt: 5000,
      lastWatchedAt: 6000,
    };

    const next = mergeVideoRecord(first, {
      canonicalUrl: 'https://www.bilibili.com/video/BV1abc',
      url: 'https://www.bilibili.com/video/BV1abc',
      title: 'bilibili.com',
      domain: 'bilibili.com',
      duration: 0,
      lastPosition: 20,
      deltaSeconds: 5,
      watchedAt: 9000,
      firstWatchedAt: 4000,
      isNewSession: true,
    });

    assert.equal(next.watchCount, 2);
    assert.equal(next.watchedSeconds, 105);
    assert.equal(next.title, '好视频');
    assert.equal(next.duration, 500);
    assert.equal(next.firstWatchedAt, 4000);
    assert.equal(next.lastWatchedAt, 9000);
  });

  it('upgrades generic X site titles and persists official favIconUrl', () => {
    const initial = mergeVideoRecord(null, {
      canonicalUrl: 'https://x.com/demo/status/123',
      url: 'https://x.com/demo/status/123',
      title: '主页',
      domain: 'x.com',
      favIconUrl: 'https://abs.twimg.com/favicons/twitter.3.ico',
      duration: 45,
      lastPosition: 2,
      deltaSeconds: 2,
      watchedAt: 1000,
      isNewSession: true,
    });
    assert.equal(initial.favIconUrl, 'https://abs.twimg.com/favicons/twitter.3.ico');

    const upgraded = mergeVideoRecord(initial, {
      canonicalUrl: 'https://x.com/demo/status/123',
      url: 'https://x.com/demo/status/123',
      title: '真正的视频推文标题',
      domain: 'x.com',
      favIconUrl: '',
      duration: 45,
      lastPosition: 10,
      deltaSeconds: 8,
      watchedAt: 9000,
      isNewSession: false,
    });
    assert.equal(upgraded.title, '真正的视频推文标题');
    assert.equal(upgraded.favIconUrl, 'https://abs.twimg.com/favicons/twitter.3.ico');
  });
});
