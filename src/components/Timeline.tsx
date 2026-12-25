import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  Captions,
  Film,
  GripVertical,
  Image as ImageIcon,
  Music2,
  Plus,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { VisualClip } from '../types/editor';
import { clamp, formatPreciseTime, formatTime } from '../lib/format';
import {
  MIN_CLIP_DURATION,
  clipDuration,
  findClipAtTime,
  getClipSpans,
  totalDuration,
} from '../lib/timeline';
import { useElementSize } from '../hooks/useElementSize';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';

const CLIP_COLORS = [
  'from-indigo-500/55 to-violet-700/60',
  'from-rose-500/50 to-orange-600/55',
  'from-emerald-500/45 to-teal-700/55',
  'from-sky-500/50 to-blue-700/55',
  'from-fuchsia-500/45 to-purple-700/55',
  'from-amber-500/45 to-orange-700/50',
];

function pickTickStep(pps: number, compact: boolean): number {
  const targetPx = compact ? 60 : 82;
  const candidates = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  return candidates.find((step) => step * pps >= targetPx) ?? 3600;
}

interface DragState {
  clipId: string;
  fromIndex: number;
  targetIndex: number;
  startX: number;
  moved: boolean;
  pointerId: number;
  markerX: number | null;
}

export function Timeline() {
  const clips = useEditorStore((s) => s.clips);
  const assets = useEditorStore((s) => s.assets);
  const subtitles = useEditorStore((s) => s.subtitles);
  const bgm = useEditorStore((s) => s.bgm);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedSubtitleId = useEditorStore((s) => s.selectedSubtitleId);
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const seekVersion = useEditorStore((s) => s.seekVersion);

  const seekTo = useEditorStore((s) => s.seekTo);
  const selectClip = useEditorStore((s) => s.selectClip);
  const selectSubtitle = useEditorStore((s) => s.selectSubtitle);
  const reorderClips = useEditorStore((s) => s.reorderClips);
  const updateClip = useEditorStore((s) => s.updateClip);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const setInspectorTab = useEditorStore((s) => s.setInspectorTab);
  const setMobilePanel = useEditorStore((s) => s.setMobilePanel);

  const { ref: scrollRef, size } = useElementSize<HTMLDivElement>();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const clipRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [dragState, setDragState] = useState<DragState | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  dragStateRef.current = dragState;

  const duration = totalDuration(clips);
  const baseWidth = Math.max(size.width, 280);
  const compact = size.width > 0 ? size.width < 640 : false;
  const pps = compact ? 26 : 48;
  const contentWidth = Math.max(baseWidth, duration * pps + (duration > 0 ? 16 : 0));
  const spans = getClipSpans(clips);
  const activeSpan = findClipAtTime(clips, currentTime);
  const canSplit = Boolean(
    activeSpan &&
      currentTime - activeSpan.start >= MIN_CLIP_DURATION - 1e-6 &&
      activeSpan.duration - (currentTime - activeSpan.start) >= MIN_CLIP_DURATION - 1e-6,
  );

  const assetMap = new Map(assets.map((asset) => [asset.id, asset]));
  const bgmAsset = bgm ? assetMap.get(bgm.assetId) : undefined;

  /* --------------------------- ruler & playhead --------------------------- */

  const scrubRef = useRef(false);

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const node = contentRef.current;
      if (!node || duration <= 0) return;
      const rect = node.getBoundingClientRect();
      const x = clamp(clientX - rect.left, 0, duration * pps);
      seekTo(clamp(x / pps, 0, duration));
    },
    [duration, pps, seekTo],
  );

  const handleRulerPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (duration <= 0 || event.button > 0) return;
    event.preventDefault();
    scrubRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekFromClientX(event.clientX);
  };
  const handleRulerPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubRef.current) return;
    seekFromClientX(event.clientX);
  };
  const handleRulerPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* noop */
    }
  };

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || duration <= 0) return;
    const x = currentTime * pps;
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth;
    if (x < left + 12 || x > right - 28) {
      const target = clamp(x - scroller.clientWidth * (isPlaying ? 0.2 : 0.4), 0, Math.max(0, contentWidth - scroller.clientWidth));
      scroller.scrollTo({ left: target, behavior: isPlaying ? 'auto' : 'smooth' });
    }
  }, [currentTime, isPlaying, pps, contentWidth, duration, scrollRef]);

  /* ------------------------------ drag reorder ----------------------------- */

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, clipId: string, fromIndex: number) => {
    if (event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    const initial: DragState = {
      clipId,
      fromIndex,
      targetIndex: fromIndex,
      startX: event.clientX,
      moved: false,
      pointerId: event.pointerId,
      markerX: null,
    };
    dragStateRef.current = initial;
    setDragState(initial);

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== initial.pointerId) return;
      const current = dragStateRef.current;
      if (!current) return;
      const dx = moveEvent.clientX - current.startX;
      if (!current.moved && Math.abs(dx) < 6) return;
      current.moved = true;

      const remaining = clips
        .map((clip, index) => {
          if (index === current.fromIndex) return null;
          const element = clipRefs.current[clip.id];
          if (!element) return null;
          return { index, rect: element.getBoundingClientRect() };
        })
        .filter((item): item is { index: number; rect: DOMRect } => item !== null);

      let targetIndex = 0;
      for (const item of remaining) {
        if (moveEvent.clientX > item.rect.left + item.rect.width / 2) targetIndex += 1;
        else break;
      }
      let markerX: number | null = null;
      const contentRect = contentRef.current?.getBoundingClientRect();
      if (contentRect) {
        const next = remaining.find((item) => moveEvent.clientX <= item.rect.left + item.rect.width / 2);
        if (next) markerX = next.rect.left - contentRect.left;
        else if (remaining.length > 0) markerX = remaining[remaining.length - 1].rect.right - contentRect.left;
        else markerX = 0;
      }
      const nextState: DragState = { ...current, targetIndex, markerX };
      dragStateRef.current = nextState;
      setDragState(nextState);
    };

    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== initial.pointerId) return;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      const finalState = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);
      if (!finalState) return;
      if (finalState.moved) {
        selectClip(clipId, false);
        if (finalState.targetIndex !== finalState.fromIndex) {
          reorderClips(finalState.fromIndex, finalState.targetIndex);
        }
      } else {
        selectClip(clipId);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  /* ------------------------------- drag trim ------------------------------- */

  const beginTrim = (
    event: ReactPointerEvent<HTMLElement>,
    clip: VisualClip,
    edge: 'start' | 'end',
  ) => {
    if (event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const initial = {
      trimStart: clip.trimStart,
      trimEnd: clip.trimEnd,
      kind: clip.kind,
      duration: clipDuration(clip),
    };
    let frame = 0;
    let lastDelta = 0;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      lastDelta = (moveEvent.clientX - startX) / pps;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (edge === 'start') {
          const maxDelta = initial.duration - MIN_CLIP_DURATION;
          const delta = clamp(lastDelta, -initial.trimStart, maxDelta);
          if (initial.kind === 'video') {
            updateClip(clip.id, { trimStart: initial.trimStart + delta });
          } else {
            updateClip(clip.id, { trimEnd: initial.duration - Math.max(0, delta) });
          }
        } else {
          const delta = lastDelta;
          if (initial.kind === 'video') {
            updateClip(clip.id, { trimEnd: initial.trimEnd + delta });
          } else {
            updateClip(clip.id, { trimEnd: initial.duration + delta });
          }
        }
      });
    };

    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
        // 最后一步在 pointerup 时补齐，避免丢掉不足一帧的拖动
        if (edge === 'start') {
          const maxDelta = initial.duration - MIN_CLIP_DURATION;
          const delta = clamp(lastDelta, -initial.trimStart, maxDelta);
          if (initial.kind === 'video') updateClip(clip.id, { trimStart: initial.trimStart + delta });
          else updateClip(clip.id, { trimEnd: initial.duration - Math.max(0, delta) });
        } else if (initial.kind === 'video') {
          updateClip(clip.id, { trimEnd: initial.trimEnd + lastDelta });
        } else {
          updateClip(clip.id, { trimEnd: initial.duration + lastDelta });
        }
      }
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  /* --------------------------------- actions -------------------------------- */

  const handleSplit = () => {
    const result = splitAtPlayhead();
    if (!result.ok && result.message) toast(result.message, 'warning');
  };

  const handleDelete = () => {
    if (!selectedClipId) return;
    if (deleteClip(selectedClipId)) toast('已删除片段，素材仍保留在素材库', 'info');
  };

  const tickStep = pickTickStep(pps, compact);
  const ticks: number[] = [];
  if (duration > 0) {
    for (let t = 0; t <= duration + 1e-6; t += tickStep) {
      ticks.push(Math.round(t * 1000) / 1000);
    }
  }
  const minorTicks: number[] = [];
  if (duration > 0 && tickStep / 4 >= 0.25) {
    const minorStep = tickStep / 4;
    const count = Math.floor(duration / minorStep);
    if (count <= 240) {
      for (let i = 1; i < count; i += 1) minorTicks.push(i * minorStep);
    }
  }

  const openBgmPanel = () => {
    setInspectorTab('bgm');
    setMobilePanel('bgm');
  };

  return (
    <section
      className="flex h-[196px] shrink-0 flex-col border-t border-white/[0.07] bg-ink-900 lg:h-[248px]"
      data-testid="timeline"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.05] px-3 lg:h-11 lg:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-xs font-semibold text-zinc-200">时间轴</h2>
          <span className="truncate text-[10px] tabular-nums text-zinc-500" data-testid="timeline-summary">
            {clips.length} 段 · {duration.toFixed(1)} 秒
          </span>
          <span className="hidden items-center gap-1 text-[10px] text-zinc-600 xl:inline-flex">
            <span className="mx-1 h-3 w-px bg-white/10" />
            拖动片段顶部手柄调整顺序 · 拖动紫色把手裁剪
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid="timeline-split"
            onClick={handleSplit}
            disabled={!canSplit}
            title="在播放头处分割当前片段"
            className="btn-secondary px-2 py-1.5 text-[11px] lg:px-2.5"
          >
            <Scissors size={13} />
            <span className="hidden sm:inline">分割</span>
          </button>
          <button
            type="button"
            data-testid="timeline-delete"
            onClick={handleDelete}
            disabled={!selectedClipId}
            title="删除选中的画面片段"
            className="btn-secondary px-2 py-1.5 text-[11px] hover:border-rose-400/30 hover:bg-rose-500/10 hover:text-rose-200 lg:px-2.5"
          >
            <Trash2 size={13} />
            <span className="hidden sm:inline">删除</span>
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-11 shrink-0 select-none flex-col border-r border-white/[0.05] bg-ink-900/60 text-[10px] text-zinc-600 lg:w-14">
          <div className="h-5 shrink-0 border-b border-white/[0.04] lg:h-6" />
          <div className="flex h-7 shrink-0 items-center justify-center gap-1 border-b border-white/[0.04]">
            <Captions size={11} />
            <span className="hidden lg:inline">字幕</span>
          </div>
          <div className="flex h-[72px] shrink-0 items-center justify-center gap-1 border-b border-white/[0.04] lg:h-[104px]">
            <Film size={11} />
            <span className="hidden lg:inline">画面</span>
          </div>
          <div className="flex h-8 shrink-0 items-center justify-center gap-1">
            <Music2 size={11} />
            <span className="hidden lg:inline">配乐</span>
          </div>
        </div>

        <div ref={scrollRef} className="timeline-scroll min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
          <div ref={contentRef} className="relative select-none" style={{ width: contentWidth, minWidth: '100%' }}>
            {/* Ruler */}
            <div
              data-testid="timeline-ruler"
              className={`relative h-5 border-b border-white/[0.04] bg-black/15 lg:h-6 ${
                duration > 0 ? 'cursor-ew-resize' : ''
              }`}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
            >
              {minorTicks.map((t, index) => (
                <span
                  key={`minor-${index}`}
                  className="pointer-events-none absolute bottom-0 h-1.5 w-px bg-white/[0.08]"
                  style={{ left: t * pps }}
                />
              ))}
              {ticks.map((t) => (
                <div
                  key={t}
                  className="pointer-events-none absolute bottom-0 top-0 flex flex-col justify-end"
                  style={{ left: t * pps }}
                >
                  <span className="absolute bottom-0 left-0 h-2 w-px bg-white/20" />
                  <span
                    className="relative -top-0.5 whitespace-nowrap pl-1 font-mono text-[9px] tabular-nums leading-none text-zinc-500 lg:text-[10px]"
                  >
                    {formatTime(t)}
                  </span>
                </div>
              ))}
              {duration > 0 && currentTime > duration - 0.02 && (
                <div
                  className="pointer-events-none absolute bottom-0 top-0 flex items-end pl-1"
                  style={{ left: duration * pps }}
                >
                  <span className="relative -left-8 font-mono text-[9px] text-zinc-500">{formatTime(duration)}</span>
                </div>
              )}
            </div>

            {/* Subtitle track */}
            <div className="relative h-7 border-b border-white/[0.04] bg-black/[0.08]">
              {subtitles.map((cue) => {
                const active = cue.id === selectedSubtitleId;
                return (
                  <button
                    key={cue.id}
                    type="button"
                    data-testid="timeline-subtitle"
                    title={`${cue.text || '空字幕'}（${formatPreciseTime(cue.start)}–${formatPreciseTime(cue.end)}）`}
                    onClick={(event) => {
                      event.stopPropagation();
                      selectSubtitle(cue.id);
                      seekTo(cue.start + 0.01);
                    }}
                    className={`absolute top-1 flex h-[20px] items-center gap-1 overflow-hidden rounded-md border px-1.5 text-left text-[10px] font-medium transition ${
                      active
                        ? 'z-20 border-brand-300/80 bg-brand-500/35 text-white shadow-[0_0_0_2px_rgba(124,92,255,0.18)]'
                        : 'z-10 border-white/10 bg-violet-500/20 text-violet-100/80 hover:bg-violet-500/30'
                    }`}
                    style={{
                      left: cue.start * pps + 1,
                      width: Math.max(18, (cue.end - cue.start) * pps - 2),
                    }}
                  >
                    <span className="h-2.5 w-0.5 shrink-0 rounded-full bg-violet-300/70" />
                    <span className="truncate">{cue.text || '空字幕'}</span>
                  </button>
                );
              })}
              {subtitles.length === 0 && duration > 0 && (
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[9px] text-zinc-700">
                  在右侧「字幕」中添加
                </span>
              )}
            </div>

            {/* Visual clips */}
            <div className="relative flex h-[72px] items-stretch border-b border-white/[0.04] bg-black/15 lg:h-[104px]">
              {clips.length === 0 && (
                <div className="flex h-full w-full items-center justify-center gap-1.5 text-[11px] text-zinc-600">
                  <Plus size={13} />
                  上传视频或图片后，片段会出现在这里
                </div>
              )}
              {spans.map((span, index) => {
                const { clip } = span;
                const asset = assetMap.get(clip.assetId);
                const width = Math.max(6, span.duration * pps);
                const selected = clip.id === selectedClipId;
                const dragging = dragState?.clipId === clip.id && dragState.moved;
                const wide = width >= 84;
                const medium = width >= 42;
                const thumb = asset?.thumbnail;
                const gradient = CLIP_COLORS[index % CLIP_COLORS.length];
                return (
                  <div
                    key={clip.id}
                    ref={(element) => {
                      clipRefs.current[clip.id] = element;
                    }}
                    data-testid="timeline-clip"
                    data-clip-id={clip.id}
                    data-clip-name={clip.name}
                    className="relative h-full shrink-0"
                    style={{ width }}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`片段 ${index + 1}：${clip.name}，${span.duration.toFixed(1)} 秒`}
                      onClick={(event) => {
                        event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        const ratio = clamp((event.clientX - rect.left) / Math.max(1, rect.width), 0, 0.999);
                        selectClip(clip.id);
                        seekTo(span.start + ratio * span.duration);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          selectClip(clip.id);
                          seekTo(span.start);
                        }
                      }}
                      className={`relative mx-[2px] my-[5px] h-[calc(100%-10px)] cursor-pointer overflow-hidden rounded-lg border bg-gradient-to-br outline-none transition-[box-shadow,border-color,opacity] focus-visible:ring-2 focus-visible:ring-brand-300 ${
                        selected
                          ? 'z-10 border-brand-300 shadow-[0_0_0_2px_rgba(124,92,255,0.35),0_8px_20px_-8px_rgba(0,0,0,0.9)]'
                          : 'border-white/10 hover:border-white/25'
                      } ${gradient} ${dragging ? 'opacity-40' : ''}`}
                    >
                      {thumb && (
                        <div
                          className="absolute inset-0 bg-cover bg-center opacity-80"
                          style={{ backgroundImage: `url("${thumb}")` }}
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-r from-black/75 via-black/40 to-black/15" />
                      <div className="relative flex h-full flex-col justify-between p-1.5">
                        <div className="flex items-center gap-1">
                          <span className="flex h-4 min-w-[16px] items-center justify-center rounded bg-black/55 px-1 text-[9px] font-bold tabular-nums text-white/85">
                            {index + 1}
                          </span>
                          {medium && (
                            <span className="rounded bg-black/40 p-0.5 text-white/70">
                              {clip.kind === 'video' ? <Film size={9} /> : <ImageIcon size={9} />}
                            </span>
                          )}
                        </div>
                        {medium && (
                          <div className="min-w-0">
                            {wide && (
                              <p className="truncate text-[10px] font-semibold leading-tight text-white drop-shadow">
                                {clip.name}
                              </p>
                            )}
                            <p className="mt-0.5 truncate font-mono text-[9px] leading-tight text-white/65">
                              {span.duration.toFixed(span.duration < 10 ? 1 : 0)}s
                            </p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Drag handle — sibling so narrow clips still expose it */}
                    {width >= 18 && (
                      <button
                        type="button"
                        data-testid="clip-drag-handle"
                        aria-label={`拖动调整「${clip.name}」的顺序`}
                        title="拖动调整顺序"
                        onClick={(event) => event.stopPropagation()}
                        onPointerDown={(event) => beginDrag(event, clip.id, index)}
                        className="absolute left-1/2 top-[8px] z-30 flex h-[22px] w-[22px] -translate-x-1/2 touch-none items-center justify-center rounded-md border border-white/15 bg-black/55 text-white/70 backdrop-blur-sm transition hover:border-brand-300/70 hover:bg-brand-500 hover:text-white active:cursor-grabbing lg:top-[9px]"
                        style={{ cursor: dragging ? 'grabbing' : 'grab' }}
                      >
                        <GripVertical size={12} />
                      </button>
                    )}

                    {/* Trim handles for the selected clip */}
                    {selected && width >= 24 && !dragging && (
                      <>
                        <button
                          type="button"
                          data-testid="trim-left-handle"
                          aria-label="拖动裁剪片段入点"
                          title="向左右拖动裁剪入点"
                          onClick={(event) => event.stopPropagation()}
                          onPointerDown={(event) => beginTrim(event, clip, 'start')}
                          className="group absolute bottom-[5px] left-0 top-[5px] z-30 flex w-2.5 touch-none cursor-ew-resize items-center justify-center rounded-l-md bg-brand-400/95 shadow-[0_0_0_1px_rgba(255,255,255,0.25)]"
                        >
                          <span className="h-5 w-[3px] rounded-full bg-white/90" />
                        </button>
                        <button
                          type="button"
                          data-testid="trim-right-handle"
                          aria-label="拖动裁剪片段出点"
                          title="向左右拖动裁剪出点"
                          onClick={(event) => event.stopPropagation()}
                          onPointerDown={(event) => beginTrim(event, clip, 'end')}
                          className="group absolute bottom-[5px] right-0 top-[5px] z-30 flex w-2.5 touch-none cursor-ew-resize items-center justify-center rounded-r-md bg-brand-400/95 shadow-[0_0_0_1px_rgba(255,255,255,0.25)]"
                        >
                          <span className="h-5 w-[3px] rounded-full bg-white/90" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Audio track */}
            <div className="relative h-8 bg-black/[0.08]">
              {bgm && bgmAsset && duration > 0 ? (
                <button
                  type="button"
                  data-testid="timeline-bgm"
                  onClick={(event) => {
                    event.stopPropagation();
                    openBgmPanel();
                  }}
                  className="absolute bottom-[5px] left-0 top-[5px] flex items-center gap-1.5 overflow-hidden rounded-md border border-emerald-400/20 bg-emerald-500/[0.14] px-2 text-left text-[10px] text-emerald-100/85 transition hover:bg-emerald-500/[0.22]"
                  style={{ width: Math.max(40, duration * pps) }}
                  title={`${bgmAsset.name} · 音量 ${Math.round(bgm.volume * 100)}%${bgm.loop ? ' · 循环' : ''}`}
                >
                  <Music2 size={11} className="shrink-0 text-emerald-300/80" />
                  <span className="truncate font-medium">{bgmAsset.name}</span>
                  <span className="shrink-0 rounded bg-emerald-400/10 px-1 font-mono text-[9px] text-emerald-200/70">
                    {Math.round(bgm.volume * 100)}%{bgm.loop ? ' · 循环' : ''}
                  </span>
                  <span
                    className="pointer-events-none absolute inset-0 opacity-30"
                    style={{
                      backgroundImage:
                        'repeating-linear-gradient(90deg, transparent 0 5px, rgba(110,231,183,0.5) 5px 6px, transparent 6px 10px, rgba(110,231,183,0.28) 10px 11px)',
                    }}
                  />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="timeline-bgm-placeholder"
                  onClick={openBgmPanel}
                  className="absolute inset-y-[5px] left-0 flex items-center gap-1.5 rounded-md border border-dashed border-white/[0.07] px-2 text-[10px] text-zinc-600 transition hover:border-emerald-400/25 hover:text-emerald-200/70"
                  style={{ width: Math.min(Math.max(210, baseWidth - 20), Math.max(210, duration * pps - 16)) }}
                >
                  <Plus size={11} />
                  {bgm && duration <= 0 ? '配乐已选择，等待画面片段' : '添加背景音乐'}
                </button>
              )}
            </div>

            {/* Insertion marker while dragging */}
            {dragState?.moved && dragState.markerX !== null && (
              <div
                data-testid="timeline-drop-marker"
                className="pointer-events-none absolute bottom-0 top-0 z-[45] w-[3px] -translate-x-1/2 rounded-full bg-brand-300 shadow-[0_0_14px_2px_rgba(139,108,255,0.7)]"
                style={{ left: dragState.markerX }}
              >
                <span className="absolute -top-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] bg-brand-300" />
              </div>
            )}

            {/* Playhead */}
            {duration > 0 && (
              <div
                data-testid="timeline-playhead"
                data-time={currentTime.toFixed(2)}
                className="pointer-events-none absolute bottom-0 top-0 z-40"
                style={{ left: currentTime * pps }}
              >
                <div className="absolute bottom-0 left-0 top-0 w-[1.5px] -translate-x-1/2 bg-ember-500 shadow-[0_0_8px_rgba(255,122,89,0.55)]" />
                <div className="absolute -left-[5.25px] top-0 h-[13px] w-3 rounded-b-full rounded-t-[3px] bg-ember-500 shadow-[0_2px_8px_rgba(0,0,0,0.5)]" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Screen-reader friendly count for assistive tech */}
      <span className="sr-only" aria-live="polite">
        时间轴共 {clips.length} 个片段，总时长 {duration.toFixed(1)} 秒，当前播放位置 {formatPreciseTime(currentTime)}。
        {seekVersion >= 0 ? '' : ''}
      </span>
    </section>
  );
}