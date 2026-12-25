import {
  AI_ORDER_LABEL,
  AI_STYLE_MAP,
  AI_SUBTITLE_LABEL,
} from './catalog';
import {
  MAX_AI_SHOTS,
  MAX_AI_TARGET,
  MIN_AI_SHOT,
  MIN_AI_TARGET,
  sanitizeAiEditPlan,
} from './planUtils';
import type {
  AiEditContext,
  AiEditPlan,
  AiEditProvider,
  AiEditRequest,
  AiPlanShot,
  AiPlanSubtitle,
  AiVisualAssetContext,
} from './types';
import { clamp } from '../lib/format';

const SHOT_FACTORS = [1, 0.88, 1.1, 0.94, 1.04, 0.84];
const MAX_PLAN_SUBTITLE_CHARS = 32;

interface RawShot {
  asset: AiVisualAssetContext;
  duration: number;
  useIndex: number;
}

function trimChars(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length > max ? `${chars.slice(0, Math.max(1, max - 1)).join('')}…` : chars.join('');
}

function sortKey(asset: AiVisualAssetContext): number {
  // 图片没有固有播放时长，排序时按 3 秒参考，仅影响“短/长素材”排序。
  return asset.kind === 'video' ? asset.duration : 3;
}

function orderAssets(assets: AiVisualAssetContext[], ordering: AiEditRequest['shotOrdering']): AiVisualAssetContext[] {
  const indexed = assets.map((asset, index) => ({ asset, index }));
  if (ordering === 'reverse') {
    return indexed
      .slice()
      .reverse()
      .map((item) => item.asset);
  }
  if (ordering === 'shortFirst') {
    return indexed
      .sort((a, b) => sortKey(a.asset) - sortKey(b.asset) || a.index - b.index)
      .map((item) => item.asset);
  }
  if (ordering === 'longShort') {
    const sorted = indexed.slice().sort((a, b) => sortKey(a.asset) - sortKey(b.asset) || a.index - b.index);
    const result: AiVisualAssetContext[] = [];
    let left = 0;
    let right = sorted.length - 1;
    let takeLeft = true;
    while (left <= right) {
      if (takeLeft) result.push(sorted[left++].asset);
      else result.push(sorted[right--].asset);
      takeLeft = !takeLeft;
    }
    return result;
  }
  return assets.slice();
}

/**
 * 本地规则 AI 方案生成器（演示 Provider）。
 *
 * 它只使用可解释的时长与排序规则，不分析画面、不识别语音、不假装调用大模型。
 * 输出仍是 AiEditPlan，用户可在方案编辑器里逐项修改后再应用到时间轴。
 */
export class LocalRulesProvider implements AiEditProvider {
  readonly id = 'local-rules-v1';
  readonly label = '本地规则方案（演示 Provider）';
  readonly engine = 'local-rules' as const;

