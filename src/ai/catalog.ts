import type { AiShotOrdering, AiStyleId, AiSubtitleMode } from './types';

export interface AiStyleConfig {
  id: AiStyleId;
  label: string;
  tagline: string;
  description: string;
  /** 规划用的平均镜头长度（秒）。 */
  avgShot: number;
  minShot: number;
  maxShot: number;
  suggestedBgmVolume: number;
  subtitleSuffix: string;
}

export const AI_STYLE_OPTIONS: AiStyleConfig[] = [
  {
    id: 'vlog',
    label: '生活 Vlog',
    tagline: '自然 · 舒展',
    description: '镜头 2.5–4.5 秒，节奏自然，保留呼吸感',
    avgShot: 3.2,
    minShot: 1.2,
    maxShot: 4.8,
    suggestedBgmVolume: 0.22,
    subtitleSuffix: 'Vlog',
  },
  {
    id: 'beat',
    label: '节奏卡点',
    tagline: '快切 · 高能',
    description: '镜头 1–2.2 秒，短镜头快速切换',
    avgShot: 1.6,
    minShot: 0.8,
    maxShot: 2.4,
    suggestedBgmVolume: 0.3,
    subtitleSuffix: '快剪',
  },
  {
    id: 'cinematic',
    label: '电影感',
    tagline: '长镜 · 留白',
    description: '镜头 3.5–6 秒，更少切换、更有氛围',
    avgShot: 4.5,
    minShot: 2,
    maxShot: 6.5,
    suggestedBgmVolume: 0.24,
    subtitleSuffix: '电影感',
  },
  {
    id: 'knowledge',
    label: '知识口播',
    tagline: '清晰 · 稳健',
    description: '镜头 3–5.5 秒，给信息留出阅读时间',
    avgShot: 4.0,
    minShot: 1.8,
    maxShot: 6,
    suggestedBgmVolume: 0.12,
    subtitleSuffix: '讲解',
  },
  {
    id: 'product',
    label: '产品展示',
    tagline: '利落 · 聚焦',
    description: '镜头 1.8–3.2 秒，突出主体与细节',
    avgShot: 2.4,
    minShot: 1.2,
    maxShot: 3.8,
    suggestedBgmVolume: 0.25,
    subtitleSuffix: '产品',
  },
];

export const AI_STYLE_MAP: Record<AiStyleId, AiStyleConfig> = Object.fromEntries(
  AI_STYLE_OPTIONS.map((config) => [config.id, config]),
) as Record<AiStyleId, AiStyleConfig>;

export const AI_ORDER_OPTIONS: { id: AiShotOrdering; label: string; description: string }[] = [
  { id: 'upload', label: '保持上传顺序', description: '按素材上传先后依次选用，不分析画面内容' },
  { id: 'shortFirst', label: '短素材优先', description: '时长较短的素材排在前面' },
  { id: 'longShort', label: '长短镜头交替', description: '短素材与长素材交错出现' },
  { id: 'reverse', label: '倒序编排', description: '把上传顺序倒过来使用' },
];

export const AI_ORDER_LABEL: Record<AiShotOrdering, string> = Object.fromEntries(
  AI_ORDER_OPTIONS.map((item) => [item.id, item.label]),
) as Record<AiShotOrdering, string>;

export const AI_SUBTITLE_OPTIONS: { id: AiSubtitleMode; label: string; description: string }[] = [
  { id: 'title', label: '开场标题 + 结尾落款', description: '根据主题生成开场标题和“感谢观看”，可逐条修改' },
  { id: 'perShot', label: '逐镜头主题字幕', description: '每个镜头生成一条“主题 · 镜头序号”文案，不是语音识别' },
  { id: 'none', label: '不加字幕', description: '只编排画面与配乐，之后可手动添加字幕' },
];

export const AI_SUBTITLE_LABEL: Record<AiSubtitleMode, string> = Object.fromEntries(
  AI_SUBTITLE_OPTIONS.map((item) => [item.id, item.label]),
) as Record<AiSubtitleMode, string>;

export const AI_TOPIC_PLACEHOLDERS = [
  '周末露营的一整天',
  '新品咖啡杯开箱',
  '三分钟学会手机运镜',
  '城市夜晚散步',
  '我的春日旅行 Vlog',
];