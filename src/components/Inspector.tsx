import {
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Image as ImageIcon,
  Music2,
  Plus,
  Scissors,
  Trash2,
  Type,
  UploadCloud,
  Volume2,
} from 'lucide-react';
import type { InspectorTab, SubtitlePosition } from '../types/editor';
import { clamp, formatPreciseTime } from '../lib/format';
import {
  MAX_CLIP_VOLUME,
  MIN_CLIP_DURATION,
  clipDuration,
  getClipSpans,
  totalDuration,
} from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';
import { NumericInput } from './NumericInput';

/* -------------------------------------------------------------------------- */
/*                                 Clip panel                                 */
/* -------------------------------------------------------------------------- */

export function ClipPanel() {
  const clips = useEditorStore((s) => s.clips);
  const assets = useEditorStore((s) => s.assets);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const currentTime = useEditorStore((s) => s.currentTime);
  const updateClip = useEditorStore((s) => s.updateClip);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const reorderClips = useEditorStore((s) => s.reorderClips);
  const splitAtPlayhead = useEditorStore((s) => s.splitAtPlayhead);
  const seekTo = useEditorStore((s) => s.seekTo);

  const clip = clips.find((c) => c.id === selectedClipId);
  const asset = clip ? assets.find((a) => a.id === clip.assetId) : undefined;

  if (!clip) {
    return (
      <div className="p-4">
        <div className="section-title">
          <Film size={15} className="text-brand-300" />
          片段设置
        </div>
        <div className="mt-3 flex flex-col items-center rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-8 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
            <Scissors size={18} />
          </div>
          <p className="mt-3 text-xs font-medium text-zinc-300">还没有选中片段</p>
          <p className="mt-1.5 max-w-[230px] text-[11px] leading-5 text-zinc-500">
            {clips.length === 0
              ? '上传视频或图片后会自动加入时间轴，点击片段即可裁剪、分割和调整音量。'
              : '在时间轴上点击一个片段，即可调整入出点、音量或调整顺序。拖动片段右上角的手柄可以重新排序。'}
          </p>
        </div>
        <div className="mt-4 space-y-2 rounded-xl border border-white/[0.05] bg-black/15 p-3 text-[11px] leading-5 text-zinc-500">
          <p className="flex items-center justify-between">
            <span>点击标尺 / 拖动播放头</span>
            <span className="text-zinc-400">定位时间</span>
          </p>
          <p className="flex items-center justify-between">
            <span>拖动片段两侧紫色把手</span>
            <span className="text-zinc-400">裁剪入出点</span>
          </p>
          <p className="flex items-center justify-between">
            <span>拖动片段右上角手柄</span>
            <span className="text-zinc-400">调整顺序</span>
          </p>
          <p className="flex items-center justify-between">
            <span>空格键</span>
            <span className="text-zinc-400">播放 / 暂停</span>
          </p>
        </div>
      </div>
    );
  }

  const span = getClipSpans(clips).find((item) => item.clip.id === clip.id);
  const index = clips.findIndex((c) => c.id === clip.id);
  const duration = clipDuration(clip);
  const offset = span ? clamp(currentTime - span.start, 0, duration) : 0;
  const inside = Boolean(span && currentTime >= span.start - 0.002 && currentTime <= span.end + 0.002);
  const canTrimAtPlayhead = inside && offset >= MIN_CLIP_DURATION - 1e-6 && duration - offset >= MIN_CLIP_DURATION - 1e-6;
  const assetSourceMax = clip.kind === 'video' && asset?.duration ? asset.duration : duration;
  const startPercent = clip.kind === 'video' ? clamp((clip.trimStart / Math.max(assetSourceMax, 0.01)) * 100, 0, 100) : 0;
  const endPercent =
    clip.kind === 'video'
      ? clamp((clip.trimEnd / Math.max(assetSourceMax, 0.01)) * 100, 0, 100)
      : clamp((duration / 20) * 100, 0, 100);

  const handleSplit = () => {
    const result = splitAtPlayhead();
    if (!result.ok && result.message) toast(result.message, 'warning');
  };

  const handleDelete = () => {
    deleteClip(clip.id);
    toast('已删除片段，素材仍保留在素材库', 'info');
  };

  const trimStartAtPlayhead = () => {
    if (!span || !canTrimAtPlayhead) return;
    if (clip.kind === 'video') {
      updateClip(clip.id, { trimStart: clip.trimStart + offset });
    } else {
      updateClip(clip.id, { trimEnd: duration - offset });
    }
    seekTo(span.start);
    toast('已把片段入点设为播放头位置', 'success');
  };

  const trimEndAtPlayhead = () => {
    if (!span || !canTrimAtPlayhead) return;
    if (clip.kind === 'video') {
      updateClip(clip.id, { trimEnd: clip.trimStart + offset });
    } else {
      updateClip(clip.id, { trimEnd: offset });
    }
    seekTo(span.start + Math.max(0, offset - 0.05));
    toast('已把片段出点设为播放头位置', 'success');
  };

  return (
    <div className="space-y-4 p-4" data-testid="clip-panel">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <Film size={13} className="text-brand-300" />
            片段 {index + 1} / {clips.length}
          </div>
          <h3 className="mt-1 truncate text-[13px] font-semibold text-zinc-100" title={clip.name}>
            {clip.name}
          </h3>
          <p className="mt-1 text-[11px] text-zinc-500">
            {span ? `${formatPreciseTime(span.start)} – ${formatPreciseTime(span.end)}` : ''} · 时长 {duration.toFixed(2)} 秒
          </p>
        </div>
        <span className="badge shrink-0 bg-white/[0.06] text-zinc-300">
          {clip.kind === 'video' ? <Film size={10} /> : <ImageIcon size={10} />}
          {clip.kind === 'video' ? '视频' : '图片'}
        </span>
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-200">裁剪范围</span>
          <span className="text-[10px] text-zinc-500">
            {clip.kind === 'video' ? `原片 ${assetSourceMax.toFixed(1)} 秒` : '图片可自由设置时长'}
          </span>
        </div>

        <div className="mb-3 h-2 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-500 to-ember-400 transition-all"
            style={{
              marginLeft: `${startPercent}%`,
              width: `${Math.max(2, endPercent - startPercent)}%`,
            }}
          />
        </div>

        {clip.kind === 'video' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="field-label">入点</span>
              <NumericInput
                value={clip.trimStart}
                min={0}
                max={Math.max(0, assetSourceMax - MIN_CLIP_DURATION)}
                step={0.1}
                suffix="秒"
                testId="trim-start-input"
                ariaLabel="片段入点（秒）"
                onCommit={(value) => updateClip(clip.id, { trimStart: value })}
              />
            </label>
            <label className="block">
              <span className="field-label">出点</span>
              <NumericInput
                value={clip.trimEnd}
                min={MIN_CLIP_DURATION}
                max={assetSourceMax}
                step={0.1}
                suffix="秒"
                testId="trim-end-input"
                ariaLabel="片段出点（秒）"
                onCommit={(value) => updateClip(clip.id, { trimEnd: value })}
              />
            </label>
          </div>
        ) : (
          <div>
            <span className="field-label">显示时长</span>
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <NumericInput
                  value={duration}
                  min={MIN_CLIP_DURATION}
                  max={3600}
                  step={0.5}
                  suffix="秒"
                  testId="image-duration-input"
                  ariaLabel="图片显示时长（秒）"
                  onCommit={(value) => updateClip(clip.id, { trimEnd: value })}
                />
              </div>
              {[2, 3, 5].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  onClick={() => updateClip(clip.id, { trimEnd: seconds })}
                  className={`h-8 rounded-lg px-2 text-[11px] font-medium transition ${
                    Math.abs(duration - seconds) < 0.01
                      ? 'bg-brand-500/20 text-brand-200 ring-1 ring-brand-400/30'
                      : 'bg-white/[0.05] text-zinc-400 hover:bg-white/[0.09] hover:text-zinc-200'
                  }`}
                >
                  {seconds}s
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="trim-start-here"
            onClick={trimStartAtPlayhead}
            disabled={!canTrimAtPlayhead}
            className="btn-secondary px-2 py-1.5 text-[11px]"
            title="将当前播放头位置设为片段起点（裁掉之前的画面）"
          >
            入点设为播放头
          </button>
          <button
            type="button"
            data-testid="trim-end-here"
            onClick={trimEndAtPlayhead}
            disabled={!canTrimAtPlayhead}
            className="btn-secondary px-2 py-1.5 text-[11px]"
            title="将当前播放头位置设为片段终点（裁掉之后的画面）"
          >
            出点设为播放头
          </button>
        </div>
        {!canTrimAtPlayhead && (
          <p className="mt-2 text-[10px] leading-4 text-zinc-600">
            把播放头移到片段内部，距两端至少 {MIN_CLIP_DURATION.toFixed(1)} 秒，即可用播放头精确裁剪。
          </p>
        )}
      </div>

      <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
        <div className="grid grid-cols-3 gap-2">
          <button type="button" data-testid="inspector-split" onClick={handleSplit} className="btn-secondary px-2 py-2 text-xs">
            <Scissors size={13} />
            分割
          </button>
          <button
            type="button"
            data-testid="duplicate-clip"
            onClick={() => duplicateClip(clip.id)}
            className="btn-secondary px-2 py-2 text-xs"
          >
            <Copy size={13} />
            复制
          </button>
          <button type="button" data-testid="delete-clip" onClick={handleDelete} className="btn-danger px-2 py-2 text-xs">
            <Trash2 size={13} />
            删除
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
          <span>调整顺序</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="clip-move-prev"
              disabled={index === 0}
              onClick={() => reorderClips(index, index - 1)}
              className="btn-secondary px-2 py-1 text-[11px]"
            >
              <ChevronLeft size={12} />
              前移
            </button>
            <button
              type="button"
              data-testid="clip-move-next"
              disabled={index === clips.length - 1}
              onClick={() => reorderClips(index, index + 1)}
              className="btn-secondary px-2 py-1 text-[11px]"
            >
              后移
              <ChevronRight size={12} />
            </button>
          </div>
        </div>
      </div>

      {clip.kind === 'video' && (
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Volume2 size={13} className="text-zinc-400" />
              原声音量
            </span>
            <span className="font-mono text-[11px] tabular-nums text-brand-200">
              {Math.round(clip.volume * 100)}%
            </span>
          </div>
          <input
            type="range"
            aria-label="片段原声音量"
            data-testid="clip-volume"
            min={0}
            max={MAX_CLIP_VOLUME}
            step={0.05}
            value={clip.volume}
            onChange={(event) => updateClip(clip.id, { volume: Number(event.target.value) })}
            className="h-1.5 w-full cursor-pointer"
          />
          <div className="mt-1.5 flex justify-between text-[10px] text-zinc-600">
            <span>静音</span>
            <span>100%</span>
            <span>200%</span>
          </div>
          {clip.volume > 1 && (
            <p className="mt-2 text-[10px] leading-4 text-amber-300/70">预览最多按 100% 播放；高于 100% 的增益会在导出 MP4 时生效。</p>
          )}
        </div>
      )}

      {clip.kind === 'image' && (
        <p className="rounded-lg border border-white/[0.05] bg-black/15 px-3 py-2 text-[10px] leading-4 text-zinc-600">
          图片片段没有原声；背景音乐可在「配乐」中设置。导出时会保持原始比例并补黑边，不会拉伸变形。
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                               Subtitle panel                               */
/* -------------------------------------------------------------------------- */

const SUBTITLE_COLORS = [
  { value: '#ffffff', label: '白色' },
  { value: '#ffe066', label: '明黄' },
  { value: '#7dd3fc', label: '天蓝' },
  { value: '#ff9a8b', label: '珊瑚' },
];

const SUBTITLE_POSITIONS: { value: SubtitlePosition; label: string }[] = [
  { value: 'top', label: '顶部' },
  { value: 'middle', label: '居中' },
  { value: 'bottom', label: '底部' },
];

export function SubtitlePanel() {
  const subtitles = useEditorStore((s) => s.subtitles);
  const clips = useEditorStore((s) => s.clips);
  const selectedSubtitleId = useEditorStore((s) => s.selectedSubtitleId);
  const addSubtitle = useEditorStore((s) => s.addSubtitle);
  const updateSubtitle = useEditorStore((s) => s.updateSubtitle);
  const deleteSubtitle = useEditorStore((s) => s.deleteSubtitle);
  const selectSubtitle = useEditorStore((s) => s.selectSubtitle);
  const seekTo = useEditorStore((s) => s.seekTo);
  const duration = totalDuration(clips);

  const selected = subtitles.find((cue) => cue.id === selectedSubtitleId);

  const handleAdd = () => {
    const id = addSubtitle();
    if (!id) toast('请先在时间轴放入视频或图片，再添加字幕', 'warning');
  };

  return (
    <div className="flex min-h-0 flex-col" data-testid="subtitle-panel">
      <div className="flex items-center justify-between px-4 pb-2.5 pt-4">
        <div>
          <div className="section-title">
            <Captions size={15} className="text-brand-300" />
            字幕
            <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-400">
              {subtitles.length}
            </span>
          </div>
          <p className="mt-1 text-[10px] text-zinc-500">手动编写字幕，不使用语音识别</p>
        </div>
        <button
          type="button"
          data-testid="add-subtitle"
          onClick={handleAdd}
          disabled={duration <= 0}
          className="btn-primary px-2.5 py-1.5 text-xs"
        >
          <Plus size={13} />
          添加字幕
        </button>
      </div>

      <div className="space-y-3 px-4 pb-5">
        {subtitles.length === 0 ? (
          <div className="flex flex-col items-center rounded-xl border border-dashed border-white/[0.09] bg-white/[0.015] px-4 py-7 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
              <Type size={17} />
            </div>
            <p className="mt-2.5 text-xs font-medium text-zinc-300">还没有字幕</p>
            <p className="mt-1 max-w-[220px] text-[11px] leading-5 text-zinc-500">
              点击「添加字幕」，会在当前播放头位置创建一条 3 秒字幕，可修改文案、时间和样式。
            </p>
          </div>
        ) : (
          <>
            <ul className="space-y-1.5" data-testid="subtitle-list">
              {subtitles.map((cue, index) => {
                const active = cue.id === selectedSubtitleId;
                return (
                  <li key={cue.id}>
                    <button
                      type="button"
                      data-testid="subtitle-row"
                      onClick={() => {
                        selectSubtitle(cue.id, false);
                        seekTo(cue.start + 0.01);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                        active
                          ? 'border-brand-400/50 bg-brand-500/[0.12]'
                          : 'border-white/[0.05] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="w-5 shrink-0 text-center font-mono text-[10px] text-zinc-600">{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-zinc-200">
                          {cue.text.trim() || '（空字幕）'}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] tabular-nums text-zinc-500">
                          {formatPreciseTime(cue.start)} – {formatPreciseTime(cue.end)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {selected ? (
              <div className="space-y-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3" data-testid="subtitle-editor">
                <label className="block">
                  <span className="field-label">字幕文案</span>
                  <textarea
                    data-testid="subtitle-text"
                    value={selected.text}
                    onChange={(event) => updateSubtitle(selected.id, { text: event.target.value })}
                    rows={2}
                    maxLength={160}
                    placeholder="输入字幕内容…"
                    className="field resize-none text-[13px] leading-5"
                  />
                  <span className="mt-1 block text-right text-[10px] text-zinc-600">{selected.text.length}/160</span>
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="field-label">开始</span>
                    <NumericInput
                      value={selected.start}
                      min={0}
                      max={Math.max(0, duration - 0.2)}
                      step={0.1}
                      suffix="秒"
                      testId="subtitle-start-input"
                      ariaLabel="字幕开始时间（秒）"
                      onCommit={(value) => updateSubtitle(selected.id, { start: value })}
                    />
                  </label>
                  <label className="block">
                    <span className="field-label">结束</span>
                    <NumericInput
                      value={selected.end}
                      min={0.2}
                      max={duration}
                      step={0.1}
                      suffix="秒"
                      testId="subtitle-end-input"
                      ariaLabel="字幕结束时间（秒）"
                      onCommit={(value) => updateSubtitle(selected.id, { end: value })}
                    />
                  </label>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="field-label mb-0">字号</span>
                    <span className="font-mono text-[10px] text-zinc-400">{selected.fontSize}px</span>
                  </div>
                  <input
                    type="range"
                    aria-label="字幕字号"
                    data-testid="subtitle-font-size"
                    min={28}
                    max={96}
                    step={2}
                    value={selected.fontSize}
                    onChange={(event) => updateSubtitle(selected.id, { fontSize: Number(event.target.value) })}
                    className="h-1.5 w-full cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <span className="field-label">颜色</span>
                    <div className="flex items-center gap-1.5">
                      {SUBTITLE_COLORS.map((color) => (
                        <button
                          key={color.value}
                          type="button"
                          title={color.label}
                          aria-label={`字幕颜色 ${color.label}`}
                          aria-pressed={selected.color === color.value}
                          onClick={() => updateSubtitle(selected.id, { color: color.value })}
                          className={`flex h-7 w-7 items-center justify-center rounded-full border transition ${
                            selected.color === color.value
                              ? 'scale-105 border-white/80 ring-2 ring-brand-400/50'
                              : 'border-white/15 hover:scale-105'
                          }`}
                          style={{ backgroundColor: color.value }}
                        >
                          {selected.color === color.value && <Check size={12} className="text-black/70" strokeWidth={3} />}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <span className="field-label">位置</span>
                    <div className="flex rounded-lg border border-white/[0.07] bg-black/25 p-0.5">
                      {SUBTITLE_POSITIONS.map((position) => (
                        <button
                          key={position.value}
                          type="button"
                          data-testid={`subtitle-position-${position.value}`}
                          aria-pressed={selected.position === position.value}
                          onClick={() => updateSubtitle(selected.id, { position: position.value })}
                          className={`rounded-md px-2 py-1 text-[10px] font-medium transition ${
                            selected.position === position.value
                              ? 'bg-white/[0.11] text-white'
                              : 'text-zinc-500 hover:text-zinc-200'
                          }`}
                        >
                          {position.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
                  <button
                    type="button"
                    onClick={() => seekTo(selected.start + 0.01)}
                    className="text-[11px] text-zinc-400 transition hover:text-brand-200"
                  >
                    跳到字幕开始处预览
                  </button>
                  <button
                    type="button"
                    data-testid="delete-subtitle"
                    onClick={() => deleteSubtitle(selected.id)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-rose-300/80 transition hover:bg-rose-500/10 hover:text-rose-200"
                  >
                    <Trash2 size={12} />
                    删除字幕
                  </button>
                </div>
              </div>
            ) : (
              <p className="rounded-lg border border-white/[0.05] bg-black/15 px-3 py-2 text-[11px] text-zinc-500">
                点击上方任意字幕，可编辑文案、时间、字号和颜色。
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Music panel                                */
/* -------------------------------------------------------------------------- */

export function MusicPanel({ onUpload }: { onUpload: () => void }) {
  const assets = useEditorStore((s) => s.assets);
  const clips = useEditorStore((s) => s.clips);
  const bgm = useEditorStore((s) => s.bgm);
  const setBgm = useEditorStore((s) => s.setBgm);
  const updateBgm = useEditorStore((s) => s.updateBgm);
  const audioAssets = assets.filter((asset) => asset.kind === 'audio');
  const bgmAsset = bgm ? assets.find((asset) => asset.id === bgm.assetId) : undefined;
  const duration = totalDuration(clips);

  return (
    <div className="p-4" data-testid="music-panel">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="section-title">
            <Music2 size={15} className="text-brand-300" />
            背景音乐
          </div>
          <p className="mt-1 text-[10px] text-zinc-500">从已上传的音乐中选择一首，按成片时长自动裁切</p>
        </div>
        <button type="button" onClick={onUpload} className="btn-secondary px-2.5 py-1.5 text-xs">
          <UploadCloud size={13} />
          上传
        </button>
      </div>

      {audioAssets.length === 0 ? (
        <div className="mt-3 flex flex-col items-center rounded-xl border border-dashed border-white/[0.09] bg-white/[0.015] px-4 py-7 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
            <Music2 size={17} />
          </div>
          <p className="mt-2.5 text-xs font-medium text-zinc-300">还没有音乐素材</p>
          <p className="mt-1 max-w-[220px] text-[11px] leading-5 text-zinc-500">
            上传 MP3、WAV、M4A 等音频后，可设为配乐并调节音量、是否循环。
          </p>
          <button type="button" onClick={onUpload} className="btn-primary mt-3 px-3 py-1.5 text-xs">
            <UploadCloud size={13} />
            上传音乐
          </button>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          {bgm && bgmAsset && (
            <div className="rounded-xl border border-brand-400/30 bg-brand-500/[0.08] p-3">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500/20 text-brand-200">
                  <Music2 size={16} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-zinc-100" title={bgmAsset.name}>
                    {bgmAsset.name}
                  </p>
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    当前配乐 · 原长 {bgmAsset.duration.toFixed(1)} 秒
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBgm(null)}
                  className="icon-btn h-7 w-7 hover:bg-rose-500/15 hover:text-rose-300"
                  aria-label="取消配乐"
                  title="取消配乐"
                >
                  <Trash2 size={13} />
                </button>
              </div>

              <div className="mt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] text-zinc-300">背景音乐音量</span>
                  <span className="font-mono text-[11px] tabular-nums text-brand-200">
                    {Math.round(bgm.volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="背景音乐音量"
                  data-testid="bgm-volume"
                  min={0}
                  max={1}
                  step={0.01}
                  value={bgm.volume}
                  onChange={(event) => updateBgm({ volume: Number(event.target.value) })}
                  className="h-1.5 w-full cursor-pointer"
                />
                <div className="mt-1.5 flex justify-between text-[10px] text-zinc-600">
                  <span>静音</span>
                  <span>25%</span>
                  <span>50%</span>
                  <span>100%</span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-white/[0.07] pt-3">
                <div>
                  <p className="text-[11px] font-medium text-zinc-200">循环播放</p>
                  <p className="mt-0.5 text-[10px] text-zinc-500">
                    {bgm.loop ? '音乐不足时自动循环，成片结束时停止' : '只播放一遍，超出部分静音'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={bgm.loop}
                  aria-label="循环播放配乐"
                  data-testid="bgm-loop-toggle"
                  onClick={() => updateBgm({ loop: !bgm.loop })}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition ${bgm.loop ? 'bg-brand-500' : 'bg-white/15'}`}
                >
                  <span
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${
                      bgm.loop ? 'left-[18px]' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>

              {!bgm.loop && duration > bgmAsset.duration && (
                <p className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[10px] leading-4 text-amber-200/80">
                  当前成片 {duration.toFixed(1)} 秒，比音乐长 {Math.max(0, duration - bgmAsset.duration).toFixed(1)} 秒。开启循环可让音乐铺满全片。
                </p>
              )}
            </div>
          )}

          <div>
            <p className="field-label">{bgm ? '更换其他音乐' : '选择一首音乐'}</p>
            <ul className="space-y-1.5">
              {audioAssets.map((asset, index) => {
                const active = asset.id === bgm?.assetId;
                return (
                  <li key={asset.id}>
                    <button
                      type="button"
                      data-testid={`music-option-${index}`}
                      onClick={() => setBgm(asset.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                        active
                          ? 'border-brand-400/40 bg-brand-500/10'
                          : 'border-white/[0.05] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.04]'
                      }`}
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                          active ? 'bg-brand-500/25 text-brand-200' : 'bg-white/[0.05] text-zinc-400'
                        }`}
                      >
                        {active ? <Check size={14} /> : <Music2 size={14} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-zinc-200">{asset.name}</span>
                        <span className="mt-0.5 block text-[10px] text-zinc-500">{asset.duration.toFixed(1)} 秒</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <p className="rounded-lg border border-white/[0.05] bg-black/15 px-3 py-2 text-[10px] leading-4 text-zinc-600">
            配乐与视频原声会混合输出。建议把背景音乐音量调到 15%–35%，避免盖住人声。
            {duration <= 0 ? ' 放入画面片段后，配乐才会出现在成片中。' : ''}
          </p>
        </div>
      )}

      {audioAssets.length > 0 && !bgm && (
        <p className="mt-3 rounded-lg border border-white/[0.05] bg-black/15 px-3 py-2 text-[10px] leading-4 text-zinc-600">
          还没有选择配乐。点击上方曲目即可设为背景音乐，默认音量 25%、自动循环。
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                             Desktop inspector                              */
/* -------------------------------------------------------------------------- */

const TABS: { id: InspectorTab; label: string; icon: typeof Film }[] = [
  { id: 'clip', label: '片段', icon: Film },
  { id: 'subtitle', label: '字幕', icon: Captions },
  { id: 'bgm', label: '配乐', icon: Music2 },
];

export function InspectorPanel({ onUpload }: { onUpload: () => void }) {
  const tab = useEditorStore((s) => s.inspectorTab);
  const setTab = useEditorStore((s) => s.setInspectorTab);
  const clipCount = useEditorStore((s) => s.clips.length);
  const subtitleCount = useEditorStore((s) => s.subtitles.length);
  const bgm = useEditorStore((s) => s.bgm);

  const counts: Record<InspectorTab, number | null> = {
    clip: clipCount || null,
    subtitle: subtitleCount || null,
    bgm: bgm ? 1 : null,
  };

  return (
    <section className="flex h-full min-h-0 flex-col border-l border-white/[0.06] bg-ink-850" data-testid="inspector-panel">
      <div className="flex h-12 shrink-0 items-end gap-1 border-b border-white/[0.06] px-3">
        {TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`inspector-tab-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`relative flex h-12 items-center gap-1.5 px-3 text-xs font-medium transition ${
                active ? 'text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              <Icon size={14} className={active ? 'text-brand-300' : ''} />
              {item.label}
              {counts[item.id] !== null && (
                <span className="rounded bg-white/[0.06] px-1 text-[9px] tabular-nums text-zinc-500">{counts[item.id]}</span>
              )}
              {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-brand-400" />}
            </button>
          );
        })}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'clip' && <ClipPanel />}
        {tab === 'subtitle' && <SubtitlePanel />}
        {tab === 'bgm' && <MusicPanel onUpload={onUpload} />}
      </div>
    </section>
  );
}