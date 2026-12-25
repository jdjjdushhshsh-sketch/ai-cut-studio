import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Captions,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Film,
  Image as ImageIcon,
  Info,
  Loader2,
  Music2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AiEditContext,
  AiEditPlan,
  AiEditRequest,
  AiPlanShot,
  AiPlanSubtitle,
  AiShotOrdering,
  AiStyleId,
  AiSubtitleMode,
} from '../ai';
import {
  AI_ORDER_LABEL,
  AI_ORDER_OPTIONS,
  AI_STYLE_MAP,
  AI_STYLE_OPTIONS,
  AI_SUBTITLE_OPTIONS,
  AI_TOPIC_PLACEHOLDERS,
  MAX_AI_SHOTS,
  MAX_AI_TARGET,
  MIN_AI_SHOT,
  MIN_AI_TARGET,
  computePlanDuration,
  getPlanTimeline,
  resolveAiProvider,
  sanitizeAiEditPlan,
} from '../ai';
import type { AspectRatio } from '../types/editor';
import { clamp, formatPreciseTime } from '../lib/format';
import { createId } from '../lib/id';
import { ASPECT_RATIO_VALUES, ASPECT_RATIOS, totalDuration } from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';
import { NumericInput } from './NumericInput';

interface AiEditModalProps {
  onClose: () => void;
}

function buildContext(): AiEditContext {
  const state = useEditorStore.getState();
  return {
    aspectRatio: state.aspectRatio,
    visualAssets: state.assets
      .filter((asset) => asset.kind === 'video' || asset.kind === 'image')
      .map((asset) => ({
        id: asset.id,
        name: asset.name,
        kind: asset.kind as 'video' | 'image',
        duration: asset.kind === 'video' ? asset.duration : 0,
      })),
    audioAssets: state.assets
      .filter((asset) => asset.kind === 'audio')
      .map((asset) => ({ id: asset.id, name: asset.name, duration: asset.duration })),
  };
}

function fitPlanSubtitles(subtitles: AiPlanSubtitle[], duration: number): AiPlanSubtitle[] {
  if (duration < 0.2) return [];
  const result: AiPlanSubtitle[] = [];
  for (const cue of subtitles) {
    if (cue.start >= duration) continue;
    let start = clamp(cue.start, 0, duration);
    let end = clamp(cue.end, 0, duration);
    if (end - start < 0.2) {
      end = Math.min(duration, start + 0.2);
      if (end - start < 0.2) start = Math.max(0, end - 0.2);
    }
    if (end - start >= 0.2 - 1e-6) {
      result.push({
        ...cue,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
      });
    }
  }
  return result.sort((a, b) => a.start - b.start);
}

function newPlanSubtitle(plan: AiEditPlan): AiPlanSubtitle | null {
  const duration = computePlanDuration(plan);
  if (duration < 0.2) return null;
  const lastEnd = plan.subtitles.reduce((max, cue) => Math.max(max, cue.end), 0);
  let start = lastEnd <= duration - 0.6 ? lastEnd : Math.max(0, duration - Math.min(3, duration));
  let end = Math.min(duration, start + 3);
  if (end - start < 0.2) {
    start = Math.max(0, duration - 0.2);
    end = duration;
  }
  return {
    id: createId('aisub'),
    text: '新字幕',
    start: Math.round(start * 100) / 100,
    end: Math.round(end * 100) / 100,
  };
}