  async generatePlan(request: AiEditRequest, context: AiEditContext): Promise<AiEditPlan> {
    const visualAssets = context.visualAssets.filter(
      (asset) => asset.kind === 'image' || (Number.isFinite(asset.duration) && asset.duration >= MIN_AI_SHOT),
    );
    if (visualAssets.length === 0) {
      throw new Error('还没有可用的视频或图片素材，请先上传素材再生成方案');
    }
    if (!Number.isFinite(request.targetDuration) || request.targetDuration <= 0) {
      throw new Error('请输入有效的目标时长（3–180 秒）');
    }
    const target = clamp(request.targetDuration, MIN_AI_TARGET, MAX_AI_TARGET);
    const style = AI_STYLE_MAP[request.style] ?? AI_STYLE_MAP.vlog;
    const ordered = orderAssets(visualAssets, request.shotOrdering);
    const topic = trimChars(request.topic, 24) || '我的新视频';

    const desiredShots = clamp(Math.round(target / style.avgShot), 1, MAX_AI_SHOTS);
    const raw: RawShot[] = [];
    let nextAssetIndex = 0;

    const appendShot = (requestedDuration?: number): boolean => {
      if (raw.length >= MAX_AI_SHOTS) return false;
      const asset = ordered[nextAssetIndex % ordered.length];
      nextAssetIndex += 1;
      const useIndex = raw.filter((item) => item.asset.id === asset.id).length;
      const factor = SHOT_FACTORS[raw.length % SHOT_FACTORS.length];
      let duration = requestedDuration ?? style.avgShot * factor;
      if (asset.kind === 'video') {
        duration = Math.min(duration, asset.duration);
        if (duration < MIN_AI_SHOT) return false;
      }
      raw.push({ asset, duration: Math.max(MIN_AI_SHOT, duration), useIndex });
      return true;
    };

    for (let i = 0; i < desiredShots; i += 1) appendShot();

    let rawTotal = raw.reduce((sum, shot) => sum + shot.duration, 0);
    let guard = 0;
    while (rawTotal < target - 0.05 && raw.length < MAX_AI_SHOTS && guard < MAX_AI_SHOTS * 2) {
      guard += 1;
      const remaining = target - rawTotal;
      const factor = SHOT_FACTORS[raw.length % SHOT_FACTORS.length];
      const want = remaining < style.maxShot ? Math.max(MIN_AI_SHOT, remaining) : style.avgShot * factor;
      const before = raw.length;
      if (!appendShot(want) || raw.length === before) break;
      rawTotal = raw.reduce((sum, shot) => sum + shot.duration, 0);
    }

    // 若超出目标时长，按比例缩短所有镜头，让总时长贴近目标。
    let durations = raw.map((shot) => shot.duration);
    const plannedTotal = durations.reduce((sum, value) => sum + value, 0);
    if (plannedTotal > target + 0.01) {
      const scale = target / plannedTotal;
      durations = durations.map((value) => Math.max(MIN_AI_SHOT, value * scale));
      const clampedTotal = durations.reduce((sum, value) => sum + value, 0);
      if (clampedTotal > target) {
        // 缩短最后一个仍高于下限的镜头，尽量精确贴近目标
        const excess = clampedTotal - target;
        for (let i = durations.length - 1; i >= 0 && excess > 1e-6; i -= 1) {
          const room = durations[i] - MIN_AI_SHOT;
          if (room > 0) {
            const cut = Math.min(room, excess);
            durations[i] -= cut;
          }
        }
      }
    }

    const usedAssetIds = new Set<string>();
    const shots: AiPlanShot[] = raw.map((item, index) => {
      const asset = item.asset;
      let duration = durations[index];
      if (asset.kind === 'video') duration = Math.min(duration, asset.duration);
      duration = Math.max(MIN_AI_SHOT, duration);

      let trimStart = 0;
      let trimEnd = Math.round(duration * 1000) / 1000;
      if (asset.kind === 'video') {
        const available = Math.max(0, asset.duration - duration);
        if (item.useIndex === 0) {
          trimStart = 0;
        } else {
          const ratio = (item.useIndex * 0.37) % 1 || 0.37;
          trimStart = Math.round(available * ratio * 100) / 100;
        }
        trimStart = clamp(trimStart, 0, Math.max(0, asset.duration - MIN_AI_SHOT));
        trimEnd = Math.min(asset.duration, trimStart + duration);
        if (trimEnd - trimStart < MIN_AI_SHOT) {
          trimStart = Math.max(0, trimEnd - MIN_AI_SHOT);
        }
      }
      trimStart = Math.round(trimStart * 1000) / 1000;
      trimEnd = Math.round(trimEnd * 1000) / 1000;

      const reused = item.useIndex > 0;
      usedAssetIds.add(asset.id);
      const orderLabel = AI_ORDER_LABEL[request.shotOrdering];
      const reason =
        asset.kind === 'video'
          ? `按「${orderLabel}」选用${reused ? `（第 ${item.useIndex + 1} 次使用）` : ''}；取原片 ${trimStart.toFixed(1)}–${trimEnd.toFixed(1)} 秒`
          : `按「${orderLabel}」选用${reused ? `（第 ${item.useIndex + 1} 次使用）` : ''}；图片显示 ${(trimEnd - trimStart).toFixed(1)} 秒`;

      return {
        id: `shot_${index + 1}`,
        assetId: asset.id,
        assetName: asset.name,
        kind: asset.kind,
        trimStart,
        trimEnd,
        enabled: true,
        reason,
      };
    });

    const totalDuration = shots.reduce((sum, shot) => sum + (shot.trimEnd - shot.trimStart), 0);

    // ---------- 字幕（规则草稿，不是语音识别） ----------
    const subtitles: AiPlanSubtitle[] = [];
    if (request.subtitleMode === 'title') {
      const titleEnd = Math.min(totalDuration, Math.max(1.2, Math.min(3, totalDuration * 0.3)));
      if (titleEnd >= 0.5) {
        subtitles.push({ id: 'aisub_title', text: topic, start: 0, end: Math.round(titleEnd * 100) / 100 });
      }
      if (totalDuration >= 4.5) {
        const endTextStart = Math.max(titleEnd + 0.3, totalDuration - Math.min(2, totalDuration * 0.2));
        if (totalDuration - endTextStart >= 0.5) {
          subtitles.push({
            id: 'aisub_end',
            text: '感谢观看',
            start: Math.round(endTextStart * 100) / 100,
            end: Math.round(totalDuration * 100) / 100,
          });
        }
      }
    } else if (request.subtitleMode === 'perShot') {
      let cursor = 0;
      shots.forEach((shot, index) => {
        const duration = shot.trimEnd - shot.trimStart;
        const margin = Math.min(0.15, duration * 0.1);
        const start = cursor + margin;
        const end = cursor + duration - margin;
        if (end - start >= 0.35 && duration >= 0.8) {
          subtitles.push({
            id: `aisub_shot_${index + 1}`,
            text: trimChars(`${topic} · ${String(index + 1).padStart(2, '0')}`, MAX_PLAN_SUBTITLE_CHARS),
            start: Math.round(start * 100) / 100,
            end: Math.round(end * 100) / 100,
          });
        }
        cursor += duration;
      });
    }

    // ---------- 配乐 ----------
    const selectedBgm = request.bgmAssetId
      ? context.audioAssets.find((asset) => asset.id === request.bgmAssetId)
      : undefined;
    const bgm = selectedBgm
      ? {
          assetId: selectedBgm.id,
          volume: clamp(Number.isFinite(request.bgmVolume) ? request.bgmVolume : style.suggestedBgmVolume, 0, 1),
          loop: true,
        }
      : null;

    const shotCount = shots.length;
    const targetText = target.toFixed(1).replace(/\.0$/, '');
    const actualText = totalDuration.toFixed(1).replace(/\.0$/, '');
    const title = `${topic} · ${style.label}方案`;
    const summary =
      shotCount > 0
        ? `围绕「${topic}」规划 ${shotCount} 个镜头，预计成片 ${actualText} 秒（目标 ${targetText} 秒），风格为「${style.label}」。`
        : `围绕「${topic}」的剪辑方案。`;

    const notes: string[] = [];
    notes.push(
      totalDuration < target - 0.15
        ? `现有素材与镜头数量上限只能规划到约 ${actualText} 秒；可继续添加素材后重新生成，或在下方延长镜头。`
        : `成片预计 ${actualText} 秒，目标 ${targetText} 秒（允许四舍五入误差）。`,
    );
    if (request.shotOrdering !== 'upload') {
      notes.push(`镜头顺序采用「${AI_ORDER_LABEL[request.shotOrdering]}」，只依据素材时长与顺序，不分析画面内容。`);
    }
    if (usedAssetIds.size < visualAssets.length) {
      notes.push(`本方案实际用到 ${usedAssetIds.size} 个素材（共 ${visualAssets.length} 个）；目标时长较短时不会强行塞入全部素材。`);
    }
    if (subtitles.length > 0) {
      notes.push(
        `字幕采用「${AI_SUBTITLE_LABEL[request.subtitleMode]}」，文案由主题与镜头序号按规则生成，不是语音识别结果；应用前可逐条修改或删除。`,
      );
    } else {
      notes.push('本方案未生成字幕，可在应用后手动添加。');
    }
    if (bgm) {
      notes.push(`配乐使用已上传的「${selectedBgm?.name}」，建议音量 ${Math.round(bgm.volume * 100)}%，自动循环到成片结束。`);
    } else {
      notes.push('未选择背景音乐；可在素材库上传音乐后重新生成，或应用后在「配乐」面板添加。');
    }
    notes.push('本方案由本地规则 Provider 生成，没有调用大模型、没有上传素材，也不包含画面理解或语音识别。');

    return sanitizeAiEditPlan(
      {
        title,
        summary,
        aspectRatio: context.aspectRatio,
        targetDuration: target,
        shots,
        subtitles,
        bgm,
        notes,
      },
      context,
      {
        providerId: this.id,
        providerLabel: this.label,
        engine: this.engine,
        fallbackAspectRatio: context.aspectRatio,
        targetDuration: target,
      },
    );
  }
}

export const localRulesProvider = new LocalRulesProvider();