import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { ExportQuality } from '../types/editor';
import { formatBytes, formatPreciseTime, sanitizeFilename } from '../lib/format';
import { ASPECT_RATIO_VALUES, totalDuration } from '../lib/timeline';
import {
  RenderCancelledError,
  createRenderJob,
  dimensionsFor,
  getBrowserRenderBackend,
  type RenderJob,
  type RenderProgress,
} from '../render';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';

interface ExportModalProps {
  onClose: () => void;
}

interface ExportResult {
  url: string;
  size: number;
  filename: string;
}

const PHASE_LABEL: Record<RenderProgress['phase'], string> = {
  preparing: '准备素材',
  'loading-engine': '加载渲染核心',
  'writing-media': '写入媒体文件',
  probing: '分析音轨',
  rendering: '合成画面与音轨',
  finalizing: '封装 MP4',
  done: '导出完成',
};

const QUALITY_OPTIONS: { value: ExportQuality; title: string; subtitle: string; tag: string }[] = [
  { value: '480p', title: '流畅 480p', subtitle: '导出更快、占用更低', tag: '手机 / 长视频推荐' },
  { value: '720p', title: '高清 720p', subtitle: '细节更清晰，耗时更长', tag: '电脑推荐' },
];

function buildFilename(projectName: string, quality: ExportQuality): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `${sanitizeFilename(projectName)}_${quality}_${stamp}.mp4`;
}

