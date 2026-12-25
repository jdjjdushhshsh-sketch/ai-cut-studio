import { useCallback, useEffect, useRef, useState } from 'react';
import { Captions, Film, Music2, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { MobilePanel as MobilePanelId } from './types/editor';
import { createMediaAsset } from './lib/media';
import { restoreLastProject, saveCurrentProject } from './lib/projectActions';
import { saveMediaFile } from './lib/storage';
import { usePlaybackClock } from './hooks/usePlaybackClock';
import { useEditorStore } from './store/editorStore';
import { toast } from './store/toastStore';
import { TopBar } from './components/TopBar';
import { MediaPanel } from './components/MediaPanel';
import { PreviewStage } from './components/PreviewStage';
import { TransportBar } from './components/TransportBar';
import { InspectorPanel, ClipPanel, SubtitlePanel, MusicPanel } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { ProjectsModal } from './components/ProjectsModal';
import { AiEditModal } from './components/AiEditModal';
import { ExportModal } from './components/ExportModal';
import { Toaster } from './components/Toaster';

interface UploadState {
  total: number;
  done: number;
  name: string;
}

const MOBILE_TABS: { id: MobilePanelId; label: string; icon: typeof Film }[] = [
  { id: 'media', label: '素材', icon: Film },
  { id: 'clip', label: '片段', icon: SlidersHorizontal },
  { id: 'subtitle', label: '字幕', icon: Captions },
  { id: 'bgm', label: '配乐', icon: Music2 },
];

const ACCEPT =
  'video/*,image/*,audio/*,.mp4,.m4v,.mov,.webm,.mkv,.mp3,.wav,.m4a,.aac,.flac,.ogg,.oga,.opus,.jpg,.jpeg,.png,.webp,.gif,.avif';

export default function App() {
  const isBooting = useEditorStore((s) => s.isBooting);
  const mobilePanel = useEditorStore((s) => s.mobilePanel);
  const setMobilePanel = useEditorStore((s) => s.setMobilePanel);
  const hasUnsavedChanges = useEditorStore((s) => s.hasUnsavedChanges);

  const [projectsOpen, setProjectsOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadingRef = useRef(false);

  usePlaybackClock();

  /* ------------------------------- bootstrap ------------------------------- */

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await restoreLastProject();
      } catch {
        /* 没有可恢复项目或 IndexedDB 不可用时使用空白项目 */
      } finally {
        if (alive) useEditorStore.getState().setBooting(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* --------------------------------- upload -------------------------------- */

  const openFilePicker = useCallback(() => {
    if (uploadingRef.current) {
      toast('素材正在导入中，请稍候…', 'info');
      return;
    }
    fileInputRef.current?.click();
  }, []);

  const handleFiles = useCallback(async (incoming: File[]) => {
    const files = incoming.filter((file) => file && file.size >= 0);
    if (files.length === 0) return;
    if (uploadingRef.current) {
      toast('素材正在导入中，请稍候…', 'info');
      return;
    }
    uploadingRef.current = true;
    let imported = 0;
    let failed = 0;
    let storageFailed = false;

    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        setUploadState({ total: files.length, done: index, name: file.name });
        try {
          const asset = await createMediaAsset(file);
          useEditorStore.getState().addAsset(asset);
          try {
            if (asset.file) await saveMediaFile(asset.id, asset.file);
          } catch (storageError) {
            storageFailed = true;
            console.warn('[AI Cut Studio] 媒体写入 IndexedDB 失败', storageError);
          }
          imported += 1;
        } catch (error) {
          failed += 1;
          toast(error instanceof Error ? error.message : `无法导入「${file.name}」`, 'error');
        }
        setUploadState({ total: files.length, done: index + 1, name: file.name });
      }
    } finally {
      uploadingRef.current = false;
      setUploadState(null);
    }

    if (imported > 0) {
      toast(
        failed > 0
          ? `已导入 ${imported} 个素材，${failed} 个失败。视频或图片已自动加入时间轴。`
          : `已导入 ${imported} 个素材${imported === 1 ? '' : ''}，视频/图片已加入时间轴`,
        failed > 0 ? 'warning' : 'success',
      );
    }
    if (storageFailed) {
      toast('部分素材未能写入浏览器本地存储，保存项目时可能失败，请检查存储空间。', 'warning');
    }
  }, []);

  /* ------------------------------- shortcuts ------------------------------- */

  const anyModalOpen = projectsOpen || aiOpen || exportOpen;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!anyModalOpen) void saveCurrentProject(true);
        return;
      }
      if (anyModalOpen) return;

      const target = event.target as HTMLElement | null;
      const isTyping =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTyping) return;

      if (event.code === 'Space') {
        // 焦点在真实按钮/链接上时保留浏览器原生激活行为，避免双重触发
        if (target?.closest('button, a')) return;
        event.preventDefault();
        useEditorStore.getState().togglePlay();
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        const state = useEditorStore.getState();
        if (state.selectedClipId) {
          event.preventDefault();
          if (state.deleteClip(state.selectedClipId)) toast('已删除选中片段，素材仍保留在素材库', 'info');
        } else if (state.selectedSubtitleId) {
          event.preventDefault();
          state.deleteSubtitle(state.selectedSubtitleId);
          toast('已删除选中的字幕', 'info');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anyModalOpen]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  const importingLabel = uploadState
    ? `导入中 ${Math.min(uploadState.done + 1, uploadState.total)}/${uploadState.total}`
    : null;

  if (isBooting) {
    return (
      <div className="flex h-[100dvh] flex-col items-center justify-center bg-ink-950 text-zinc-200">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-ember-500 via-fuchsia-500 to-brand-500 shadow-glow">
          <Sparkles size={24} className="text-white" />
        </div>
        <p className="mt-4 text-sm font-semibold tracking-tight">AI Cut Studio</p>
        <p className="mt-1 text-xs text-zinc-500">正在恢复上次的项目…</p>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-ink-950 text-zinc-100">
      <TopBar
        onSave={() => void saveCurrentProject(true)}
        onOpenProjects={() => setProjectsOpen(true)}
        onOpenAi={() => setAiOpen(true)}
        onOpenExport={() => setExportOpen(true)}
        importingLabel={importingLabel}
      />

      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[272px_minmax(0,1fr)_312px] lg:grid-rows-[minmax(0,1fr)_248px] xl:grid-cols-[288px_minmax(0,1fr)_332px]">
        {/* Desktop: media library */}
        <aside className="hidden min-h-0 border-r border-white/[0.07] lg:col-start-1 lg:row-start-1 lg:block">
          <MediaPanel onUpload={openFilePicker} onFiles={(files) => void handleFiles(files)} importingLabel={importingLabel} />
        </aside>

        {/* Preview + transport */}
        <main className="flex h-[33dvh] min-h-[190px] max-h-[360px] shrink-0 flex-col lg:col-start-2 lg:row-start-1 lg:h-auto lg:max-h-none lg:min-h-0">
          <PreviewStage onUpload={openFilePicker} onFiles={(files) => void handleFiles(files)} />
          <TransportBar />
        </main>

        {/* Desktop: inspector */}
        <aside className="hidden min-h-0 lg:col-start-3 lg:row-start-1 lg:block">
          <InspectorPanel onUpload={openFilePicker} />
        </aside>

        {/* Timeline (full width on desktop) */}
        <div className="shrink-0 lg:col-span-3 lg:row-start-2">
          <Timeline />
        </div>

        {/* Mobile: tabbed panel */}
        <section className="flex min-h-0 flex-1 flex-col border-t border-white/[0.07] bg-ink-850 lg:hidden" data-testid="mobile-panel">
          <div className="flex h-10 shrink-0 items-stretch border-b border-white/[0.06] bg-ink-900/60 px-1.5" role="tablist" aria-label="编辑面板">
            {MOBILE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = mobilePanel === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`mobile-tab-${tab.id}`}
                  onClick={() => setMobilePanel(tab.id)}
                  className={`relative flex flex-1 items-center justify-center gap-1.5 text-[11px] font-medium transition ${
                    active ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  <Icon size={14} className={active ? 'text-brand-300' : ''} />
                  {tab.label}
                  {active && <span className="absolute inset-x-4 bottom-0 h-0.5 rounded-full bg-brand-400" />}
                </button>
              );
            })}
          </div>
          <div
            className={`min-h-0 flex-1 ${
              mobilePanel === 'media' ? 'overflow-hidden' : 'overflow-y-auto'
            } safe-bottom`}
          >
            {mobilePanel === 'media' && (
              <MediaPanel onUpload={openFilePicker} onFiles={(files) => void handleFiles(files)} importingLabel={importingLabel} />
            )}
            {mobilePanel === 'clip' && <ClipPanel />}
            {mobilePanel === 'subtitle' && <SubtitlePanel />}
            {mobilePanel === 'bgm' && <MusicPanel onUpload={openFilePicker} />}
          </div>
        </section>
      </div>

      <input
        ref={fileInputRef}
        data-testid="media-input"
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          void handleFiles(files);
        }}
      />

      {projectsOpen && <ProjectsModal onClose={() => setProjectsOpen(false)} />}
      {aiOpen && <AiEditModal onClose={() => setAiOpen(false)} />}
      {exportOpen && <ExportModal onClose={() => setExportOpen(false)} />}
      <Toaster />
    </div>
  );
}