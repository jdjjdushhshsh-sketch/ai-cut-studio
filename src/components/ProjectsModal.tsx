import { useEffect, useState } from 'react';
import {
  Clock3,
  Copy,
  Film,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type { ProjectSnapshot } from '../types/editor';
import { formatDateTime, formatDuration } from '../lib/format';
import {
  deleteProjectById,
  duplicateProjectSnapshot,
  fetchProjectLibrary,
  openProjectById,
  startNewProject,
} from '../lib/projectActions';
import { ASPECT_RATIO_VALUES, totalDuration } from '../lib/timeline';
import { useEditorStore } from '../store/editorStore';
import { toast } from '../store/toastStore';

interface ProjectsModalProps {
  onClose: () => void;
}

export function ProjectsModal({ onClose }: ProjectsModalProps) {
  const currentId = useEditorStore((s) => s.projectId);
  const hasUnsavedChanges = useEditorStore((s) => s.hasUnsavedChanges);
  const [projects, setProjects] = useState<ProjectSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = async () => {
    try {
      setProjects(await fetchProjectLibrary());
    } catch (error) {
      toast(`读取项目库失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyId && !creating) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busyId, creating, onClose]);

  const confirmDiscard = (): boolean => {
    if (!hasUnsavedChanges) return true;
    return window.confirm('当前项目有未保存的修改，继续将丢失这些修改。是否继续？');
  };

  const handleOpen = async (project: ProjectSnapshot) => {
    if (project.id === currentId) {
      onClose();
      return;
    }
    if (!confirmDiscard()) return;
    setBusyId(project.id);
    const ok = await openProjectById(project.id);
    setBusyId(null);
    if (ok) onClose();
  };

  const handleCreate = async () => {
    if (!confirmDiscard()) return;
    setCreating(true);
    await startNewProject();
    setCreating(false);
    toast('已新建空白项目，上传素材开始剪辑吧', 'info');
    onClose();
  };

  const handleDuplicate = async (project: ProjectSnapshot) => {
    setBusyId(project.id);
    try {
      await duplicateProjectSnapshot(project);
      await refresh();
      toast(`已创建「${project.name}」的副本`, 'success');
    } catch (error) {
      toast(`复制失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (project: ProjectSnapshot) => {
    const confirmed = window.confirm(`删除项目「${project.name}」？此操作不可恢复；不再被任何项目使用的素材也会一并清理。`);
    if (!confirmed) return;
    setBusyId(project.id);
    try {
      const deletingCurrent = project.id === currentId;
      await deleteProjectById(project.id);
      await refresh();
      toast('项目已删除', 'info');
      if (deletingCurrent) onClose();
    } catch (error) {
      toast(`删除失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-0 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="项目库"
      data-testid="projects-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyId && !creating) onClose();
      }}
    >
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden border-white/[0.08] bg-ink-850 shadow-2xl sm:h-auto sm:max-h-[82dvh] sm:max-w-2xl sm:rounded-2xl sm:border">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-500/15 text-brand-300">
              <FolderOpen size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">项目库</h2>
              <p className="mt-0.5 text-[11px] text-zinc-500">项目与素材保存在当前浏览器，可随时重新打开继续剪辑</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="icon-btn" aria-label="关闭项目库" disabled={!!busyId || creating}>
            <X size={18} />
          </button>
        </header>

        <div className="shrink-0 px-4 pt-4 sm:px-5">
          <button
            type="button"
            data-testid="new-project"
            onClick={handleCreate}
            disabled={creating || !!busyId}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-brand-400/35 bg-brand-500/[0.07] px-4 py-3 text-xs font-semibold text-brand-200 transition hover:border-brand-400/60 hover:bg-brand-500/[0.12] disabled:opacity-50"
          >
            {creating ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
            新建空白项目
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-zinc-500">
              <Loader2 size={16} className="animate-spin" />
              正在读取项目…
            </div>
          ) : projects.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-white/[0.06] bg-white/[0.02] px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-600">
                <Film size={21} />
              </div>
              <p className="mt-3 text-sm font-medium text-zinc-300">还没有保存过项目</p>
              <p className="mt-1.5 max-w-[300px] text-xs leading-5 text-zinc-500">
                编辑完成后点击顶部「保存」，项目会出现在这里。关闭页面后也能重新打开继续修改。
              </p>
            </div>
          ) : (
            <ul className="space-y-2.5" data-testid="project-list">
              {projects.map((project) => {
                const isCurrent = project.id === currentId;
                const busy = busyId === project.id;
                const duration = totalDuration(project.clips);
                const cover = project.assets.find((asset) => asset.id === project.clips[0]?.assetId)?.thumbnail;
                return (
                  <li
                    key={project.id}
                    data-testid="project-row"
                    data-project-id={project.id}
                    className={`group flex gap-3 rounded-xl border p-2.5 transition ${
                      isCurrent
                        ? 'border-brand-400/35 bg-brand-500/[0.07]'
                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.13] hover:bg-white/[0.035]'
                    }`}
                  >
                    <div className="relative flex h-[68px] w-[92px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/[0.07] bg-gradient-to-br from-brand-500/25 via-ink-700 to-ink-900">
                      {cover ? (
                        <img src={cover} alt="" className="h-full w-full object-cover opacity-85" draggable={false} />
                      ) : (
                        <Film size={22} className="text-brand-200/60" />
                      )}
                      <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9px] text-white/85 backdrop-blur-sm">
                        {duration.toFixed(1)}s
                      </span>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-semibold text-zinc-100">{project.name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-zinc-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock3 size={10} />
                              {formatDateTime(project.updatedAt)}
                            </span>
                            <span>{project.clips.length} 段 · {formatDuration(duration)}</span>
                            <span>{ASPECT_RATIO_VALUES[project.aspectRatio]?.label ?? project.aspectRatio}</span>
                          </div>
                        </div>
                        {isCurrent && (
                          <span className="badge shrink-0 bg-brand-500/20 text-brand-200 ring-1 ring-brand-400/25">
                            当前项目{hasUnsavedChanges ? ' · 未保存' : ''}
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="open-project-row"
                          onClick={() => handleOpen(project)}
                          disabled={busy || creating}
                          className={isCurrent ? 'btn-secondary px-2.5 py-1 text-[11px]' : 'btn-primary px-2.5 py-1 text-[11px]'}
                        >
                          {busy ? <Loader2 size={12} className="animate-spin" /> : null}
                          {isCurrent ? '返回编辑' : '打开'}
                        </button>
                        <button
                          type="button"
                          data-testid="duplicate-project-row"
                          onClick={() => handleDuplicate(project)}
                          disabled={busy || creating}
                          className="btn-secondary px-2.5 py-1 text-[11px]"
                        >
                          <Copy size={12} />
                          复制
                        </button>
                        <button
                          type="button"
                          data-testid="delete-project-row"
                          onClick={() => handleDelete(project)}
                          disabled={busy || creating}
                          className="icon-btn ml-auto h-7 w-7 hover:bg-rose-500/15 hover:text-rose-300"
                          title="删除项目"
                          aria-label={`删除项目 ${project.name}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="shrink-0 border-t border-white/[0.06] px-4 py-3 text-[10px] leading-4 text-zinc-600 sm:px-5">
          提示：本地存储受浏览器站点数据限制，清理站点数据或更换设备后项目不会同步。
        </footer>
      </div>
    </div>
  );
}