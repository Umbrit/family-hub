/**
 * Timers that still fire while the app is closed.
 *
 * On Android, React Native stops every setTimeout as soon as the app leaves the screen, even
 * when a foreground service keeps the app running. Network deadlines are timers, so one dead
 * request could then wait forever. Each location fix calls pumpTimers(), which runs anything
 * overdue. While the app is open the normal timers fire first and this does nothing.
 */
type Entry = { due: number; run: () => void };
const pending = new Map<unknown, Entry>();
const LATE_MS = 1000;
let installed = false;

export function installBackgroundTimers(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    setTimeout: (fn: unknown, ms?: number, ...args: unknown[]) => unknown;
    clearTimeout: (id: unknown) => void;
  };
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  g.setTimeout = (fn, ms = 0, ...args) => {
    if (typeof fn !== 'function') return realSet(fn, ms, ...args);
    let id: unknown;
    let done = false;
    const run = () => {
      if (done) return;
      done = true;
      pending.delete(id);
      realClear(id);
      (fn as (...a: unknown[]) => void)(...args);
    };
    id = realSet(run, ms);
    pending.set(id, { due: Date.now() + (Number(ms) || 0), run });
    return id;
  };
  g.clearTimeout = (id) => {
    pending.delete(id);
    realClear(id);
  };
}

/** Run every timer that should have fired by now but didn't. */
export function pumpTimers(): void {
  const cutoff = Date.now() - LATE_MS;
  const overdue = [...pending.values()].filter((e) => e.due <= cutoff).sort((a, b) => a.due - b.due);
  for (const e of overdue) {
    try {
      e.run();
    } catch {
      // one bad callback must not stop the others
    }
  }
}
