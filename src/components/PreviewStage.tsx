import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Film, Image as ImageIcon, Music2, Play, Plus, Sparkles, UploadCloud } from 'lucide-react';
import { useElementSize } from '../hooks/useElementSize';
import { clamp, formatPreciseTime } from '../lib/format';
import { ASPECT_RATIO_VALUES, findClipAtTime, totalDuration } from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';

interface PreviewStageProps {
  onUpload: () => void;
  onFiles: (files: File[]) => void;
}

export function PreviewStage({ onUpload, onFiles }: PreviewStageProps) {
  const clips = useEditorStore((s) => s.clips);
  const assets = useEditorStore((s) => s.assets);
  const subtitles = useEditorStore((s) => s.subtitles);
  const bgm = useEditorStore((s) => s.bgm);
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const currentTime = useEditorStore((s) => s.currentTime);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const seekVersion = useEditorStore((s) => s.seekVersion);

  const { ref: areaRef, size } = useElementSize<HTMLDivElement>();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [mediaErrorClipId, setMediaErrorClipId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const assetMap = new Map(assets.map((asset) => [asset.id, asset]));
  const activeSpan = findClipAtTime(clips, currentTime);
  const activeClip = activeSpan?.clip ?? null;
  const activeAsset = activeClip ? assetMap.get(activeClip.assetId) : undefined;
  const bgmAsset = bgm ? assetMap.get(bgm.assetId) : undefined;
  const activeCues = subtitles.filter(
    (cue) => cue.text.trim() && currentTime >= cue.start && currentTime < cue.end,
  );

  const ar = ASPECT_RATIO_VALUES[aspectRatio];
  const pad = size.width < 640 ? 16 : 40;
  const stageWidth = Math.max(
    0,
    Math.min(Math.max(0, size.width - pad), Math.max(0, size.height - pad) * ar.ratio),
  );
  const stageHeight = stageWidth / ar.ratio;

  const activeClipRef = useRef(activeClip);
  activeClipRef.current = activeClip;

  const syncVideo = useCallback((force = false) => {
    const clip = activeClipRef.current;
    const video = videoRef.current;
    if (!clip || clip.kind !== 'video' || !video) return;
    const state = useEditorStore.getState();
    const span = findClipAtTime(state.clips, state.currentTime);
    if (!span || span.clip.id !== clip.id) return;
    let target = span.clip.trimStart + (state.currentTime - span.start);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      target = clamp(target, 0, Math.max(0, video.duration - 0.02));
    }
    if (video.readyState >= 1) {
      if (force || Math.abs(video.currentTime - target) > 0.28) {
        try {
          video.currentTime = target;
        } catch {
          /* 元数据尚未就绪时忽略，loadedmetadata 会再次同步 */
        }
      }
      video.volume = clamp(span.clip.volume, 0, 1);
      if (state.isPlaying) {
        if (video.paused) void video.play().catch(() => undefined);
      } else if (!video.paused) {
        video.pause();
      }
    }
  }, []);

  useEffect(() => {
    syncVideo(true);
  }, [activeClip?.id, isPlaying, seekVersion, syncVideo]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => syncVideo(false), 1200);
    return () => window.clearInterval(timer);
  }, [isPlaying, syncVideo]);

  useEffect(() => {
    setMediaErrorClipId(null);
  }, [activeClip?.id]);

  const bgmRef = useRef({ bgm, bgmAsset });
  bgmRef.current = { bgm, bgmAsset };

  const syncBgm = useCallback((force = false) => {
    const audio = audioRef.current;
    const { bgm: config, bgmAsset: asset } = bgmRef.current;
    if (!audio || !config || !asset) return;
    const state = useEditorStore.getState();
    const assetDuration = asset.duration;
    let target = state.currentTime;
    if (config.loop && assetDuration > 0) {
      target %= assetDuration;
    } else if (assetDuration > 0 && target >= assetDuration - 0.02) {
      audio.pause();
      return;
    }
    audio.loop = config.loop;
    audio.volume = clamp(config.volume, 0, 1);
    if (audio.readyState >= 1) {
      const shouldSeek =
        force || Math.abs(audio.currentTime - target) > 0.35 || (!config.loop && target < 0.04);
      if (shouldSeek) {
        try {
          audio.currentTime = target;
        } catch {
          /* noop */
        }
      }
      if (state.isPlaying) {
        if (audio.paused) void audio.play().catch(() => undefined);
      } else if (!audio.paused) {
        audio.pause();
      }
    }
  }, []);

  useEffect(() => {
    syncBgm(true);
  }, [bgm?.assetId, bgm?.loop, bgm?.volume, isPlaying, seekVersion, syncBgm]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => syncBgm(false), 1200);
    return () => window.clearInterval(timer);
  }, [isPlaying, syncBgm]);

  if (clips.length === 0) {
    return (
      <div
        ref={areaRef}
        data-testid="preview-empty"
        className={`dot-grid relative flex min-h-0 flex-1 flex-col items-center justify-center px-5 text-center transition ${
          dragOver ? 'ring-2 ring-inset ring-brand-400/70' : ''
        }`}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) {
            event.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          onFiles(Array.from(event.dataTransfer.files ?? []));
        }}
      >
        <div className="relative mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-gradient-to-br from-brand-500/25 via-ember-500/15 to-transparent shadow-glow">
          <Film size={28} className="text-brand-300" />
          <span className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-ink-700 shadow-lg">
            <Sparkles size={13} className="text-amber-300" />
          </span>
        </div>
        <h2 className="text-[17px] font-semibold tracking-tight text-zinc-100 lg:text-xl">
          把素材拖进来，开始剪片
        </h2>
        <p className="mt-1.5 max-w-[420px] text-xs leading-5 text-zinc-500 lg:text-sm">
          支持多段视频、图片和背景音乐。上传后即可裁剪、分割、拖拽排序，并在浏览器里直接导出 MP4。
        </p>
        <button type="button" onClick={onUpload} data-testid="empty-upload" className="btn-primary mt-5 px-4 py-2.5">
          <Plus size={16} />
          上传视频 / 图片 / 音乐
        </button>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-zinc-600">
          <span className="inline-flex items-center gap-1">
            <Film size={12} /> MP4 · WebM · MOV
          </span>
          <span className="inline-flex items-center gap-1">
            <ImageIcon size={12} /> JPG · PNG · WebP
          </span>
          <span className="inline-flex items-center gap-1">
            <Music2 size={12} /> MP3 · WAV · M4A
          </span>
        </div>
        {isPlaying && null}
      </div>
    );
  }

  const designWidth = ar.designWidth;
  const previewScale = stageWidth / designWidth;
  const hasVisualError = activeClip?.id === mediaErrorClipId;

  return (
    <div ref={areaRef} className="dot-grid relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
      {stageWidth > 0 && (
        <div
          data-testid="preview-stage"
          data-ratio={aspectRatio}
          className="relative overflow-hidden rounded-xl bg-black shadow-[0_24px_70px_-28px_rgba(0,0,0,0.95)] ring-1 ring-white/10"
          style={{ width: stageWidth, height: stageHeight }}
        >
          {activeClip?.kind === 'video' && activeAsset && (
            <video
              key={activeClip.id}
              ref={videoRef}
              data-testid="preview-video"
              src={activeAsset.url}
              poster={activeAsset.thumbnail}
              playsInline
              preload="auto"
              className="h-full w-full object-contain"
              onLoadedMetadata={() => syncVideo(true)}
              onCanPlay={() => syncVideo(true)}
              onError={() => setMediaErrorClipId(activeClip.id)}
            />
          )}
          {activeClip?.kind === 'image' && activeAsset && (
            <img
              src={activeAsset.url}
              alt={activeAsset.name}
              draggable={false}
              className="h-full w-full select-none object-contain"
            />
          )}
          {!activeAsset && (
            <div className="flex h-full w-full items-center justify-center text-xs text-zinc-500">
              素材不可用
            </div>
          )}
          {hasVisualError && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/75 px-4 text-center">
              <AlertCircle size={22} className="text-amber-300" />
              <p className="text-xs leading-5 text-zinc-200">浏览器无法预览此视频的编码</p>
              <p className="max-w-[260px] text-[11px] leading-4 text-zinc-500">
                可尝试导出，FFmpeg 可能仍能解码；若失败请转为 H.264 MP4 后重新上传。
              </p>
            </div>
          )}

          {activeCues.map((cue) => {
            const positionStyle =
              cue.position === 'top'
                ? { top: '7%' }
                : cue.position === 'middle'
                  ? { top: '50%', transform: 'translateY(-50%)' }
                  : { bottom: '8%' };
            const fontSize = Math.max(9, cue.fontSize * previewScale);
            return (
              <div
                key={cue.id}
                className="pointer-events-none absolute inset-x-0 z-20 flex justify-center px-[6%]"
                style={positionStyle}
              >
                <div
                  className="max-w-[90%] whitespace-pre-wrap break-words rounded-[0.35em] bg-black/60 text-center font-bold shadow-sm"
                  style={{
                    fontSize,
                    lineHeight: 1.32,
                    padding: '0.24em 0.55em',
                    color: cue.color,
                    textShadow: '0 1px 2px rgba(0,0,0,0.5)',
                  }}
                >
                  {cue.text}
                </div>
              </div>
            );
          })}

          <div className="pointer-events-none absolute left-2 top-2 z-10 flex max-w-[72%] items-center gap-1.5 rounded-md bg-black/45 px-2 py-1 text-[10px] text-white/70 backdrop-blur-sm">
            {activeClip?.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}
            <span className="truncate">{activeClip?.name}</span>
          </div>
          <div className="pointer-events-none absolute right-2 top-2 z-10 rounded-md bg-black/45 px-2 py-1 text-[10px] font-medium tabular-nums text-white/65 backdrop-blur-sm">
            {formatPreciseTime(currentTime)}
          </div>
        </div>
      )}

      {bgmAsset && (
        <audio
          key={bgmAsset.id}
          ref={audioRef}
          src={bgmAsset.url}
          preload="auto"
          className="hidden"
          onLoadedMetadata={() => syncBgm(true)}
          onCanPlay={() => syncBgm(true)}
        />
      )}

      {clips.length > 0 && totalDuration(clips) > 0 && !isPlaying && (
        <button
          type="button"
          onClick={() => useEditorStore.getState().togglePlay()}
          className="absolute inset-0 z-10 m-auto flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white opacity-0 backdrop-blur-sm transition hover:scale-105 hover:bg-black/70 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          aria-label="播放预览"
        >
          <Play size={20} fill="currentColor" className="ml-0.5" />
        </button>
      )}
    </div>
  );
}

/** 备用：当舞台外需要展示“导入中”占位时可复用的图标。 */
export function UploadingGlyph() {
  return <UploadCloud size={18} className="animate-pulse text-brand-300" />;
}