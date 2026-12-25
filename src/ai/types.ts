export type AiStyleId = 'vlog' | 'beat' | 'cinematic' | 'knowledge' | 'product';
export type AiShotOrdering = 'upload' | 'shortFirst' | 'longShort' | 'reverse';
export type AiSubtitleMode = 'none' | 'title' | 'perShot';

export interface AiEditRequest {
  topic: string;
  /** 目标成片时长（秒）。 */
  targetDuration: number;
  style: AiStyleId;
  shotOrdering: AiShotOrdering;
  subtitleMode: AiSubtitleMode;
  bgmAssetId: string | null;
  /** 0–1，方案应用后的背景音乐音量。 */
  bgmVolume: number;
}

export interface AiVisualAssetContext {
  id: string;
  name: string;
  kind: 'video' | 'image';
  /** 视频为真实时长；图片为 0。 */
  duration: number;
}

export interface AiAudioAssetContext {
  id: string;
  name: string;
  duration: number;
}

export interface AiEditContext {
  aspectRatio: '9:16' | '16:9' | '1:1';
  visualAssets: AiVisualAssetContext[];
  audioAssets: AiAudioAssetContext[];
}

export interface AiPlanShot {
  id: string;
  assetId: string;
  assetName: string;
  kind: 'video' | 'image';
  /** 源素材入点（秒）；图片恒为 0。 */
  trimStart: number;
  /** 源素材出点（秒）；图片表示显示时长。 */
  trimEnd: number;
  enabled: boolean;
  reason: string;
}

export interface AiPlanSubtitle {
  id: string;
  text: string;
  start: number;
  end: number;
}

export interface AiPlanBgm {
  assetId: string;
  volume: number;
  loop: boolean;
}

export type AiProviderEngine = 'local-rules' | 'remote-ai';

export interface AiEditPlan {
  id: string;
  title: string;
  summary: string;
  providerId: string;
  providerLabel: string;
  engine: AiProviderEngine;
  createdAt: number;
  aspectRatio: '9:16' | '16:9' | '1:1';
  targetDuration: number;
  shots: AiPlanShot[];
  subtitles: AiPlanSubtitle[];
  bgm: AiPlanBgm | null;
  notes: string[];
}

/** 可替换的 AI 剪辑方案 Provider 接口。 */
export interface AiEditProvider {
  readonly id: string;
  readonly label: string;
  readonly engine: AiProviderEngine;
  generatePlan: (request: AiEditRequest, context: AiEditContext) => Promise<AiEditPlan>;
}