export function AiEditModal({ onClose }: AiEditModalProps) {
  const provider = useMemo(() => resolveAiProvider(), []);
  const assets = useEditorStore((s) => s.assets);
  const existingClips = useEditorStore((s) => s.clips);
  const existingSubtitles = useEditorStore((s) => s.subtitles);
  const existingBgm = useEditorStore((s) => s.bgm);
  const projectAspect = useEditorStore((s) => s.aspectRatio);

  const visualAssets = useMemo(
    () => assets.filter((asset) => asset.kind === 'video' || asset.kind === 'image'),
    [assets],
  );
  const audioAssets = useMemo(() => assets.filter((asset) => asset.kind === 'audio'), [assets]);
  const assetMap = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
  const estimatedSource = visualAssets.reduce(
    (sum, asset) => sum + (asset.kind === 'video' ? asset.duration : 3),
    0,
  );

  const [stage, setStage] = useState<'form' | 'plan'>('form');
  const [topic, setTopic] = useState('');
  const [targetInput, setTargetInput] = useState(() =>
    estimatedSource > 0 ? String(clamp(Math.round(estimatedSource), 10, 60)) : '30',
  );
  const [style, setStyle] = useState<AiStyleId>('vlog');
  const [ordering, setOrdering] = useState<AiShotOrdering>('upload');
  const [subtitleMode, setSubtitleMode] = useState<AiSubtitleMode>('title');
  const [bgmAssetId, setBgmAssetId] = useState<string | null>(() =>
    existingBgm && audioAssets.some((asset) => asset.id === existingBgm.assetId) ? existingBgm.assetId : null,
  );
  const [bgmVolume, setBgmVolume] = useState<number>(() => existingBgm?.volume ?? AI_STYLE_MAP.vlog.suggestedBgmVolume);
  const volumeTouchedRef = useRef(Boolean(existingBgm));

  const [plan, setPlan] = useState<AiEditPlan | null>(null);
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  const busy = generating || applying;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const selectedStyle = AI_STYLE_MAP[style];

  const handleStyleSelect = (next: AiStyleId) => {
    setStyle(next);
    if (!volumeTouchedRef.current) setBgmVolume(AI_STYLE_MAP[next].suggestedBgmVolume);
  };

  const handleGenerate = async () => {
    setError(null);
    setApplyError(null);
    const cleanTopic = topic.trim();
    if (!cleanTopic) {
      setError('请先填写视频主题，例如「周末露营的一整天」。');
      return;
    }
    if (visualAssets.length === 0) {
      setError('还没有可用的视频或图片素材，请先关闭窗口上传素材。');
      return;
    }
    const target = Number(targetInput);
    if (!Number.isFinite(target) || target < MIN_AI_TARGET || target > MAX_AI_TARGET) {
      setError(`目标时长需要在 ${MIN_AI_TARGET}–${MAX_AI_TARGET} 秒之间。`);
      return;
    }
    const request: AiEditRequest = {
      topic: cleanTopic,
      targetDuration: target,
      style,
      shotOrdering: ordering,
      subtitleMode,
      bgmAssetId: bgmAssetId && audioAssets.some((asset) => asset.id === bgmAssetId) ? bgmAssetId : null,
      bgmVolume: bgmAssetId ? bgmVolume : 0,
    };
    setGenerating(true);
    try {
      const nextPlan = await provider.generatePlan(request, buildContext());
      if (!nextPlan.shots.some((shot) => shot.enabled)) throw new Error('方案没有生成可用的镜头，请调整目标时长后重试');
      setPlan(nextPlan);
      setStage('plan');
    } catch (generateError) {
      setError(generateError instanceof Error ? generateError.message : '生成方案失败，请稍后重试');
    } finally {
      setGenerating(false);
    }
  };

  /* ------------------------------ plan editing ------------------------------ */

  const patchPlan = (updater: (current: AiEditPlan) => AiEditPlan) => {
    setPlan((current) => (current ? updater(current) : current));
    setApplyError(null);
  };

  const updateShot = (shotId: string, patch: Partial<AiPlanShot>) => {
    patchPlan((current) => ({
      ...current,
      shots: current.shots.map((shot) => (shot.id === shotId ? { ...shot, ...patch } : shot)),
    }));
  };

  const moveShot = (index: number, delta: number) => {
    patchPlan((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.shots.length) return current;
      const shots = current.shots.slice();
      const [moved] = shots.splice(index, 1);
      shots.splice(target, 0, moved);
      return { ...current, shots };
    });
  };

  const removeShot = (shotId: string) => {
    patchPlan((current) => ({ ...current, shots: current.shots.filter((shot) => shot.id !== shotId) }));
  };

  const updateSubtitle = (cueId: string, patch: Partial<AiPlanSubtitle>) => {
    patchPlan((current) => ({
      ...current,
      subtitles: current.subtitles
        .map((cue) => (cue.id === cueId ? { ...cue, ...patch } : cue))
        .sort((a, b) => a.start - b.start),
    }));
  };

  const removeSubtitle = (cueId: string) => {
    patchPlan((current) => ({ ...current, subtitles: current.subtitles.filter((cue) => cue.id !== cueId) }));
  };

  const addSubtitle = () => {
    patchPlan((current) => {
      const cue = newPlanSubtitle(current);
      if (!cue) return current;
      return { ...current, subtitles: [...current.subtitles, cue].sort((a, b) => a.start - b.start) };
    });
  };

  const fitSubtitles = () => {
    patchPlan((current) => ({
      ...current,
      subtitles: fitPlanSubtitles(current.subtitles, computePlanDuration(current)),
    }));
  };

  const handleApply = () => {
    if (!plan || applying) return;
    setApplyError(null);
    const context = buildContext();
    const duration = computePlanDuration(plan);
    if (duration < MIN_AI_SHOT) {
      setApplyError('没有启用的镜头，请至少启用一个镜头后再应用。');
      return;
    }
    let sanitized: AiEditPlan;
    try {
      sanitized = sanitizeAiEditPlan(plan, context, {
        providerId: plan.providerId,
        providerLabel: plan.providerLabel,
        engine: plan.engine,
        fallbackAspectRatio: projectAspect,
        targetDuration: plan.targetDuration,
      });
    } catch (sanitizeError) {
      setApplyError(sanitizeError instanceof Error ? sanitizeError.message : '方案校验失败，请重新生成');
      return;
    }

    const state = useEditorStore.getState();
    const existingParts: string[] = [];
    if (state.clips.length) existingParts.push(`${state.clips.length} 个画面片段`);
    if (state.subtitles.length) existingParts.push(`${state.subtitles.length} 条字幕`);
    if (state.bgm) existingParts.push('当前配乐');
    if (existingParts.length) {
      const confirmed = window.confirm(
        `应用方案会替换时间轴中的${existingParts.join('、')}，素材库会保留。草稿确定后会直接进入时间轴，继续编辑即可。是否继续？`,
      );
      if (!confirmed) return;
    }

    setApplying(true);
    const result = state.applyAiEditPlan(sanitized);
    setApplying(false);
    if (!result.ok) {
      setApplyError(result.message ?? '应用方案失败');
      return;
    }
    const enabledCount = sanitized.shots.filter((shot) => shot.enabled).length;
    toast(`已应用 AI 方案：${enabledCount} 个镜头、${sanitized.subtitles.length} 条字幕，可继续手动修改`, 'success');
    onClose();
  };

  /* ---------------------------------- render --------------------------------- */

  const planDuration = plan ? computePlanDuration(plan) : 0;
  const enabledShots = plan ? plan.shots.filter((shot) => shot.enabled) : [];
  const disabledAll = stage === 'plan' && enabledShots.length === 0;
  const outOfRangeSubtitles = plan
    ? plan.subtitles.filter((cue) => cue.start >= planDuration || cue.end > planDuration + 0.011).length
    : 0;
  const timelineShots = plan ? getPlanTimeline(plan) : [];

  return (
    <div
      className="fixed inset-0 z-[72] flex items-center justify-center bg-black/80 p-0 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="AI 自动剪辑"
      data-testid="ai-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden border-white/[0.08] bg-ink-850 shadow-2xl sm:h-auto sm:max-h-[92dvh] sm:max-w-3xl sm:rounded-2xl sm:border">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-ember-500 via-fuchsia-500 to-brand-500 text-white shadow-[0_8px_22px_-10px_rgba(219,92,255,0.8)]">
              <Sparkles size={17} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-zinc-100">AI 自动剪辑</h2>
              <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                {provider.engine === 'local-rules'
                  ? '本地规则生成可编辑方案 · 不分析画面、不做语音识别'
                  : '外部 AI 服务生成方案 · 应用前可逐项确认'}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="close-ai"
            onClick={onClose}
            disabled={busy}
            className="icon-btn shrink-0"
            aria-label="关闭 AI 自动剪辑"
          >
            <X size={18} />
          </button>
        </header>

        {/* Step strip */}
        <div className="flex shrink-0 items-center gap-2 border-b border-white/[0.05] bg-black/15 px-4 py-2 text-[10px] sm:px-5">
          {[
            { index: 0, label: '填写剪辑要求' },
            { index: 1, label: '检查并编辑方案' },
            { index: 2, label: '应用到时间轴' },
          ].map((step, index) => {
            const active = stage === 'form' ? step.index === 0 : step.index === 1;
            const done = stage === 'plan' && step.index === 0;
            return (
              <div key={step.label} className="flex items-center gap-2">
                <span
                  className={`flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold ${
                    done
                      ? 'bg-emerald-400/20 text-emerald-300'
                      : active
                        ? 'bg-brand-500 text-white'
                        : 'bg-white/[0.06] text-zinc-600'
                  }`}
                >
                  {done ? <Check size={9} strokeWidth={3} /> : step.index + 1}
                </span>
                <span className={active ? 'font-medium text-zinc-200' : done ? 'text-zinc-400' : 'text-zinc-600'}>
                  {step.label}
                </span>
                {index < 2 && <span className="mx-0.5 h-px w-4 bg-white/10 sm:w-7" />}
              </div>
            );
          })}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {stage === 'form' && (
            <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-3">
                <div className="flex items-center gap-2 text-[11px] leading-5 text-zinc-400">
                  {provider.engine === 'local-rules' ? (
                    <Info size={14} className="shrink-0 text-amber-300/80" />
                  ) : (
                    <Sparkles size={14} className="shrink-0 text-brand-300" />
                  )}
                  <span>
                    {provider.engine === 'local-rules' ? (
                      <>
                        当前 Provider：<span className="font-medium text-zinc-200">{provider.label}</span>。它按目标时长、素材时长和排序规则生成方案，不读取画面内容或语音。
                      </>
                    ) : (
                      <>
                        当前 Provider：<span className="font-medium text-zinc-200">{provider.label}</span>。返回的方案会先校验，再进入可编辑界面。
                      </>
                    )}
                  </span>
                </div>
              </div>

              {visualAssets.length === 0 && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/20 bg-amber-500/[0.08] px-3.5 py-3 text-xs leading-5 text-amber-100/85">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>还没有视频或图片素材。请先关闭窗口，在「素材库」上传至少一个视频或图片，再回来生成方案。</span>
                </div>
              )}

              {/* Topic */}
              <div>
                <label htmlFor="ai-topic-input" className="field-label">
                  视频主题 <span className="text-rose-300/80">*</span>
                </label>
                <input
                  id="ai-topic-input"
                  data-testid="ai-topic"
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  maxLength={60}
                  placeholder="例如：周末露营的一整天"
                  className="field py-2.5 text-sm"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-zinc-600">试试：</span>
                  {AI_TOPIC_PLACEHOLDERS.slice(0, 4).map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setTopic(example)}
                      className="rounded-full border border-white/[0.07] bg-white/[0.025] px-2.5 py-1 text-[10px] text-zinc-400 transition hover:border-brand-400/40 hover:bg-brand-500/10 hover:text-brand-200"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>

              {/* Target duration */}
              <div>
                <span className="field-label">目标时长</span>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-[132px]">
                    <input
                      data-testid="ai-target"
                      aria-label="目标时长（秒）"
                      type="number"
                      inputMode="decimal"
                      min={MIN_AI_TARGET}
                      max={MAX_AI_TARGET}
                      step={1}
                      value={targetInput}
                      onChange={(event) => setTargetInput(event.target.value)}
                      className="field py-2 pr-9 text-sm tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-zinc-500">
                      秒
                    </span>
                  </div>
                  {[15, 30, 60].map((seconds) => (
                    <button
                      key={seconds}
                      type="button"
                      onClick={() => setTargetInput(String(seconds))}
                      className={`h-9 rounded-lg border px-3 text-xs font-medium tabular-nums transition ${
                        Number(targetInput) === seconds
                          ? 'border-brand-400/60 bg-brand-500/15 text-brand-100'
                          : 'border-white/[0.07] bg-white/[0.025] text-zinc-400 hover:border-white/[0.14] hover:text-zinc-200'
                      }`}
                    >
                      {seconds}s
                    </button>
                  ))}
                  {estimatedSource > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTargetInput(String(clamp(Math.round(estimatedSource), MIN_AI_TARGET, MAX_AI_TARGET)))
                      }
                      className="h-9 rounded-lg border border-white/[0.07] bg-white/[0.025] px-3 text-[11px] text-zinc-400 transition hover:border-white/[0.14] hover:text-zinc-200"
                    >
                      按素材估算（约 {Math.round(estimatedSource)} 秒）
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-[10px] text-zinc-600">可设置 {MIN_AI_TARGET}–{MAX_AI_TARGET} 秒。素材不够时会重复使用镜头，并在方案中说明。</p>
              </div>

              {/* Style */}
              <div>
                <span className="field-label">视频风格</span>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {AI_STYLE_OPTIONS.map((option) => {
                    const active = style === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`ai-style-${option.id}`}
                        aria-pressed={active}
                        onClick={() => handleStyleSelect(option.id)}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          active
                            ? 'border-brand-400/60 bg-brand-500/[0.13] shadow-[0_0_0_1px_rgba(124,92,255,0.15)]'
                            : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.15] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className={`text-xs font-semibold ${active ? 'text-white' : 'text-zinc-200'}`}>
                            {option.label}
                          </span>
                          {active && <Check size={12} className="shrink-0 text-brand-300" />}
                        </div>
                        <p className="mt-1 text-[10px] text-zinc-500">{option.tagline}</p>
                        <p className="mt-1.5 text-[9px] leading-3.5 text-zinc-600">{option.description}</p>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[10px] text-zinc-600">
                  当前节奏：平均每镜约 {selectedStyle.avgShot} 秒，建议配乐音量 {Math.round(selectedStyle.suggestedBgmVolume * 100)}%。
                </p>
              </div>

              {/* Shot ordering */}
              <div>
                <span className="field-label">镜头排列要求</span>
                <div className="grid grid-cols-2 gap-2">
                  {AI_ORDER_OPTIONS.map((option) => {
                    const active = ordering === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`ai-order-${option.id}`}
                        aria-pressed={active}
                        onClick={() => setOrdering(option.id)}
                        className={`rounded-xl border px-3 py-2.5 text-left transition ${
                          active
                            ? 'border-brand-400/60 bg-brand-500/[0.12]'
                            : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-medium">
                          <span
                            className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border ${
                              active ? 'border-brand-300 bg-brand-500' : 'border-white/20'
                            }`}
                          >
                            {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                          <span className={active ? 'text-white' : 'text-zinc-200'}>{option.label}</span>
                        </div>
                        <p className="mt-1 pl-5 text-[10px] leading-4 text-zinc-500">{option.description}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Subtitles */}
              <div>
                <span className="field-label">字幕要求</span>
                <div className="space-y-2">
                  {AI_SUBTITLE_OPTIONS.map((option) => {
                    const active = subtitleMode === option.id;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`ai-subtitle-${option.id}`}
                        aria-pressed={active}
                        onClick={() => setSubtitleMode(option.id)}
                        className={`flex w-full items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                          active
                            ? 'border-brand-400/60 bg-brand-500/[0.12]'
                            : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04]'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            active ? 'border-brand-300 bg-brand-500' : 'border-white/20'
                          }`}
                        >
                          {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                        <span className="min-w-0">
                          <span className={`block text-xs font-medium ${active ? 'text-white' : 'text-zinc-200'}`}>
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-[10px] leading-4 text-zinc-500">{option.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* BGM */}
              <div>
                <span className="field-label">背景音乐要求</span>
                {audioAssets.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-3 text-[11px] leading-5 text-zinc-500">
                    素材库里还没有音乐。规则 Provider 不会凭空生成配乐，本方案会先不使用背景音乐；可稍后上传音乐再生成或手动添加。
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <select
                          data-testid="ai-bgm-select"
                          aria-label="选择背景音乐"
                          value={bgmAssetId ?? ''}
                          onChange={(event) => setBgmAssetId(event.target.value || null)}
                          className="field py-2 text-xs"
                        >
                          <option value="">不使用背景音乐</option>
                          {audioAssets.map((asset) => (
                            <option key={asset.id} value={asset.id}>
                              {asset.name}（{asset.duration.toFixed(1)} 秒）
                            </option>
                          ))}
                        </select>
                      </div>
                      {bgmAssetId && (
                        <div className="flex w-full items-center gap-3 sm:w-[210px]">
                          <Music2 size={14} className="shrink-0 text-emerald-300/80" />
                          <input
                            type="range"
                            aria-label="背景音乐音量"
                            data-testid="ai-bgm-volume"
                            min={0}
                            max={1}
                            step={0.01}
                            value={bgmVolume}
                            onChange={(event) => {
                              volumeTouchedRef.current = true;
                              setBgmVolume(Number(event.target.value));
                            }}
                            className="h-1.5 min-w-0 flex-1 cursor-pointer"
                          />
                          <span className="w-8 shrink-0 text-right font-mono text-[11px] tabular-nums text-emerald-200/80">
                            {Math.round(bgmVolume * 100)}%
                          </span>
                        </div>
                      )}
                    </div>
                    <p className="mt-2 text-[10px] leading-4 text-zinc-600">
                      只从已上传的音乐中选择；方案默认循环铺满成片。规则不会判断音乐情绪是否贴合风格。
                    </p>
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  data-testid="ai-error"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/[0.09] px-3.5 py-3 text-xs leading-5 text-rose-100"
                >
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </div>
          )}

          {stage === 'plan' && plan && (
            <div className="space-y-5 px-4 py-4 sm:px-5 sm:py-5" data-testid="ai-plan">
              {/* Plan summary */}
              <div className="rounded-2xl border border-brand-400/25 bg-gradient-to-br from-brand-500/[0.12] via-ink-800 to-ink-850 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="badge bg-gradient-to-r from-ember-500/25 to-brand-500/30 text-amber-100 ring-1 ring-white/10">
                        <Sparkles size={10} />
                        {plan.providerLabel}
                      </span>
                      {plan.engine === 'local-rules' && (
                        <span className="badge bg-amber-500/10 text-amber-200/75">本地规则 · 非大模型分析</span>
                      )}
                    </div>
                    <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-white">{plan.title}</h3>
                    <p className="mt-1.5 text-xs leading-5 text-zinc-400">{plan.summary}</p>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
                    <p className="text-[10px] text-zinc-500">方案时长</p>
                    <p
                      className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                        Math.abs(planDuration - plan.targetDuration) > 0.3 ? 'text-amber-200' : 'text-zinc-100'
                      }`}
                      data-testid="plan-duration"
                    >
                      {formatPreciseTime(planDuration)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
                    <p className="text-[10px] text-zinc-500">目标时长</p>
                    <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zinc-300">
                      {formatPreciseTime(plan.targetDuration)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
                    <p className="text-[10px] text-zinc-500">启用镜头</p>
                    <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zinc-100">
                      {enabledShots.length}
                      <span className="text-xs font-normal text-zinc-600"> / {plan.shots.length}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-black/20 px-3 py-2.5">
                    <p className="text-[10px] text-zinc-500">字幕草稿</p>
                    <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-zinc-100">
                      {plan.subtitles.length}
                      <span className="ml-1 text-[10px] font-normal text-zinc-600">条</span>
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-[10px] text-zinc-500">画面比例</span>
                  <div className="flex items-center gap-1 rounded-lg border border-white/[0.07] bg-black/25 p-0.5">
                    {ASPECT_RATIOS.map((ratio) => {
                      const active = plan.aspectRatio === ratio;
                      return (
                        <button
                          key={ratio}
                          type="button"
                          data-testid={`plan-ratio-${ratio.replace(':', 'x')}`}
                          aria-pressed={active}
                          onClick={() => patchPlan((current) => ({ ...current, aspectRatio: ratio as AspectRatio }))}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                            active ? 'bg-white/[0.12] text-white' : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                          title={ASPECT_RATIO_VALUES[ratio].label}
                        >
                          {ratio}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[10px] text-zinc-600">应用后会同步切换预览与导出比例</span>
                </div>
              </div>

              {/* Notes */}
              <div className="rounded-xl border border-amber-400/15 bg-amber-500/[0.055] p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-100/90">
                  <Info size={14} />
                  生成说明
                </p>
                <ul className="mt-2 space-y-1.5">
                  {plan.notes.map((note, index) => (
                    <li key={index} className="flex gap-1.5 text-[11px] leading-5 text-amber-50/60">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-amber-300/50" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {disabledAll && (
                <div className="flex items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/[0.09] px-3.5 py-3 text-xs text-rose-100">
                  <AlertTriangle size={15} />
                  所有镜头都已停用。请至少重新启用一个镜头，或返回上一步重新生成。
                </div>
              )}

              {/* Shots */}
              <section>
                <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <Film size={15} className="text-brand-300" />
                      镜头顺序
                      <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
                        {plan.shots.length}
                      </span>
                    </h3>
                    <p className="mt-1 text-[10px] text-zinc-500">
                      取消勾选可跳过镜头；上下移动调整顺序；修改入出点后总时长会实时重算。最多 {MAX_AI_SHOTS} 个镜头。
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {plan.shots.map((shot, index) => {
                    const asset = assetMap.get(shot.assetId);
                    const sourceMax = shot.kind === 'video' ? asset?.duration ?? Math.max(shot.trimEnd, 1) : 3600;
                    const duration = Math.max(0, shot.trimEnd - shot.trimStart);
                    const timeline = timelineShots.find((item) => item.id === shot.id);
                    const activeIndex = enabledShots.findIndex((item) => item.id === shot.id);
                    return (
                      <div
                        key={shot.id}
                        data-testid="plan-shot"
                        data-enabled={shot.enabled ? 'true' : 'false'}
                        data-asset-name={shot.assetName}
                        className={`rounded-xl border p-3 transition ${
                          shot.enabled
                            ? 'border-white/[0.08] bg-white/[0.025]'
                            : 'border-white/[0.04] bg-black/15 opacity-55'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={shot.enabled}
                            aria-label={`${shot.enabled ? '停用' : '启用'}镜头 ${index + 1}`}
                            data-testid="plan-shot-toggle"
                            onClick={() => updateShot(shot.id, { enabled: !shot.enabled })}
                            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                              shot.enabled
                                ? 'border-brand-300 bg-brand-500 text-white'
                                : 'border-white/20 bg-black/20 text-transparent hover:border-white/40'
                            }`}
                          >
                            <Check size={12} strokeWidth={3} />
                          </button>

                          <div className="relative h-[42px] w-[60px] shrink-0 overflow-hidden rounded-lg border border-white/[0.08] bg-gradient-to-br from-brand-500/25 to-ink-900">
                            {asset?.thumbnail ? (
                              <img src={asset.thumbnail} alt="" className="h-full w-full object-cover" draggable={false} />
                            ) : shot.kind === 'video' ? (
                              <div className="flex h-full items-center justify-center text-brand-200/70">
                                <Film size={17} />
                              </div>
                            ) : (
                              <div className="flex h-full items-center justify-center text-amber-200/70">
                                <ImageIcon size={17} />
                              </div>
                            )}
                            <span className="absolute left-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded bg-black/65 px-1 text-[9px] font-bold tabular-nums text-white">
                              {shot.enabled && activeIndex >= 0 ? activeIndex + 1 : '—'}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-zinc-100" title={shot.assetName}>
                                  {shot.assetName}
                                </p>
                                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-zinc-500">
                                  <span>{shot.kind === 'video' ? '视频' : '图片'}</span>
                                  <span>时长 {duration.toFixed(2)} 秒</span>
                                  {shot.enabled && timeline ? (
                                    <span className="font-mono text-zinc-600">
                                      成片 {formatPreciseTime(timeline.timelineStart)}–{formatPreciseTime(timeline.timelineEnd)}
                                    </span>
                                  ) : (
                                    <span className="text-zinc-600">已跳过</span>
                                  )}
                                </p>
                              </div>
                              <div className="flex shrink-0 items-center gap-0.5">
                                <button
                                  type="button"
                                  data-testid="plan-shot-up"
                                  onClick={() => moveShot(index, -1)}
                                  disabled={index === 0}
                                  className="icon-btn h-7 w-7"
                                  title="上移镜头"
                                  aria-label="上移镜头"
                                >
                                  <ChevronUp size={14} />
                                </button>
                                <button
                                  type="button"
                                  data-testid="plan-shot-down"
                                  onClick={() => moveShot(index, 1)}
                                  disabled={index === plan.shots.length - 1}
                                  className="icon-btn h-7 w-7"
                                  title="下移镜头"
                                  aria-label="下移镜头"
                                >
                                  <ChevronDown size={14} />
                                </button>
                                <button
                                  type="button"
                                  data-testid="plan-shot-remove"
                                  onClick={() => removeShot(shot.id)}
                                  className="icon-btn h-7 w-7 hover:bg-rose-500/15 hover:text-rose-300"
                                  title="移除镜头"
                                  aria-label="移除镜头"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </div>

                            <div className={`mt-2 grid gap-2 ${shot.kind === 'video' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                              {shot.kind === 'video' ? (
                                <>
                                  <label className="block">
                                    <span className="field-label">原片入点</span>
                                    <NumericInput
                                      value={shot.trimStart}
                                      min={0}
                                      max={Math.max(0, sourceMax - MIN_AI_SHOT)}
                                      step={0.1}
                                      suffix="秒"
                                      disabled={!shot.enabled}
                                      testId="plan-shot-start"
                                      ariaLabel={`镜头 ${index + 1} 原片入点（秒）`}
                                      onCommit={(value) =>
                                        updateShot(shot.id, {
                                          trimStart: clamp(value, 0, Math.max(0, shot.trimEnd - MIN_AI_SHOT)),
                                        })
                                      }
                                    />
                                  </label>
                                  <label className="block">
                                    <span className="field-label">原片出点</span>
                                    <NumericInput
                                      value={shot.trimEnd}
                                      min={Math.min(sourceMax, shot.trimStart + MIN_AI_SHOT)}
                                      max={sourceMax}
                                      step={0.1}
                                      suffix="秒"
                                      disabled={!shot.enabled}
                                      testId="plan-shot-end"
                                      ariaLabel={`镜头 ${index + 1} 原片出点（秒）`}
                                      onCommit={(value) =>
                                        updateShot(shot.id, {
                                          trimEnd: clamp(value, shot.trimStart + MIN_AI_SHOT, sourceMax),
                                        })
                                      }
                                    />
                                  </label>
                                </>
                              ) : (
                                <label className="block">
                                  <span className="field-label">图片显示时长</span>
                                  <NumericInput
                                    value={duration}
                                    min={MIN_AI_SHOT}
                                    max={3600}
                                    step={0.5}
                                    suffix="秒"
                                    disabled={!shot.enabled}
                                    testId="plan-shot-duration"
                                    ariaLabel={`镜头 ${index + 1} 图片显示时长（秒）`}
                                    onCommit={(value) =>
                                      updateShot(shot.id, {
                                        trimStart: 0,
                                        trimEnd: clamp(value, MIN_AI_SHOT, 3600),
                                      })
                                    }
                                  />
                                </label>
                              )}
                            </div>

                            <p className="mt-2 line-clamp-2 text-[10px] leading-4 text-zinc-500">{shot.reason}</p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Subtitles */}
              <section>
                <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <Captions size={15} className="text-brand-300" />
                      字幕草稿
                      <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
                        {plan.subtitles.length}
                      </span>
                    </h3>
                    <p className="mt-1 text-[10px] leading-4 text-zinc-500">
                      规则生成的字幕仅为草稿（非语音识别），可改文案与时间；字号、颜色等样式在应用后于「字幕」面板调整。
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="plan-add-subtitle"
                    onClick={addSubtitle}
                    disabled={planDuration < 0.2}
                    className="btn-secondary px-2.5 py-1.5 text-[11px]"
                  >
                    <Plus size={12} />
                    添加一条
                  </button>
                </div>

                {outOfRangeSubtitles > 0 && (
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/20 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-100/80">
                    <span className="flex items-center gap-1.5">
                      <AlertTriangle size={13} />
                      {outOfRangeSubtitles} 条字幕超出当前成片时长，应用时会被裁剪或移除。
                    </span>
                    <button
                      type="button"
                      data-testid="plan-fit-subtitles"
                      onClick={fitSubtitles}
                      className="rounded-md bg-amber-400/15 px-2 py-1 text-[10px] font-medium text-amber-100 hover:bg-amber-400/25"
                    >
                      适配到当前时长
                    </button>
                  </div>
                )}

                {plan.subtitles.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/[0.09] bg-white/[0.015] px-4 py-5 text-center text-[11px] leading-5 text-zinc-500">
                    方案里没有字幕。可以点击「添加一条」手动补上，或应用后在时间轴里继续加。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {plan.subtitles.map((cue, index) => (
                      <div
                        key={cue.id}
                        data-testid="plan-subtitle"
                        className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3"
                      >
                        <div className="flex items-start gap-2">
                          <span className="mt-2 w-4 shrink-0 text-center font-mono text-[10px] text-zinc-600">
                            {index + 1}
                          </span>
                          <div className="min-w-0 flex-1 space-y-2">
                            <input
                              data-testid="plan-subtitle-text"
                              aria-label={`字幕 ${index + 1} 文案`}
                              value={cue.text}
                              maxLength={160}
                              onChange={(event) => updateSubtitle(cue.id, { text: event.target.value })}
                              className="field py-1.5 text-xs"
                              placeholder="输入字幕文案…"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <label className="block">
                                <span className="field-label">开始</span>
                                <NumericInput
                                  value={cue.start}
                                  min={0}
                                  max={Math.max(0, planDuration - 0.2)}
                                  step={0.1}
                                  suffix="秒"
                                  testId="plan-subtitle-start"
                                  ariaLabel={`字幕 ${index + 1} 开始时间（秒）`}
                                  onCommit={(value) => {
                                    const limit = Math.max(0, planDuration - 0.2);
                                    let start = clamp(value, 0, limit);
                                    let end = Math.min(planDuration, Math.max(cue.end, start + 0.2));
                                    if (end - start < 0.2) start = Math.max(0, end - 0.2);
                                    updateSubtitle(cue.id, { start, end });
                                  }}
                                />
                              </label>
                              <label className="block">
                                <span className="field-label">结束</span>
                                <NumericInput
                                  value={cue.end}
                                  min={0.2}
                                  max={Math.max(0.2, planDuration)}
                                  step={0.1}
                                  suffix="秒"
                                  testId="plan-subtitle-end"
                                  ariaLabel={`字幕 ${index + 1} 结束时间（秒）`}
                                  onCommit={(value) => {
                                    let end = clamp(value, 0, planDuration);
                                    let start = Math.min(cue.start, Math.max(0, end - 0.2));
                                    if (end - start < 0.2) end = Math.min(planDuration, start + 0.2);
                                    updateSubtitle(cue.id, { start, end });
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                          <button
                            type="button"
                            data-testid="plan-subtitle-remove"
                            onClick={() => removeSubtitle(cue.id)}
                            className="icon-btn mt-1 h-7 w-7 shrink-0 hover:bg-rose-500/15 hover:text-rose-300"
                            title="删除字幕"
                            aria-label="删除这条字幕"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* BGM */}
              <section>
                <div className="mb-2.5">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Music2 size={15} className="text-brand-300" />
                    背景音乐
                  </h3>
                  <p className="mt-1 text-[10px] leading-4 text-zinc-500">从已上传音乐中选择；不选择则应用后不带配乐。</p>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                  {audioAssets.length === 0 ? (
                    <p className="text-[11px] leading-5 text-zinc-500">
                      素材库里还没有音乐素材。可以先应用画面方案，之后在素材库上传音乐，再到「配乐」面板添加。
                    </p>
                  ) : (
                    <>
                      <select
                        aria-label="方案背景音乐"
                        data-testid="plan-bgm-select"
                        value={plan.bgm?.assetId ?? ''}
                        onChange={(event) => {
                          const nextId = event.target.value;
                          patchPlan((current) => ({
                            ...current,
                            bgm: nextId
                              ? {
                                  assetId: nextId,
                                  volume: current.bgm?.volume ?? AI_STYLE_MAP[style].suggestedBgmVolume,
                                  loop: current.bgm?.loop ?? true,
                                }
                              : null,
                          }));
                        }}
                        className="field py-2 text-xs"
                      >
                        <option value="">不使用背景音乐</option>
                        {audioAssets.map((asset) => (
                          <option key={asset.id} value={asset.id}>
                            {asset.name}（{asset.duration.toFixed(1)} 秒）
                          </option>
                        ))}
                      </select>

                      {plan.bgm && (
                        <div className="mt-3 space-y-3">
                          <div>
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="text-[11px] text-zinc-300">背景音乐音量</span>
                              <span className="font-mono text-[11px] tabular-nums text-brand-200">
                                {Math.round(plan.bgm.volume * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              aria-label="方案背景音乐音量"
                              data-testid="plan-bgm-volume"
                              min={0}
                              max={1}
                              step={0.01}
                              value={plan.bgm.volume}
                              onChange={(event) => {
                                const volume = Number(event.target.value);
                                patchPlan((current) => ({
                                  ...current,
                                  bgm: current.bgm ? { ...current.bgm, volume } : current.bgm,
                                }));
                              }}
                              className="h-1.5 w-full cursor-pointer"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5">
                            <div>
                              <p className="text-[11px] font-medium text-zinc-200">循环铺满成片</p>
                              <p className="mt-0.5 text-[10px] text-zinc-500">
                                {plan.bgm.loop ? '音乐比成片短时自动循环，成片结束时停止' : '只播放一遍，超出部分静音'}
                              </p>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={plan.bgm.loop}
                              aria-label="循环播放配乐"
                              data-testid="plan-bgm-loop"
                              onClick={() =>
                                patchPlan((current) => ({
                                  ...current,
                                  bgm: current.bgm ? { ...current.bgm, loop: !current.bgm.loop } : current.bgm,
                                }))
                              }
                              className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                                plan.bgm.loop ? 'bg-brand-500' : 'bg-white/15'
                              }`}
                            >
                              <span
                                className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                                  plan.bgm.loop ? 'left-[18px]' : 'left-0.5'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>

              {applyError && (
                <div
                  role="alert"
                  data-testid="ai-apply-error"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/[0.09] px-3.5 py-3 text-xs leading-5 text-rose-100"
                >
                  <AlertTriangle size={15} className="mt-0.5 shrink-0" />
                  <span>{applyError}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-ink-900/55 px-4 py-3 sm:px-5">
          {stage === 'form' ? (
            <>
              <button type="button" onClick={onClose} disabled={busy} className="btn-ghost">
                取消
              </button>
              <button
                type="button"
                data-testid="generate-plan"
                onClick={handleGenerate}
                disabled={generating || visualAssets.length === 0}
                className="btn-primary px-4 py-2.5"
              >
                {generating ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {generating ? '正在生成方案…' : '生成剪辑方案'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="back-to-form"
                onClick={() => {
                  setStage('form');
                  setError(null);
                }}
                disabled={applying}
                className="btn-secondary px-3"
              >
                <ArrowLeft size={14} />
                修改要求
              </button>
              <div className="ml-auto flex items-center gap-2">
                <span className="hidden text-[11px] tabular-nums text-zinc-500 sm:inline">
                  {enabledShots.length} 个镜头 · {formatPreciseTime(planDuration)}
                </span>
                <button
                  type="button"
                  data-testid="apply-plan"
                  onClick={handleApply}
                  disabled={applying || disabledAll || planDuration < MIN_AI_SHOT}
                  className="btn-primary px-4 py-2.5"
                >
                  {applying ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                  应用到时间轴
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}