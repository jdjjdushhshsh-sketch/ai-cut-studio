import { describe, expect, it } from 'vitest';
import {
  MIN_CLIP_DURATION,
  computeSplit,
  findClipAtTime,
  getClipSpans,
  moveItem,
  normalizeClipPatch,
  normalizeSubtitles,
  totalDuration,
  clipDuration,
} from '../src/lib/timeline';
import { clamp, formatPreciseTime, formatTime, sanitizeFilename } from '../src/lib/format';
import type { MediaAsset, SubtitleCue, VisualClip } from '../src/types/editor';

function clip(overrides: Partial<VisualClip> = {}): VisualClip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    kind: 'video',
    name: 'a.mp4',
    trimStart: 0,
    trimEnd: 4,
    volume: 1,
    ...overrides,
  };
}

function cue(overrides: Partial<SubtitleCue> = {}): SubtitleCue {
  return {
    id: 'sub-1',
    text: '字幕',
    start: 0,
    end: 1,
    fontSize: 52,
    color: '#ffffff',
    position: 'bottom',
    ...overrides,
  };
}

describe('时间轴计算', () => {
  it('计算片段与总时长，并给出连续的时间区间', () => {
    const clips = [
      clip({ id: 'a', trimStart: 1, trimEnd: 3 }), // 2s
      clip({ id: 'b', assetId: 'asset-2', trimStart: 0.5, trimEnd: 2 }), // 1.5s
      clip({ id: 'c', kind: 'image', assetId: 'asset-3', trimStart: 0, trimEnd: 3 }), // 3s
    ];
    expect(clipDuration(clips[0])).toBe(2);
    expect(totalDuration(clips)).toBe(6.5);
    const spans = getClipSpans(clips);
    expect(spans.map((s) => [s.start, s.end])).toEqual([
      [0, 2],
      [2, 3.5],
      [3.5, 6.5],
    ]);
  });

  it('findClipAtTime 在边界处左闭右开，结尾归入最后一个片段', () => {
    const clips = [clip({ id: 'a', trimEnd: 2 }), clip({ id: 'b', trimEnd: 3 })];
    expect(findClipAtTime(clips, -1)?.clip.id).toBe('a');
    expect(findClipAtTime(clips, 0)?.clip.id).toBe('a');
    expect(findClipAtTime(clips, 1.99)?.clip.id).toBe('a');
    expect(findClipAtTime(clips, 2)?.clip.id).toBe('b');
    expect(findClipAtTime(clips, 3)?.clip.id).toBe('b');
    expect(findClipAtTime(clips, 99)?.clip.id).toBe('b');
    expect(findClipAtTime([], 1)).toBeNull();
  });

  it('视频分割保持原片时间连续，图片分割重新计算各自显示时长', () => {
    const video = clip({ trimStart: 1, trimEnd: 5 });
    const result = computeSplit(video, 1.5, 'right');
    expect(result?.left).toMatchObject({ id: 'clip-1', trimStart: 1, trimEnd: 2.5 });
    expect(result?.right).toMatchObject({ id: 'right', trimStart: 2.5, trimEnd: 5 });

    const image = clip({ kind: 'image', trimStart: 0, trimEnd: 3 });
    const splitImage = computeSplit(image, 1.2, 'img-right');
    expect(splitImage?.left).toMatchObject({ trimStart: 0, trimEnd: 1.2 });
    expect(splitImage?.right).toMatchObject({ trimStart: 0, trimEnd: 1.8 });
  });

  it('分割点离两端过近（小于最小时长）时拒绝切分', () => {
    const video = clip({ trimEnd: 4 });
    expect(computeSplit(video, 0, 'r')).toBeNull();
    expect(computeSplit(video, MIN_CLIP_DURATION - 0.01, 'r')).toBeNull();
    expect(computeSplit(video, 4 - MIN_CLIP_DURATION + 0.01, 'r')).toBeNull();
    expect(computeSplit(video, MIN_CLIP_DURATION, 'r')).not.toBeNull();
  });

  it('moveItem 支持前后移动并返回新数组', () => {
    const items = ['a', 'b', 'c', 'd'];
    expect(moveItem(items, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(items, 0, 3)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveItem(items, 1, 1)).toEqual(items);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });

  it('normalizeSubtitles 裁剪越界字幕并丢弃过短或完全越界的条目', () => {
    const subtitles = [
      cue({ id: 'ok', start: 1, end: 4 }),
      cue({ id: 'over', start: 7, end: 10 }),
      cue({ id: 'late', start: 12, end: 14 }),
      cue({ id: 'short', start: 5.95, end: 6 }),
    ];
    const result = normalizeSubtitles(subtitles, 8);
    // 结果按开始时间排序；过短字幕会被补足到最小时长 0.2 秒
    expect(result).toEqual([
      expect.objectContaining({ id: 'ok', start: 1, end: 4 }),
      expect.objectContaining({ id: 'short', start: 5.95, end: 6.15 }),
      expect.objectContaining({ id: 'over', start: 7, end: 8 }),
    ]);
    expect(normalizeSubtitles(subtitles, 0)).toEqual([]);
  });

  it('normalizeClipPatch 约束视频入出点、音量与最小时长', () => {
    const asset = { id: 'asset-1', duration: 6 } as MediaAsset;
    const video = clip({ trimStart: 1, trimEnd: 4 });
    const updated = normalizeClipPatch(video, asset, { trimStart: 2, trimEnd: 5, volume: 9 });
    expect(updated).toMatchObject({ trimStart: 2, trimEnd: 5, volume: 2 });

    // 单独改入点超过出点时，保证仍有最小时长
    const clampedStart = normalizeClipPatch(video, asset, { trimStart: 5.95 });
    expect(clampedStart.trimStart).toBeCloseTo(4 - MIN_CLIP_DURATION, 5);
    expect(clampedStart.trimEnd).toBe(4);

    // 出点超过素材长度
    expect(normalizeClipPatch(video, asset, { trimEnd: 99 }).trimEnd).toBe(6);
    // 出点小于入点 + 最小时长
    const shortEnd = normalizeClipPatch(video, asset, { trimStart: 3, trimEnd: 3.01 });
    expect(shortEnd.trimEnd - shortEnd.trimStart).toBeCloseTo(MIN_CLIP_DURATION, 5);
  });

  it('normalizeClipPatch 对图片只接受显示时长并忽略入点', () => {
    const image = clip({ kind: 'image', assetId: 'asset-img', trimStart: 0, trimEnd: 3 });
    expect(normalizeClipPatch(image, undefined, { trimStart: 1, trimEnd: 5 })).toMatchObject({
      trimStart: 0,
      trimEnd: 5,
    });
    expect(normalizeClipPatch(image, undefined, { trimEnd: 0.01 }).trimEnd).toBe(MIN_CLIP_DURATION);
    expect(normalizeClipPatch(image, undefined, { trimEnd: 99999 }).trimEnd).toBe(3600);
  });

  it('格式化工具输出稳定', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(65)).toBe('01:05');
    // 时间轴没有小时字段，超过 1 小时时分钟数继续累加，避免截断时长
    expect(formatTime(3661)).toBe('61:01');
    expect(formatPreciseTime(65.43)).toBe('01:05.4');
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(sanitizeFilename('  我的/项目:"剪辑"?.mp4  ')).not.toMatch(/[\\/:*?"<>|]/);
    expect(sanitizeFilename('   ')).toBe('ai-cut-video');
  });
});