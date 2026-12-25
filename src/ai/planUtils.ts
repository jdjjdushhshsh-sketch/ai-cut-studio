import type { AspectRatio } from '../types/editor';
import { clamp } from '../lib/format';
import { createId } from '../lib/id';
import { ASPECT_RATIOS } from '../lib/timeline';
import type {
  AiEditContext,
  AiEditPlan,
  AiPlanBgm,
  AiPlanShot,
  AiPlanSubtitle,
  AiProviderEngine,
} from './types';

export const MIN_AI_SHOT = 0.3;
export const MAX_AI_SHOTS = 30;
export const MAX_AI_TARGET = 180;
export const MIN_AI_TARGET = 3;

export interface PlanMeta {
  providerId: string;
  providerLabel: string;
  engine: AiProviderEngine;
  fallbackAspectRatio: AspectRatio;
  targetDuration: number;
}

export function computePlanDuration(plan: Pick<AiEditPlan, 'shots'>): number {
  return Math.round(
    plan.shots
      .filter((shot) => shot.enabled)
      .reduce((sum, shot) => sum + Math.max(0, shot.trimEnd - shot.trimStart), 0) * 1000,
  ) / 1000;
}

export interface PlanShotTimeline extends AiPlanShot {
  timelineStart: number;
  timelineEnd: number;
  duration: number;
}

