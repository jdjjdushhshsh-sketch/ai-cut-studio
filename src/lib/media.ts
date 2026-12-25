import type { MediaAsset, MediaKind } from '../types/editor';
import { createId } from './id';

const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'ogv', 'mkv']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'opus']);

export class UnsupportedMediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedMediaError';
  }
}

export function detectMediaKind(file: Pick<File, 'name' | 'type'>): MediaKind | null {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
}

function waitForEvent(
  target: EventTarget,
  eventName: string,
  errorNames: string[],
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      target.removeEventListener(eventName, onSuccess);
      for (const name of errorNames) target.removeEventListener(name, onError);
      window.clearTimeout(timer);
    };
    const onSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`媒体加载失败（${eventName}）`));
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('读取媒体信息超时'));
    }, timeoutMs);
    target.addEventListener(eventName, onSuccess, { once: true });
    for (const name of errorNames) target.addEventListener(name, onError, { once: true });
  });
}

function canvasThumbnail(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  backgroundColor = '#111118',
): string | undefined {
  try {
    const maxWidth = 420;
    const scale = Math.min(1, maxWidth / Math.max(1, sourceWidth));
    const w = Math.max(1, Math.round(sourceWidth * scale));
    const h = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.76);
  } catch {
    return undefined;
  }
}

async function grabVideoThumbnail(
  video: HTMLVideoElement,
  duration: number,
): Promise<string | undefined> {
  try {
    if (video.readyState < 2) {
      await waitForEvent(video, 'loadeddata', ['error', 'abort'], 8000);
    }
    if (!video.videoWidth || !video.videoHeight) return undefined;
    const target = Math.min(1, Math.max(0, duration * 0.12), Math.max(0, duration - 0.08));
    if (target > 0.01) {
      video.currentTime = target;
      await waitForEvent(video, 'seeked', ['error', 'abort'], 5000).catch(() => undefined);
    }
    return canvasThumbnail(video, video.videoWidth, video.videoHeight);
  } catch {
    return undefined;
  }
}

async function probeVideo(file: File, url: string, id: string): Promise<MediaAsset> {
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await waitForEvent(video, 'loadedmetadata', ['error', 'abort'], 20000);
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new UnsupportedMediaError('无法读取视频时长，文件可能已损坏或编码不受浏览器支持');
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) {
      throw new UnsupportedMediaError('无法读取视频画面尺寸，文件编码可能不受支持');
    }
    const thumbnail = await grabVideoThumbnail(video, duration);
    return {
      id,
      kind: 'video',
      name: file.name,
      mime: file.type || 'video/mp4',
      size: file.size,
      duration: Math.round(duration * 1000) / 1000,
      width,
      height,
      thumbnail,
      url,
      file,
    };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

async function probeImage(file: File, url: string, id: string): Promise<MediaAsset> {
  const image = new Image();
  image.decoding = 'async';
  const loaded = new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new UnsupportedMediaError('图片无法解码，请更换 JPG / PNG / WebP 等常见格式'));
  });
  image.src = url;
  await loaded;
  const width = image.naturalWidth || 0;
  const height = image.naturalHeight || 0;
  const thumbnail = width && height ? canvasThumbnail(image, width, height) : undefined;
  return {
    id,
    kind: 'image',
    name: file.name,
    mime: file.type || 'image/*',
    size: file.size,
    duration: 0,
    width: width || undefined,
    height: height || undefined,
    thumbnail,
    url,
    file,
  };
}

async function probeAudio(file: File, url: string, id: string): Promise<MediaAsset> {
  const audio = document.createElement('audio');
  audio.preload = 'metadata';
  audio.src = url;
  try {
    await waitForEvent(audio, 'loadedmetadata', ['error', 'abort'], 20000);
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new UnsupportedMediaError('无法读取音乐时长，文件可能已损坏或编码不受支持');
    }
    return {
      id,
      kind: 'audio',
      name: file.name,
      mime: file.type || 'audio/mpeg',
      size: file.size,
      duration: Math.round(duration * 1000) / 1000,
      url,
      file,
    };
  } finally {
    audio.removeAttribute('src');
    audio.load();
  }
}

export async function createMediaAsset(file: File): Promise<MediaAsset> {
  const kind = detectMediaKind(file);
  if (!kind) {
    throw new UnsupportedMediaError(`不支持的文件类型：${file.name}`);
  }
  const id = createId('asset');
  const url = URL.createObjectURL(file);
  try {
    if (kind === 'video') return await probeVideo(file, url, id);
    if (kind === 'image') return await probeImage(file, url, id);
    return await probeAudio(file, url, id);
  } catch (error) {
    URL.revokeObjectURL(url);
    if (error instanceof UnsupportedMediaError) throw error;
    const detail = error instanceof Error ? error.message : '未知错误';
    throw new UnsupportedMediaError(`无法读取「${file.name}」：${detail}`);
  }
}

export function assetDurationLabel(asset: MediaAsset): string {
  if (asset.kind === 'image') {
    return asset.width && asset.height ? `${asset.width}×${asset.height}` : '图片';
  }
  const seconds = Math.max(0, asset.duration);
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}