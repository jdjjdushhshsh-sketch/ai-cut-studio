import type {
  AspectRatio,
  BgmConfig,
  ExportQuality,
  MediaAsset,
  SubtitleCue,
  VisualClip,
} from '../types/editor';
import { totalDuration } from '../lib/timeline';
import { EXPORT_FPS, dimensionsFor } from './dimensions';
import type { RenderAsset, RenderBgm, RenderClip, RenderJob, RenderSubtitle } from './types';

export interface RenderJobSource {
  projectId: string;
  projectName: string;
  aspectRatio: AspectRatio;
  exportQuality: ExportQuality;
  assets: MediaAsset[];
  clips: VisualClip[];
  subtitles: SubtitleCue[];
  bgm: BgmConfig | null;
}

/** 冻结当前项目，生成渲染任务（移除预览用 object URL，只带真实文件）。 */
export function createRenderJob(source: RenderJobSource, qualityOverride?: ExportQuality): RenderJob {
  const quality = qualityOverride ?? source.exportQuality;
  if (source.clips.length === 0) throw new Error('时间轴上还没有画面片段，无法导出');
  const duration = totalDuration(source.clips);
  if (duration <= 0) throw new Error('成片时长为 0，无法导出');
  const { width, height } = dimensionsFor(source.aspectRatio, quality);

  const assetMap = new Map(source.assets.map((asset) => [asset.id, asset]));
  const usedIds = new Set<string>();
  for (const clip of source.clips) usedIds.add(clip.assetId);
  if (source.bgm) usedIds.add(source.bgm.assetId);

  const renderAssets: RenderAsset[] = [];
  for (const id of usedIds) {
    const asset = assetMap.get(id);
    if (!asset) throw new Error('项目引用了不存在的素材，请重新添加后再导出');
    if (!asset.file) throw new Error(`素材「${asset.name}」缺少原始文件，无法导出`);
    renderAssets.push({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      mime: asset.mime,
      size: asset.size,
      duration: asset.duration,
      file: asset.file,
    });
  }

  const clips: RenderClip[] = source.clips.map((clip) => ({
    id: clip.id,
    assetId: clip.assetId,
    kind: clip.kind,
    trimStart: clip.trimStart,
    trimEnd: clip.trimEnd,
    volume: clip.volume,
  }));

  const subtitles: RenderSubtitle[] = source.subtitles
    .filter((cue) => cue.text.trim().length > 0 && cue.end > cue.start)
    .map((cue) => ({
      id: cue.id,
      text: cue.text,
      start: Math.max(0, Math.min(cue.start, duration)),
      end: Math.max(0, Math.min(cue.end, duration)),
      fontSize: cue.fontSize,
      color: cue.color,
      position: cue.position,
    }))
    .filter((cue) => cue.end - cue.start > 0.02)
    .sort((a, b) => a.start - b.start || a.end - b.end);

  let bgm: RenderBgm | null = null;
  if (source.bgm) {
    const bgmAsset = assetMap.get(source.bgm.assetId);
    if (!bgmAsset || bgmAsset.kind !== 'audio') throw new Error('配乐素材无效，请重新选择背景音乐');
    if (!bgmAsset.file) throw new Error('配乐缺少原始文件，无法导出');
    bgm = { assetId: source.bgm.assetId, volume: source.bgm.volume, loop: source.bgm.loop };
  }

  return {
    projectId: source.projectId,
    projectName: source.projectName,
    aspectRatio: source.aspectRatio,
    quality,
    width,
    height,
    fps: EXPORT_FPS,
    duration,
    assets: renderAssets,
    clips,
    subtitles,
    bgm,
  };
}