/**
 * App-wide toasts, confirm dialogs and action sheets, rendered by <UIHost />.
 * Replaces the plain system Alert popups with consistent, themed UI.
 *
 *   ui.toast('Copied')                               // success
 *   ui.toast('Could not save', 'error', details)
 *   if (await ui.confirm({ title: 'Delete list?', destructive: true })) …
 *   const i = await ui.actions({ title: 'Groceries', options: [{ label: 'Clear done', icon: 'checkmark-done' }] })
 */
import type { IconName } from '@/components/ui';

export type ToastKind = 'success' | 'error' | 'info';
export type Toast = { id: number; kind: ToastKind; message: string; detail?: string };
export type ConfirmOpts = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string | null; // null = single-button notice
  destructive?: boolean;
  icon?: IconName;
};
export type ActionOption = { label: string; icon?: IconName; destructive?: boolean; hint?: string };
export type ActionsOpts = { title?: string; message?: string; options: ActionOption[] };

type State = {
  toast: Toast | null;
  confirm: (ConfirmOpts & { resolve: (ok: boolean) => void }) | null;
  actions: (ActionsOpts & { resolve: (i: number | null) => void }) | null;
};

let state: State = { toast: null, confirm: null, actions: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const uiStore = {
  get: () => state,
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  dismissToast: () => set({ toast: null }),
  resolveConfirm: (ok: boolean) => {
    state.confirm?.resolve(ok);
    set({ confirm: null });
  },
  resolveActions: (i: number | null) => {
    state.actions?.resolve(i);
    set({ actions: null });
  },
};

export const ui = {
  toast(message: string, kind: ToastKind = 'success', detail?: string) {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast: { id: ++toastId, kind, message, detail } });
    toastTimer = setTimeout(() => set({ toast: null }), kind === 'error' ? 4200 : 2600);
  },
  error(message: string, detail?: string) {
    ui.toast(message, 'error', detail);
  },
  confirm(opts: ConfirmOpts): Promise<boolean> {
    state.confirm?.resolve(false);
    return new Promise((resolve) => set({ confirm: { ...opts, resolve } }));
  },
  notice(title: string, message?: string, icon?: IconName): Promise<boolean> {
    return ui.confirm({ title, message, icon, cancelLabel: null, confirmLabel: 'OK' });
  },
  actions(opts: ActionsOpts): Promise<number | null> {
    state.actions?.resolve(null);
    return new Promise((resolve) => set({ actions: { ...opts, resolve } }));
  },
};
