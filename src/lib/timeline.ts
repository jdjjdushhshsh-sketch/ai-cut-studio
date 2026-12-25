import type { AspectRatio, ClipSpan, SubtitleCue, VisualClip } from '../types/editor';
import type { MediaAsset } from '../types/editor';
import { clamp, roundTime } from './format';

export const MIN_CLIP_DURATION = 0.2;
export const MIN_SUBTITLE_DURATION = 0.2;
export const MAX_IMAGE_DURATION = 3600;
export const MAX_CLIP_VOLUME = 2;

export const ASPECT_RATIO_VALUES: Record<AspectRatio, { ratio: number; designWidth: number; label: string }> = {
  '9:16': { ratio: 9 / 16, designWidth: 720, label: '竖屏 9:16' },
  '16:9': { ratio: 16 / 9, designWidth: 1280, label: '横屏 16:9' },
  '1:1': { ratio: 1, designWidth: 720, label: '方形 1:1' },
};

export const ASPECT_RATIOS: AspectRatio[] = ['9:16', '16:9', '1:1'];

export function clipDuration(clip: Pick<VisualClip, 'trimStart' | 'trimEnd'>): number {
  return Math.max(0, clip.trimEnd - clip.trimStart);
}

export function totalDuration(clips: VisualClip[]): number {
  return roundTime(clips.reduce((sum, clip) => sum + clipDuration(clip), 0));
}

export function getClipSpans(clips: VisualClip[]): ClipSpan[] {
  const spans: ClipSpan[] = [];
  let cursor = 0;
  clips.forEach((clip, index) => {
    const duration = clipDuration(clip);
    spans.push({ clip, index, start: roundTime(cursor), end: roundTime(cursor + duration), duration });
    cursor += duration;
  });
  return spans;
}

/**
 * 找到时间轴某时刻所在的片段。区间左闭右开，最后一个片段包含终点，
 * 因此播放到结尾时画面仍停在最后一个片段。
 */
export function findClipAtTime(clips: VisualClip[], time: number): ClipSpan | null {
  if (clips.length === 0) return null;
  const spans = getClipSpans(clips);
  const duration = spans[spans.length - 1].end;
  const t = clamp(time, 0, duration);
  const epsilon = 0.0005;
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    const isLast = i === spans.length - 1;
    if (t >= span.start - epsilon && (t < span.end - epsilon || (isLast && t <= span.end + epsilon))) {
      return span;
    }
  }
  return spans[spans.length - 1];
}

export interface SplitResult {
  left: VisualClip;
  right: VisualClip;
}

/**
 * 在片段内部的 offset 秒处切分。视频保持源时间连续；图片两段都从 0 开始、
 * 用 trimEnd 表示各自显示时长。
 */
export function computeSplit(clip: VisualClip, offset: number, rightId: string): SplitResult | null {
  const duration = clipDuration(clip);
  if (!Number.isFinite(offset) || offset < MIN_CLIP_DURATION || duration - offset < MIN_CLIP_DURATION) {
    return null;
  }
  if (clip.kind === 'image') {
    return {
      left: { ...clip, trimStart: 0, trimEnd: roundTime(offset) },
      right: {
        ...clip,
        id: rightId,
        trimStart: 0,
        trimEnd: roundTime(duration - offset),
      },
    };
  }
  const cut = roundTime(clip.trimStart + offset);
  return {
    left: { ...clip, trimEnd: cut },
    right: { ...clip, id: rightId, trimStart: cut },
  };
}

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= items.length) return items.slice();
  const next = items.slice();
  const [moved] = next.splice(from, 1);
  const target = clamp(to, 0, next.length);
  next.splice(target, 0, moved);
  return next;
}

/** 把字幕限制在成片时长内；没有可用区间时丢弃。 */
export function normalizeSubtitles(subtitles: SubtitleCue[], duration: number): SubtitleCue[] {
  if (duration < MIN_SUBTITLE_DURATION) return [];
  const result: SubtitleCue[] = [];
  for (const cue of subtitles) {
    let start = clamp(cue.start, 0, duration);
    let end = clamp(cue.end, 0, duration);
    if (start >= duration) continue;
    if (end - start < MIN_SUBTITLE_DURATION) {
      end = Math.min(duration, start + MIN_SUBTITLE_DURATION);
      if (end - start < MIN_SUBTITLE_DURATION) {
        start = Math.max(0, end - MIN_SUBTITLE_DURATION);
      }
    }
    if (end - start < MIN_SUBTITLE_DURATION - 1e-6) continue;
    result.push({ ...cue, start: roundTime(start), end: roundTime(end) });
  }
  return result.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** 处理裁剪后的片段字段，保证入出点合法且片段至少 0.2 秒。 */
export function normalizeClipPatch(
  clip: VisualClip,
  asset: MediaAsset | undefined,
  patch: Partial<Pick<VisualClip, 'trimStart' | 'trimEnd' | 'volume'>>,
): VisualClip {
  const wantsStart = patch.trimStart !== undefined && patch.trimEnd === undefined;
  const volume = clamp(patch.volume ?? clip.volume, 0, MAX_CLIP_VOLUME);

  if (clip.kind === 'image') {
    const end = clamp(patch.trimEnd ?? clip.trimEnd, MIN_CLIP_DURATION, MAX_IMAGE_DURATION);
    return { ...clip, trimStart: 0, trimEnd: roundTime(end), volume };
  }

  const sourceMax = Math.max(MIN_CLIP_DURATION, asset?.duration && asset.duration > 0 ? asset.duration : clip.trimEnd);
  let start = clamp(patch.trimStart ?? clip.trimStart, 0, sourceMax - MIN_CLIP_DURATION);
  let end = clamp(patch.trimEnd ?? clip.trimEnd, MIN_CLIP_DURATION, sourceMax);

  if (end - start < MIN_CLIP_DURATION) {
    if (wantsStart) {
      start = Math.max(0, end - MIN_CLIP_DURATION);
    } else {
      end = Math.min(sourceMax, start + MIN_CLIP_DURATION);
    }
  }
  start = clamp(start, 0, sourceMax - MIN_CLIP_DURATION);
  end = clamp(end, start + MIN_CLIP_DURATION, sourceMax);

  return {
    ...clip,
    trimStart: roundTime(start),
    trimEnd: roundTime(end),
    volume,
  };
}