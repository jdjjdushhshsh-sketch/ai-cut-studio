import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore } from '../store/toastStore';
import type { ToastType } from '../store/toastStore';

const ICONS: Record<ToastType, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
};

const STYLES: Record<ToastType, string> = {
  info: 'border-white/10 bg-ink-700/95 text-zinc-100',
  success: 'border-emerald-400/20 bg-emerald-950/90 text-emerald-100',
  warning: 'border-amber-400/25 bg-amber-950/90 text-amber-100',
  error: 'border-rose-400/25 bg-rose-950/90 text-rose-100',
};

export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1rem+var(--safe-bottom))] z-[120] flex flex-col items-center gap-2 px-4 lg:bottom-6">
      {toasts.map((item) => {
        const Icon = ICONS[item.type];
        return (
          <div
            key={item.id}
            role="status"
            className={`toast-item pointer-events-auto flex max-w-[min(92vw,460px)] items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-2xl backdrop-blur-xl ${STYLES[item.type]}`}
          >
            <Icon size={16} className="mt-0.5 shrink-0 opacity-80" />
            <span className="leading-5">{item.message}</span>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="-mr-1 mt-0.5 rounded p-0.5 opacity-50 transition hover:bg-white/10 hover:opacity-100"
              aria-label="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}