import type { AspectRatio, ExportQuality, SubtitlePosition } from '../types/editor';

export type RenderPhase =
  | 'preparing'
  | 'loading-engine'
  | 'writing-media'
  | 'probing'
  | 'rendering'
  | 'finalizing'
  | 'done';

export interface RenderProgress {
  phase: RenderPhase;
  /** 0–1 */
  progress: number;
  detail?: string;
}

export interface RenderCallbacks {
  onProgress?: (progress: RenderProgress) => void;
  onLog?: (line: string) => void;
}

export interface RenderAsset {
  id: string;
  kind: 'video' | 'image' | 'audio';
  name: string;
  mime: string;
  size: number;
  duration: number;
  file: Blob;
}

export interface RenderClip {
  id: string;
  assetId: string;
  kind: 'video' | 'image';
  trimStart: number;
  trimEnd: number;
  volume: number;
}

export interface RenderSubtitle {
  id: string;
  text: string;
  start: number;
  end: number;
  fontSize: number;
  color: string;
  position: SubtitlePosition;
}

export interface RenderBgm {
  assetId: string;
  volume: number;
  loop: boolean;
}

export interface RenderJob {
  projectId: string;
  projectName: string;
  aspectRatio: AspectRatio;
  quality: ExportQuality;
  width: number;
  height: number;
  fps: number;
  duration: number;
  assets: RenderAsset[];
  clips: RenderClip[];
  subtitles: RenderSubtitle[];
  bgm: RenderBgm | null;
}

export interface SubtitleImageFile {
  id: string;
  fileName: string;
  start: number;
  end: number;
  bytes: Uint8Array;
}

export interface FfmpegCommandOptions {
  assetFileNames: Record<string, string>;
  /** 视频素材是否含音轨；未提供的视频按“无音轨”处理（补静音）。 */
  audioPresence: Record<string, boolean>;
  subtitleFiles: Array<{ id: string; fileName: string; start: number; end: number }>;
  outputName?: string;
}

export interface FfmpegCommand {
  args: string[];
  outputName: string;
  inputCount: number;
  filterCount: number;
}

export type RenderBackendId = 'browser-ffmpeg';

/**
 * 渲染后端契约。未来接入服务器渲染时，只需实现同一接口并把 RenderJob
 * 上传到服务端，编辑器与 UI 不需要改动数据结构。协议见 docs/RENDER_SERVER_API.md。
 */
export interface RenderBackend {
  readonly id: RenderBackendId;
  readonly label: string;
  render: (job: RenderJob, callbacks?: RenderCallbacks) => Promise<Blob>;
  cancel: () => void;
  dispose: () => void;
}

export class RenderCancelledError extends Error {
  constructor() {
    super('已取消导出');
    this.name = 'RenderCancelledError';
  }
}