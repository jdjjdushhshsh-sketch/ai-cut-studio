import { create } from 'zustand';
import { createId } from '../lib/id';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

interface ToastState {
  toasts: ToastItem[];
  push: (message: string, type?: ToastType) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, type = 'info') => {
    const id = createId('toast');
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, type }] }));
    window.setTimeout(() => get().dismiss(id), 3600);
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}));

export function toast(message: string, type: ToastType = 'info'): void {
  useToastStore.getState().push(message, type);
}