export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function roundTime(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 00:05 或 00:05.3 */
export function formatTime(seconds: number, withTenth = false): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalTenths = Math.floor(safe * 10 + 1e-6);
  const whole = Math.floor(totalTenths / 10);
  const minutes = Math.floor(whole / 60);
  const secs = whole % 60;
  const base = `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!withTenth) return base;
  return `${base}.${totalTenths % 10}`;
}

/** 00:05.3，用于导出信息与精确定位 */
export function formatPreciseTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const rounded = Math.round(safe * 10) / 10;
  const minutes = Math.floor(rounded / 60);
  const secs = rounded - minutes * 60;
  return `${String(minutes).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (safe < 60) return `${safe.toFixed(safe < 10 ? 1 : 0)} 秒`;
  const minutes = Math.floor(safe / 60);
  const secs = Math.round(safe % 60);
  return secs ? `${minutes} 分 ${secs} 秒` : `${minutes} 分钟`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function formatDateTime(timestamp: number): string {
  if (!timestamp) return '—';
  const d = new Date(timestamp);
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const date = sameYear
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${date} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return cleaned || 'ai-cut-video';
}