export function ExportModal({ onClose }: ExportModalProps) {
  const clips = useEditorStore((s) => s.clips);
  const assets = useEditorStore((s) => s.assets);
  const subtitles = useEditorStore((s) => s.subtitles);
  const bgm = useEditorStore((s) => s.bgm);
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const storeQuality = useEditorStore((s) => s.exportQuality);
  const setExportQuality = useEditorStore((s) => s.setExportQuality);
  const projectName = useEditorStore((s) => s.projectName);

  const [quality, setQuality] = useState<ExportQuality>(storeQuality);
  const [status, setStatus] = useState<'idle' | 'running' | 'done' | 'error' | 'cancelled'>('idle');
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<RenderProgress>({ phase: 'preparing', progress: 0, detail: '' });
  const [logs, setLogs] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const mountedRef = useRef(true);
  const runningRef = useRef(false);
  const startedAtRef = useRef(0);
  const jobRef = useRef<RenderJob | null>(null);
  const resultUrlRef = useRef<string | null>(null);

  const duration = totalDuration(clips);
  const bgmAsset = bgm ? assets.find((asset) => asset.id === bgm.assetId) : undefined;
  const subCount = subtitles.filter((cue) => cue.text.trim()).length;
  const dims = dimensionsFor(aspectRatio, quality);
  const running = status === 'running';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (runningRef.current) {
        getBrowserRenderBackend().cancel();
        runningRef.current = false;
      }
      if (resultUrlRef.current) {
        URL.revokeObjectURL(resultUrlRef.current);
        resultUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setElapsed((performance.now() - startedAtRef.current) / 1000);
    }, 250);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !runningRef.current) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const chooseQuality = (next: ExportQuality) => {
    if (running) return;
    setQuality(next);
    setExportQuality(next);
  };

  const replaceResult = (next: ExportResult | null) => {
    if (resultUrlRef.current) {
      URL.revokeObjectURL(resultUrlRef.current);
      resultUrlRef.current = null;
    }
    if (next) resultUrlRef.current = next.url;
    setResult(next);
  };

  const beginExport = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setCancelling(false);
    setError(null);
    replaceResult(null);
    setLogs([]);
    setProgress({ phase: 'preparing', progress: 0.01, detail: '正在准备导出任务…' });
    setStatus('running');
    startedAtRef.current = performance.now();
    setElapsed(0);

    let job: RenderJob;
    try {
      job = createRenderJob(useEditorStore.getState(), quality);
      jobRef.current = job;
    } catch (jobError) {
      runningRef.current = false;
      const message = jobError instanceof Error ? jobError.message : '无法准备导出任务';
      setError(message);
      setStatus('error');
      return;
    }

    try {
      const backend = getBrowserRenderBackend();
      const blob = await backend.render(job, {
        onProgress: (next) => {
          if (!mountedRef.current) return;
          setProgress(next);
        },
        onLog: (line) => {
          if (!mountedRef.current) return;
          setLogs((prev) => {
            const next = [...prev, line];
            return next.length > 80 ? next.slice(next.length - 80) : next;
          });
        },
      });
      if (!mountedRef.current) return;
      const url = URL.createObjectURL(blob);
      const filename = buildFilename(job.projectName, job.quality);
      replaceResult({ url, size: blob.size, filename });
      setProgress({ phase: 'done', progress: 1, detail: 'MP4 已生成，可以预览和下载' });
      setStatus('done');
      runningRef.current = false;
      toast('MP4 导出完成，已可预览和下载', 'success');
    } catch (renderError) {
      if (!mountedRef.current) return;
      runningRef.current = false;
      setCancelling(false);
      if (renderError instanceof RenderCancelledError) {
        setStatus('cancelled');
        setProgress({ phase: 'preparing', progress: 0, detail: '导出已取消' });
        toast('已取消导出，时间轴内容未受影响', 'info');
      } else {
        const message = renderError instanceof Error ? renderError.message : '未知错误';
        setError(message);
        setStatus('error');
        toast('导出失败，请查看错误提示', 'error');
      }
    }
  };

  const cancelExport = () => {
    if (!runningRef.current) return;
    setCancelling(true);
    getBrowserRenderBackend().cancel();
  };

  const handleClose = () => {
    if (runningRef.current) return;
    onClose();
  };

  const percent = Math.round(Math.min(1, Math.max(0, progress.progress)) * 100);
  const circumference = 2 * Math.PI * 52;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/80 p-0 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="导出 MP4"
      data-testid="export-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !running) onClose();
      }}
    >
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden border-white/[0.08] bg-ink-850 shadow-2xl sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-2xl sm:border">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500/15 text-brand-300">
              <Download size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">导出 MP4</h2>
              <p className="mt-0.5 text-[11px] text-zinc-500">H.264 + AAC · 在浏览器本地合成，素材不上传</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={running}
            className="icon-btn"
            aria-label="关闭导出"
            data-testid="close-export"
          >
            <X size={18} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
          {status === 'idle' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-[0.08em] text-zinc-500">成片概览</p>
                    <h3 className="mt-1 truncate text-[15px] font-semibold text-zinc-100">{projectName.trim() || '未命名项目'}</h3>
                  </div>
                  <span className="pill shrink-0">{ASPECT_RATIO_VALUES[aspectRatio].label}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { label: '时长', value: formatPreciseTime(duration) },
                    { label: '画面片段', value: `${clips.length} 段` },
                    { label: '字幕', value: subCount ? `${subCount} 条` : '无' },
                    { label: '配乐', value: bgmAsset ? bgmAsset.name : '无' },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg bg-black/20 px-2.5 py-2">
                      <p className="text-[10px] text-zinc-600">{item.label}</p>
                      <p className="mt-0.5 truncate text-xs font-medium tabular-nums text-zinc-200" title={item.value}>
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <p className="field-label">选择清晰度</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {QUALITY_OPTIONS.map((option) => {
                    const optionDims = dimensionsFor(aspectRatio, option.value);
                    const active = quality === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        data-testid={`quality-${option.value}`}
                        aria-pressed={active}
                        onClick={() => chooseQuality(option.value)}
                        className={`rounded-xl border p-3 text-left transition ${
                          active
                            ? 'border-brand-400/60 bg-brand-500/[0.12] shadow-[0_0_0_1px_rgba(124,92,255,0.18)]'
                            : 'border-white/[0.07] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-[13px] font-semibold ${active ? 'text-white' : 'text-zinc-200'}`}>
                            {option.title}
                          </span>
                          <span
                            className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                              active ? 'border-brand-300 bg-brand-500' : 'border-white/20'
                            }`}
                          >
                            {active && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-500">{option.subtitle}</p>
                        <div className="mt-2 flex items-center justify-between gap-2 text-[10px]">
                          <span className="font-mono tabular-nums text-zinc-400">
                            {optionDims.width}×{optionDims.height} · 30fps
                          </span>
                          <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-zinc-500">{option.tag}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-300/80" />
                <div className="text-[11px] leading-5 text-zinc-500">
                  <p className="font-medium text-zinc-300">本地 FFmpeg 渲染 · 无需上传素材</p>
                  <p className="mt-0.5">
                    首次导出会加载约 31 MB 的渲染核心，之后复用。短视频通常十几秒到数分钟完成；手机或长视频建议选择 480p。导出期间请保持页面在前台。
                  </p>
                </div>
              </div>

              {clips.length === 0 && (
                <div className="flex items-center gap-2 rounded-lg border border-amber-400/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-100/90">
                  <AlertTriangle size={14} />
                  时间轴上还没有画面片段，请先上传视频或图片。
                </div>
              )}
            </div>
          )}

          {status === 'running' && (
            <div className="flex flex-col items-center py-2" data-testid="export-running">
              <div className="relative h-[132px] w-[132px]">
                <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
                  <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.07)" strokeWidth="8" />
                  <circle
                    cx="60"
                    cy="60"
                    r="52"
                    fill="none"
                    stroke="url(#progress-gradient)"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference * (1 - Math.min(1, Math.max(0, progress.progress)))}
                    className="transition-[stroke-dashoffset] duration-300"
                  />
                  <defs>
                    <linearGradient id="progress-gradient" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#ff9a6b" />
                      <stop offset="55%" stopColor="#c46cff" />
                      <stop offset="100%" stopColor="#7c5cff" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono text-2xl font-bold tabular-nums text-white" data-testid="export-percent">
                    {percent}%
                  </span>
                  <span className="mt-0.5 text-[10px] uppercase tracking-wider text-zinc-500">exporting</span>
                </div>
              </div>

              <p className="mt-4 text-center text-sm font-semibold text-zinc-100" data-testid="export-phase">
                {cancelling ? '正在取消导出…' : PHASE_LABEL[progress.phase]}
              </p>
              <p className="mt-1 min-h-[20px] text-center text-xs leading-5 text-zinc-500" data-testid="export-detail">
                {progress.detail ?? '正在处理…'}
              </p>
              <p className="mt-1 font-mono text-[11px] tabular-nums text-zinc-600">
                已用时 {elapsed.toFixed(1)} 秒 · {quality === '720p' ? '高清 720p' : '流畅 480p'} · {dims.width}×{dims.height}
              </p>

              <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-ember-500 via-fuchsia-500 to-brand-500 transition-[width] duration-300"
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div className="mt-4 w-full rounded-lg border border-white/[0.05] bg-black/25 px-3 py-2 text-[10px] leading-4 text-zinc-600">
                <div className="flex gap-2">
                  <span className="w-12 shrink-0 text-zinc-500">日志</span>
                  <span className="min-w-0 flex-1 truncate font-mono">
                    {logs.length ? logs[logs.length - 1] : '等待 FFmpeg 输出…'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                data-testid="cancel-export"
                onClick={cancelExport}
                disabled={cancelling}
                className="btn-secondary mt-4 px-4"
              >
                {cancelling ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                {cancelling ? '正在取消…' : '取消导出'}
              </button>
            </div>
          )}

          {status === 'done' && result && (
            <div className="space-y-4" data-testid="export-done">
              <div className="flex items-center gap-2.5 rounded-xl border border-emerald-400/20 bg-emerald-500/[0.08] px-3.5 py-3">
                <CheckCircle2 size={18} className="shrink-0 text-emerald-300" />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-emerald-50">MP4 已导出完成</p>
                  <p className="mt-0.5 truncate text-[11px] text-emerald-100/55">{result.filename}</p>
                </div>
              </div>

              <div className="flex justify-center rounded-xl bg-black/45 p-3">
                <video
                  data-testid="export-preview"
                  src={result.url}
                  controls
                  playsInline
                  className="max-h-[300px] w-auto max-w-full rounded-lg bg-black object-contain shadow-lg"
                  style={{ aspectRatio: `${dims.width} / ${dims.height}` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: '分辨率', value: `${dims.width}×${dims.height}` },
                  { label: '时长', value: formatPreciseTime(duration) },
                  { label: '大小', value: formatBytes(result.size) },
                  { label: '格式', value: 'MP4 · H.264' },
                ].map((item) => (
                  <div key={item.label} className="rounded-lg border border-white/[0.06] bg-white/[0.025] px-2.5 py-2">
                    <p className="text-[10px] text-zinc-600">{item.label}</p>
                    <p className="mt-0.5 truncate text-xs font-semibold tabular-nums text-zinc-200">{item.value}</p>
                  </div>
                ))}
              </div>

              <p className="text-center text-[11px] leading-5 text-zinc-500">
                可在上方直接预览成片。点击下载后，文件会保存到设备的下载目录；关闭此窗口前请先完成下载。
              </p>
            </div>
          )}

          {status === 'error' && (
            <div className="space-y-4" data-testid="export-error">
              <div className="flex flex-col items-center rounded-xl border border-rose-400/20 bg-rose-500/[0.07] px-4 py-6 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/15 text-rose-300">
                  <XCircle size={22} />
                </div>
                <p className="mt-3 text-sm font-semibold text-rose-50">导出没有完成</p>
                <p className="mt-1.5 max-w-[460px] break-words text-xs leading-5 text-rose-100/70" data-testid="export-error-message">
                  {error}
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3.5 text-[11px] leading-5 text-zinc-500">
                <p className="font-medium text-zinc-300">可以这样排查</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>把疑似无法预览的视频转为 H.264 / AAC 的 MP4 后重新上传。</li>
                  <li>选择 480p 或缩短时间轴后再试；长视频对手机内存压力更大。</li>
                  <li>确认浏览器为最新版 Chrome / Edge / Safari，并关闭占用内存较多的标签页。</li>
                </ul>
              </div>
              {logs.length > 0 && (
                <details className="rounded-xl border border-white/[0.06] bg-black/25 px-3.5 py-2.5 text-[11px] text-zinc-500">
                  <summary className="cursor-pointer select-none text-zinc-400">查看 FFmpeg 日志（最后 {Math.min(logs.length, 12)} 行）</summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-4 text-zinc-600">
                    {logs.slice(-12).join('\n')}
                  </pre>
                </details>
              )}
            </div>
          )}

          {status === 'cancelled' && (
            <div className="flex flex-col items-center rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-10 text-center" data-testid="export-cancelled">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.05] text-zinc-400">
                <X size={21} />
              </div>
              <p className="mt-3 text-sm font-semibold text-zinc-200">已取消本次导出</p>
              <p className="mt-1.5 text-xs leading-5 text-zinc-500">时间轴和素材都没有变化，可以调整后重新导出。</p>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-ink-900/50 px-4 py-3 sm:px-5">
          {status === 'idle' && (
            <>
              <button type="button" onClick={handleClose} className="btn-ghost">
                取消
              </button>
              <button
                type="button"
                data-testid="start-export"
                onClick={beginExport}
                disabled={clips.length === 0}
                className="btn-primary px-4 py-2.5"
              >
                <Sparkles size={15} />
                开始导出 MP4
              </button>
            </>
          )}
          {status === 'running' && (
            <span className="text-[11px] text-zinc-600">导出期间可以取消；关闭页面会中断当前任务。</span>
          )}
          {status === 'done' && result && (
            <>
              <button type="button" onClick={onClose} className="btn-secondary">
                继续剪辑
              </button>
              <a
                href={result.url}
                download={result.filename}
                data-testid="download-export"
                className="btn-primary px-4 py-2.5 no-underline"
              >
                <Download size={15} />
                下载 MP4（{formatBytes(result.size)}）
              </a>
            </>
          )}
          {status === 'error' && (
            <>
              <button type="button" onClick={onClose} className="btn-ghost">
                关闭
              </button>
              <button type="button" data-testid="retry-export" onClick={beginExport} className="btn-primary px-4">
                <RotateCcw size={14} />
                重试导出
              </button>
            </>
          )}
          {status === 'cancelled' && (
            <>
              <button type="button" onClick={onClose} className="btn-ghost">
                关闭
              </button>
              <button type="button" data-testid="retry-export" onClick={beginExport} className="btn-primary px-4">
                <RotateCcw size={14} />
                重新导出
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}