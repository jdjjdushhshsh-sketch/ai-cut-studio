import { useRef, useState } from 'react';
import {
  Check,
  Film,
  Image as ImageIcon,
  Loader2,
  Music2,
  Plus,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { formatBytes, formatDuration } from '../lib/format';
import { assetDurationLabel } from '../lib/media';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';

interface MediaPanelProps {
  onUpload: () => void;
  onFiles: (files: File[]) => void;
  importingLabel?: string | null;
}

const KIND_LABEL = { video: '视频', image: '图片', audio: '音乐' } as const;

export function MediaPanel({ onUpload, onFiles, importingLabel }: MediaPanelProps) {
  const assets = useEditorStore((s) => s.assets);
  const clips = useEditorStore((s) => s.clips);
  const bgm = useEditorStore((s) => s.bgm);
  const addClipFromAsset = useEditorStore((s) => s.addClipFromAsset);
  const setBgm = useEditorStore((s) => s.setBgm);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);

  const handleRemove = (assetId: string) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    const usedByClip = clips.some((c) => c.assetId === assetId);
    const usedByBgm = bgm?.assetId === assetId;
    if (usedByClip || usedByBgm) {
      const confirmed = window.confirm(
        `「${asset.name}」正在时间轴中使用。移除后会同时删除相关片段${usedByBgm ? '并取消配乐' : ''}，是否继续？`,
      );
      if (!confirmed) return;
    }
    removeAsset(assetId);
    toast(`已移除素材「${asset.name}」`, 'info');
  };

  const handleAdd = (assetId: string) => {
    const result = addClipFromAsset(assetId);
    if (!result.ok) toast(result.message ?? '无法添加素材', 'warning');
  };

  return (
    <section
      className={`flex h-full min-h-0 flex-col bg-ink-850 transition ${dragOver ? 'bg-brand-500/[0.07]' : ''}`}
      data-testid="media-panel"
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        dragDepth.current += 1;
        setDragOver(true);
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
      }}
      onDragLeave={(event) => {
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragOver(false);
        }
      }}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragOver(false);
        const files = Array.from(event.dataTransfer.files ?? []);
        if (files.length) onFiles(files);
      }}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.06] px-3.5">
        <div className="flex items-center gap-2">
          <h2 className="text-[13px] font-semibold text-zinc-100">素材库</h2>
          <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-400">
            {assets.length}
          </span>
        </div>
        <button type="button" onClick={onUpload} data-testid="media-upload" className="btn-secondary px-2.5 py-1.5 text-xs">
          <Plus size={14} />
          上传
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <button
          type="button"
          onClick={onUpload}
          className={`group mb-3 flex w-full items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5 text-left transition ${
            dragOver
              ? 'border-brand-400 bg-brand-500/15'
              : 'border-white/[0.1] bg-white/[0.015] hover:border-brand-400/50 hover:bg-brand-500/[0.06]'
          }`}
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500/15 text-brand-300">
            {importingLabel ? <Loader2 size={15} className="animate-spin" /> : <UploadCloud size={15} />}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-medium text-zinc-200">
              {importingLabel ?? '点击上传，或拖入素材'}
            </span>
            <span className="mt-0.5 block text-[10px] text-zinc-500">视频 / 图片 / 音乐，可多选</span>
          </span>
        </button>

        {assets.length === 0 ? (
          <div className="flex flex-col items-center rounded-xl border border-white/[0.05] bg-black/10 px-4 py-9 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/[0.04] text-zinc-600">
              <Film size={18} />
            </div>
            <p className="mt-3 text-xs font-medium text-zinc-400">素材库还是空的</p>
            <p className="mt-1 text-[11px] leading-4 text-zinc-600">
              上传视频或图片会自动加入时间轴，音乐可在素材卡片上一键设为配乐。
            </p>
          </div>
        ) : (
          <ul className="space-y-2" data-testid="asset-list">
            {assets.map((asset, index) => {
              const selectedBgm = bgm?.assetId === asset.id;
              const clipCount = clips.filter((c) => c.assetId === asset.id).length;
              return (
                <li
                  key={asset.id}
                  data-testid="asset-card"
                  data-kind={asset.kind}
                  data-name={asset.name}
                  className={`group flex gap-2.5 rounded-xl border p-2 transition ${
                    selectedBgm
                      ? 'border-brand-400/40 bg-brand-500/[0.08]'
                      : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.12] hover:bg-white/[0.035]'
                  }`}
                >
                  <div
                    className={`relative flex h-[52px] w-[68px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/[0.06] ${
                      asset.kind === 'video'
                        ? 'bg-gradient-to-br from-indigo-500/25 to-violet-900/40 text-indigo-200'
                        : asset.kind === 'image'
                          ? 'bg-gradient-to-br from-amber-500/20 to-rose-900/30 text-amber-200'
                          : 'bg-gradient-to-br from-emerald-500/20 to-teal-900/30 text-emerald-200'
                    }`}
                  >
                    {asset.thumbnail ? (
                      <img src={asset.thumbnail} alt="" className="h-full w-full object-cover" draggable={false} />
                    ) : asset.kind === 'video' ? (
                      <Film size={19} />
                    ) : asset.kind === 'image' ? (
                      <ImageIcon size={19} />
                    ) : (
                      <Music2 size={19} />
                    )}
                    <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 py-px text-[9px] font-medium tabular-nums text-white/90 backdrop-blur-sm">
                      {asset.kind === 'audio' ? assetDurationLabel(asset) : asset.kind === 'image' ? '图片' : formatDuration(asset.duration)}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1">
                      <p className="min-w-0 flex-1 truncate text-xs font-medium text-zinc-200" title={asset.name}>
                        {asset.name}
                      </p>
                      <button
                        type="button"
                        title="移除素材"
                        aria-label={`移除素材 ${asset.name}`}
                        data-testid={`asset-remove-${index}`}
                        onClick={() => handleRemove(asset.id)}
                        className="icon-btn -mr-1 -mt-1 h-6 w-6 shrink-0 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-zinc-500">
                      {KIND_LABEL[asset.kind]} · {formatBytes(asset.size)}
                      {asset.kind === 'video' && asset.width ? ` · ${asset.width}×${asset.height}` : ''}
                      {clipCount > 0 ? ` · 时间轴 ${clipCount} 段` : ''}
                    </p>
                    <div className="mt-1.5">
                      {asset.kind === 'audio' ? (
                        <button
                          type="button"
                          data-testid={`asset-bgm-${index}`}
                          onClick={() => (selectedBgm ? setBgm(null) : setBgm(asset.id))}
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
                            selectedBgm
                              ? 'bg-brand-500/20 text-brand-200 ring-1 ring-brand-400/30'
                              : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]'
                          }`}
                        >
                          {selectedBgm ? <Check size={11} /> : <Music2 size={11} />}
                          {selectedBgm ? '已设为配乐' : '设为配乐'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid={`asset-add-${index}`}
                          onClick={() => handleAdd(asset.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 transition hover:bg-brand-500/20 hover:text-brand-200"
                        >
                          <Plus size={11} />
                          加入时间轴
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <footer className="shrink-0 border-t border-white/[0.05] px-3.5 py-2 text-[10px] leading-4 text-zinc-600">
        文件只在本机浏览器处理，不会上传到服务器。
      </footer>
    </section>
  );
}