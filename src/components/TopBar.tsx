import { Download, FolderOpen, Loader2, Save, Sparkles } from 'lucide-react';
import { useEditorStore } from '../store/editorStore';

interface TopBarProps {
  onSave: () => void;
  onOpenProjects: () => void;
  onOpenAi: () => void;
  onOpenExport: () => void;
  importingLabel?: string | null;
}

export function TopBar({ onSave, onOpenProjects, onOpenAi, onOpenExport, importingLabel }: TopBarProps) {
  const projectName = useEditorStore((s) => s.projectName);
  const updateProjectName = useEditorStore((s) => s.updateProjectName);
  const hasUnsavedChanges = useEditorStore((s) => s.hasUnsavedChanges);
  const isSaving = useEditorStore((s) => s.isSaving);

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.07] bg-ink-900/95 px-2.5 backdrop-blur-xl lg:h-16 lg:gap-4 lg:px-5">
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative flex h-8 w-8 items-center justify-center overflow-hidden rounded-[10px] bg-gradient-to-br from-ember-500 via-fuchsia-500 to-brand-500 shadow-[0_8px_20px_-8px_rgba(190,92,255,0.75)] lg:h-9 lg:w-9">
          <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4 fill-white lg:h-[18px] lg:w-[18px]" aria-hidden="true">
            <path d="M7 5.2v13.6L19 12 7 5.2Z" />
          </svg>
          <Sparkles size={10} className="absolute right-1 top-1 text-amber-100" />
        </div>
        <div className="hidden leading-none sm:block">
          <div className="text-[15px] font-bold tracking-tight text-white">AI Cut Studio</div>
          <div className="mt-1 text-[9px] font-medium uppercase tracking-[0.18em] text-zinc-500">智能视频剪辑工作室</div>
        </div>
      </div>

      <div className="hidden h-6 w-px bg-white/[0.08] lg:block" />

      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <input
          data-testid="project-name-input"
          aria-label="项目名称"
          value={projectName}
          onChange={(event) => updateProjectName(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          maxLength={60}
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-1.5 text-[13px] font-semibold text-zinc-100 outline-none transition hover:border-white/[0.08] hover:bg-white/[0.03] focus:border-brand-400/60 focus:bg-black/25 focus:ring-2 focus:ring-brand-500/15 lg:flex-none lg:px-2 lg:text-sm"
          style={{ width: 'min(220px, 100%)' }}
        />
        <div className="hidden shrink-0 items-center gap-1.5 text-[11px] text-zinc-500 lg:flex" data-testid="save-status">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              isSaving ? 'animate-pulse bg-brand-300' : hasUnsavedChanges ? 'bg-amber-400' : 'bg-emerald-400/80'
            }`}
          />
          {importingLabel ? (
            <span className="flex items-center gap-1 text-brand-200">
              <Loader2 size={11} className="animate-spin" />
              {importingLabel}
            </span>
          ) : isSaving ? (
            '正在保存…'
          ) : hasUnsavedChanges ? (
            '有未保存的修改'
          ) : (
            '已保存'
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 lg:gap-2">
        <button
          type="button"
          data-testid="open-projects"
          onClick={onOpenProjects}
          className="icon-btn lg:h-9 lg:w-auto lg:gap-1.5 lg:px-3"
          title="项目库"
          aria-label="打开项目库"
        >
          <FolderOpen size={16} />
          <span className="hidden text-xs font-medium lg:inline">项目</span>
        </button>

        <button
          type="button"
          data-testid="save-project"
          onClick={onSave}
          disabled={isSaving}
          className={`icon-btn relative lg:h-9 lg:w-auto lg:gap-1.5 lg:px-3 ${
            hasUnsavedChanges ? 'text-amber-200 hover:text-amber-100' : ''
          }`}
          title={hasUnsavedChanges ? '保存项目（有未保存修改）' : '保存项目'}
          aria-label="保存项目"
        >
          {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          <span className="hidden text-xs font-medium lg:inline">保存</span>
          {hasUnsavedChanges && (
            <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400 lg:hidden" />
          )}
        </button>

        <button
          type="button"
          data-testid="open-ai"
          onClick={onOpenAi}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-ember-500 via-fuchsia-500 to-brand-500 px-2.5 text-xs font-semibold text-white shadow-[0_8px_24px_-10px_rgba(219,92,255,0.8)] transition hover:brightness-110 active:scale-[0.98] lg:px-3.5"
          title="AI 自动剪辑"
        >
          <Sparkles size={14} />
          <span className="hidden sm:inline">AI 自动剪辑</span>
          <span className="sm:hidden">AI</span>
        </button>

        <button
          type="button"
          data-testid="open-export"
          onClick={onOpenExport}
          className="btn-primary h-9 px-2.5 lg:px-4"
        >
          <Download size={15} />
          <span className="hidden sm:inline">导出 MP4</span>
          <span className="sm:hidden">导出</span>
        </button>
      </div>
    </header>
  );
}