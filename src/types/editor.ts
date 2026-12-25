export type AspectRatio = '9:16' | '16:9' | '1:1';
export type ExportQuality = '480p' | '720p';
export type MediaKind = 'video' | 'image' | 'audio';
export type VisualKind = 'video' | 'image';

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  name: string;
  mime: string;
  size: number;
  /** 视频/音频真实时长（秒）；图片为 0。 */
  duration: number;
  width?: number;
  height?: number;
  /** 持久化的缩略图 data URL，刷新后仍可显示。 */
  thumbnail?: string;
  /** 运行时 object URL，不写入项目快照。 */
  url: string;
  /** 运行时原始文件，不写入项目快照。 */
  file?: File;
}

export type StoredMediaAsset = Omit<MediaAsset, 'url' | 'file'>;

export interface VisualClip {
  id: string;
  assetId: string;
  kind: VisualKind;
  name: string;
  /** 源素材入点（秒）；图片固定为 0。 */
  trimStart: number;
  /** 源素材出点（秒）；图片表示显示时长。 */
  trimEnd: number;
  /** 原声音量倍率，0–2。 */
  volume: number;
}

export type SubtitlePosition = 'top' | 'middle' | 'bottom';

export interface SubtitleCue {
  id: string;
  text: string;
  start: number;
  end: number;
  /** 以设计宽度为基准的像素字号。 */
  fontSize: number;
  color: string;
  position: SubtitlePosition;
}

export interface BgmConfig {
  assetId: string;
  /** 0–1。 */
  volume: number;
  loop: boolean;
}

export type InspectorTab = 'clip' | 'subtitle' | 'bgm';
export type MobilePanel = 'media' | 'clip' | 'subtitle' | 'bgm';

export interface ProjectSnapshot {
  schemaVersion: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspectRatio: AspectRatio;
  exportQuality: ExportQuality;
  assets: StoredMediaAsset[];
  clips: VisualClip[];
  subtitles: SubtitleCue[];
  bgm: BgmConfig | null;
}

export interface TimelineActionResult {
  ok: boolean;
  message?: string;
}

export interface ClipSpan {
  clip: VisualClip;
  index: number;
  /** 片段在时间轴上的起点（秒）。 */
  start: number;
  /** 片段在时间轴上的终点（秒）。 */
  end: number;
  duration: number;
}