const CSV_HEADER = '标题,网址,域名,观看时长(秒),视频总长(秒),上次进度(秒),观看次数,首次观看,最近观看';

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function formatDuration(seconds) {
  const s = Math.floor(Number(seconds) || 0);
  if (s <= 0) return '';
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) {
    return `${hours}:${pad2(mins)}:${pad2(secs)}`;
  }
  return `${mins}:${pad2(secs)}`;
}

export function formatTotalWatchTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours === 0) {
    if (total > 0 && mins === 0) return `${total} 秒`;
    return `${mins} 分钟`;
  }
  if (mins === 0) return `${hours} 小时`;
  return `${hours} 小时 ${mins} 分钟`;
}

export function formatRelativeTime(timestampMs, nowMs = Date.now()) {
  const ts = Number(timestampMs) || 0;
  if (ts <= 0) return '';
  const diffSec = Math.floor((nowMs - ts) / 1000);
  if (diffSec < 60 && diffSec >= -30) return '刚刚';
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec >= 3600 && diffSec < 86400 && startOfDay(ts) === startOfDay(nowMs)) {
    return `${Math.floor(diffSec / 3600)} 小时前`;
  }

  const d = new Date(ts);
  const timePart = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const todayStart = startOfDay(nowMs);
  const yesterdayStart = todayStart - 86400000;
  if (ts >= yesterdayStart && ts < todayStart) {
    return `昨天 ${timePart}`;
  }

  const nowYear = new Date(nowMs).getFullYear();
  if (d.getFullYear() === nowYear) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${timePart}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatDateGroup(timestampMs, nowMs = Date.now()) {
  const ts = Number(timestampMs) || 0;
  if (ts <= 0) return '未知日期';
  const todayStart = startOfDay(nowMs);
  const yesterdayStart = todayStart - 86400000;
  if (ts >= todayStart) return '今天';
  if (ts >= yesterdayStart) return '昨天';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatFullDateTime(timestampMs) {
  const ts = Number(timestampMs) || 0;
  if (ts <= 0) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function formatBytes(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function videosToCsv(videos) {
  const lines = [CSV_HEADER];
  for (const v of videos) {
    lines.push([
      escapeCsvCell(v.title),
      escapeCsvCell(v.url),
      escapeCsvCell(v.domain),
      escapeCsvCell(Math.round(Number(v.watchedSeconds) || 0)),
      escapeCsvCell(Math.round(Number(v.duration) || 0)),
      escapeCsvCell(Math.round(Number(v.lastPosition) || 0)),
      escapeCsvCell(Number(v.watchCount) || 1),
      escapeCsvCell(formatFullDateTime(v.firstWatchedAt)),
      escapeCsvCell(formatFullDateTime(v.lastWatchedAt)),
    ].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}
