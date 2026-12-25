import { Pause, Play, RectangleHorizontal, Square, RectangleVertical } from 'lucide-react';
import type { AspectRatio } from '../types/editor';
import { formatPreciseTime } from '../lib/format';
import { ASPECT_RATIOS, totalDuration } from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';

const RATIO_META: Record<AspectRatio, { icon: typeof Square; title: string }> = {
  '9:16': { icon: RectangleVertical, title: '竖屏 9:16' },
  '16:9': { icon: RectangleHorizontal, title: '横屏 16:9' },
  '1:1': { icon: Square, title: '方形 1:1' },
};

export function TransportBar() {
  const clips = useEditorStore((s) => s.clips);
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const duration = totalDuration(clips);

  return (
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-t border-white/[0.06] bg-ink-900/80 px-3 backdrop-blur lg:h-14 lg:px-5">
      <button
        type="button"
        data-testid="play-toggle"
        onClick={togglePlay}
        disabled={duration <= 0}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 text-white shadow-[0_6px_18px_-8px_rgba(124,92,255,0.9)] transition hover:bg-brand-400 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30 lg:h-10 lg:w-10"
        aria-label={isPlaying ? '暂停' : '播放'}
      >
        {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-0.5" />}
      </button>

      <div className="min-w-0 flex-1">
        <div data-testid="time-display" className="flex items-baseline gap-1 font-mono text-[12px] tabular-nums text-zinc-200 lg:text-[13px]">
          <span>{formatPreciseTime(currentTime)}</span>
          <span className="text-zinc-600">/</span>
          <span className="text-zinc-500">{formatPreciseTime(duration)}</span>
        </div>
        <div className="mt-0.5 hidden items-center gap-1.5 text-[10px] text-zinc-600 lg:flex">
          <span className="inline-flex h-4 items-center rounded border border-white/10 px-1 text-[9px]">空格</span>
          播放 / 暂停
          <span className="mx-1 text-zinc-800">·</span>
          <span className="inline-flex h-4 items-center rounded border border-white/10 px-1 text-[9px]">Delete</span>
          删除选中
        </div>
      </div>

      <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-black/25 p-1" role="group" aria-label="画面比例">
        {ASPECT_RATIOS.map((ratio) => {
          const meta = RATIO_META[ratio];
          const Icon = meta.icon;
          const active = ratio === aspectRatio;
          return (
            <button
              key={ratio}
              type="button"
              data-testid={`ratio-${ratio.replace(':', 'x')}`}
              title={meta.title}
              aria-pressed={active}
              onClick={() => setAspectRatio(ratio)}
              className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold transition lg:h-8 lg:px-2.5 lg:text-xs ${
                active
                  ? 'bg-white/[0.11] text-white shadow-sm ring-1 ring-white/10'
                  : 'text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-200'
              }`}
            >
              <Icon size={13} className={active ? 'text-brand-300' : ''} />
              <span>{ratio}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}