/** 仅包含已启用镜头，附带它们在成片时间轴上的位置。 */
export function getPlanTimeline(plan: Pick<AiEditPlan, 'shots'>): PlanShotTimeline[] {
  let cursor = 0;
  const result: PlanShotTimeline[] = [];
  for (const shot of plan.shots) {
    if (!shot.enabled) continue;
    const duration = Math.max(0, shot.trimEnd - shot.trimStart);
    if (duration <= 0) continue;
    result.push({
      ...shot,
      timelineStart: Math.round(cursor * 1000) / 1000,
      timelineEnd: Math.round((cursor + duration) * 1000) / 1000,
      duration,
    });
    cursor += duration;
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : NaN;
}

/**
 * 运行时校验并规范化任意 Provider 返回的方案：
 * - 所有素材引用必须存在于当前项目；
 * - 视频入出点不能越界，每段至少 0.3 秒；
 * - 字幕与配乐时长按最终方案时长裁剪；
 * - 保留 enabled 标记，便于方案编辑器继续编辑。
 */
export function sanitizeAiEditPlan(raw: unknown, context: AiEditContext, meta: PlanMeta): AiEditPlan {
  if (!isRecord(raw)) throw new Error('AI 服务返回的方案格式无效');
  const rawShots = Array.isArray(raw.shots) ? raw.shots : [];
  if (rawShots.length === 0) throw new Error('方案里没有可用的镜头');

  const visualMap = new Map(context.visualAssets.map((asset) => [asset.id, asset]));
  const audioMap = new Map(context.audioAssets.map((asset) => [asset.id, asset]));
  const shots: AiPlanShot[] = [];
  const usedShotIds = new Set<string>();

  for (let index = 0; index < rawShots.length; index += 1) {
    const item = rawShots[index];
    if (!isRecord(item)) throw new Error(`第 ${index + 1} 个镜头格式无效`);
    const assetId = asString(item.assetId);
    const asset = visualMap.get(assetId);
    if (!asset) throw new Error(`方案引用了不存在的素材：${assetId || '（空）'}`);

    const rawStart = Number.isFinite(asNumber(item.trimStart)) ? asNumber(item.trimStart) : 0;
    const rawEnd = asNumber(item.trimEnd);
    if (!Number.isFinite(rawEnd)) throw new Error(`第 ${index + 1} 个镜头缺少有效的结束时间`);

    let trimStart: number;
    let trimEnd: number;
    if (asset.kind === 'video') {
      const sourceDuration = Math.max(MIN_AI_SHOT, asset.duration);
      trimStart = clamp(rawStart, 0, Math.max(0, sourceDuration - MIN_AI_SHOT));
      trimEnd = clamp(rawEnd, 0, sourceDuration);
      if (trimEnd - trimStart < MIN_AI_SHOT) {
        if (rawEnd <= trimStart + 1e-6) throw new Error(`第 ${index + 1} 个镜头的入出点无效`);
        trimStart = Math.max(0, trimEnd - MIN_AI_SHOT);
        if (trimEnd - trimStart < MIN_AI_SHOT) throw new Error(`「${asset.name}」过短，无法生成镜头`);
      }
    } else {
      if (rawEnd <= 0) throw new Error(`第 ${index + 1} 个图片镜头时长无效`);
      trimStart = 0;
      trimEnd = clamp(rawEnd, MIN_AI_SHOT, 3600);
    }

    let id = asString(item.id);
    if (!id || usedShotIds.has(id)) id = createId('shot');
    usedShotIds.add(id);

    shots.push({
      id,
      assetId,
      assetName: asset.name,
      kind: asset.kind,
      trimStart: Math.round(trimStart * 1000) / 1000,
      trimEnd: Math.round(trimEnd * 1000) / 1000,
      enabled: item.enabled !== false,
      reason: asString(item.reason, '方案镜头').slice(0, 240),
    });
  }

  if (shots.length > MAX_AI_SHOTS * 2) {
    throw new Error(`方案镜头过多（超过 ${MAX_AI_SHOTS * 2} 个），已拒绝应用`);
  }

  const totalDuration = computePlanDuration({ shots });
  if (totalDuration < MIN_AI_SHOT) throw new Error('方案中没有已启用的有效镜头');

  const rawSubtitles = Array.isArray(raw.subtitles) ? raw.subtitles : [];
  const subtitles: AiPlanSubtitle[] = [];
  for (const item of rawSubtitles) {
    if (!isRecord(item)) continue;
    const text = asString(item.text).trim().slice(0, 200);
    if (!text) continue;
    const start = clamp(asNumber(item.start), 0, totalDuration);
    const end = clamp(asNumber(item.end), 0, totalDuration);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.2) continue;
    subtitles.push({
      id: createId('aisub'),
      text,
      start: Math.round(start * 100) / 100,
      end: Math.round(end * 100) / 100,
    });
  }
  subtitles.sort((a, b) => a.start - b.start);

  let bgm: AiPlanBgm | null = null;
  if (isRecord(raw.bgm)) {
    const assetId = asString(raw.bgm.assetId);
    if (!audioMap.has(assetId)) throw new Error('方案引用了不存在的配乐素材');
    bgm = {
      assetId,
      volume: clamp(asNumber(raw.bgm.volume), 0, 1),
      loop: raw.bgm.loop !== false,
    };
    if (!Number.isFinite(asNumber(raw.bgm.volume))) bgm.volume = 0.25;
  }

  const rawAspect = asString(raw.aspectRatio) as AspectRatio;
  const aspectRatio = ASPECT_RATIOS.includes(rawAspect) ? rawAspect : meta.fallbackAspectRatio;
  const rawTarget = asNumber(raw.targetDuration);
  const targetDuration = Number.isFinite(rawTarget) && rawTarget > 0 ? clamp(rawTarget, MIN_AI_TARGET, MAX_AI_TARGET) : meta.targetDuration;

  const notes = (Array.isArray(raw.notes) ? raw.notes : [])
    .filter((note): note is string => typeof note === 'string' && note.trim().length > 0)
    .slice(0, 12)
    .map((note) => note.slice(0, 280));

  const title = asString(raw.title).trim().slice(0, 80) || 'AI 剪辑方案';
  const summary =
    asString(raw.summary).trim().slice(0, 320) ||
    `共 ${shots.filter((shot) => shot.enabled).length} 个镜头，预计 ${totalDuration.toFixed(1)} 秒。`;

  return {
    id: asString(raw.id) || createId('plan'),
    title,
    summary,
    providerId: meta.providerId,
    providerLabel: meta.providerLabel,
    engine: meta.engine,
    createdAt: Date.now(),
    aspectRatio,
    targetDuration,
    shots,
    subtitles,
    bgm,
    notes,
  };
}