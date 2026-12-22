/**
 * Location upload queue: the part that must never get stuck.
 *
 * Points are saved to storage first, then sent in small batches. Whatever goes
 * wrong (no signal, a request that never answers, a server error, a point the
 * server can't digest) the queue keeps its order, keeps what hasn't been
 * delivered, and tries again on the next trigger:
 *
 *  - every send has a deadline, and a flush that stops answering is abandoned
 *    and replaced (a watchdog), so one dead connection can't freeze sharing
 *  - batches shrink after failures and grow back after successes
 *  - a point the server permanently refuses is isolated by halving the batch
 *    and then dropped, so it can't block everything behind it
 *  - a long backlog is compacted instead of growing without limit
 *
 * Pure logic with injected storage / network so it can be tested.
 */

export type Point = {
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  alt?: number | null;
  t: number;
};

export type SendResult =
  | { ok: true; device?: string }
  /** permanent: the server refused this data itself (retrying the same points won't help) */
  | { ok: false; permanent: boolean; message: string };

export type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type Health = { lastOk: string | null; lastError: string | null; queued: number; running: boolean };

export type UploaderDeps = {
  storage: Storage;
  send: (batch: Point[]) => Promise<SendResult>;
  now?: () => number;
  log?: (line: string) => void;
  /** the server says this phone is not the account's active phone */
  onInactive?: (state: 'standby' | 'removed') => void;
  /** a flush older than this is considered stuck and is replaced */
  watchdogMs?: number;
  /** a single send older than this counts as a failed (offline) attempt */
  sendTimeoutMs?: number;
  /** how long report() may keep its caller waiting */
  maxWaitMs?: number;
};

export const QUEUE_KEY = 'fh.locationQueue.v1';
export const LAST_OK_KEY = 'fh.lastUploadOk.v1';
export const LAST_ERR_KEY = 'fh.lastUploadErr.v1';
const MAX_QUEUE = 1500;
const COMPACT_ABOVE = 300;
const START_BATCH = 50;
const MAX_BATCH = 100;
const MAX_ROUNDS = 80;

export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** only real numbers survive; anything else would be refused by the server anyway */
export function clean(points: Point[]): Point[] {
  return points.filter(
    (p) =>
      p &&
      Number.isFinite(p.lat) &&
      Number.isFinite(p.lng) &&
      Math.abs(p.lat) <= 90 &&
      Math.abs(p.lng) <= 180 &&
      Number.isFinite(p.t) &&
      (p.lat !== 0 || p.lng !== 0),
  );
}

/** Keep the shape of a long backlog but not every second of it. */
export function compact(points: Point[]): Point[] {
  if (points.length <= COMPACT_ABOVE) return points;
  const out: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const last = out[out.length - 1];
    const keep = !last || i === points.length - 1 || p.t - last.t >= 15_000 || distanceM(last, p) >= 15;
    if (keep) out.push(p);
  }
  return out;
}

export function createUploader(deps: UploaderDeps) {
  const { storage, send } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => undefined);
  const watchdogMs = deps.watchdogMs ?? 60_000;
  const sendTimeoutMs = deps.sendTimeoutMs ?? 30_000;
  const maxWaitMs = deps.maxWaitMs ?? 35_000;

  // ---- queue storage: every read-modify-write goes through one lock ----
  let lock: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = lock.then(fn, fn);
    lock = run.catch(() => undefined);
    return run;
  };
  const read = async (): Promise<Point[]> => {
    try {
      const raw = await storage.getItem(QUEUE_KEY);
      const list = raw ? (JSON.parse(raw) as Point[]) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return []; // corrupt storage: start over rather than stay broken
    }
  };
  const write = (list: Point[]) => storage.setItem(QUEUE_KEY, JSON.stringify(list));

  // ---- flush state ----
  let running: { promise: Promise<void>; started: number; gen: number } | null = null;
  let gen = 0;
  let batchSize = START_BATCH;

  async function sendWithDeadline(batch: Point[]): Promise<SendResult> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<SendResult>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, permanent: false, message: 'timeout' }), sendTimeoutMs);
    });
    try {
      return await Promise.race([send(batch), deadline]);
    } catch (e) {
      return { ok: false, permanent: false, message: e instanceof Error ? e.message : String(e) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function run(myGen: number): Promise<void> {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (myGen !== gen) return; // replaced by a newer flush
      const queue = await read();
      if (queue.length === 0) return;
      const batch = queue.slice(0, batchSize);
      const res = await sendWithDeadline(batch);
      if (myGen !== gen) return;

      if (res.ok) {
        const sent = new Set(batch.map((p) => p.t));
        await locked(async () => write((await read()).filter((p) => !sent.has(p.t))));
        await storage.setItem(LAST_OK_KEY, new Date(now()).toISOString()).catch(() => undefined);
        await storage.removeItem(LAST_ERR_KEY).catch(() => undefined);
        log(`upload ok ${batch.length}`);
        batchSize = Math.min(MAX_BATCH, batchSize * 2);
        if (res.device === 'standby' || res.device === 'removed') {
          await locked(() => write([]));
          deps.onInactive?.(res.device);
          return;
        }
        continue;
      }

      log(`upload failed (${batch.length}): ${res.message}`);
      await storage.setItem(LAST_ERR_KEY, `${new Date(now()).toISOString()} ${res.message}`.slice(0, 300)).catch(() => undefined);
      if (res.permanent) {
        if (batch.length === 1) {
          // this one point is the problem: drop it and carry on with the rest
          await locked(async () => write((await read()).filter((p) => p.t !== batch[0].t)));
          batchSize = START_BATCH;
          continue;
        }
        batchSize = Math.max(1, Math.floor(batch.length / 2)); // isolate it
        continue;
      }
      batchSize = Math.max(5, Math.floor(batch.length / 2));
      return; // offline / server busy: retry on the next trigger
    }
  }

  function flush(): Promise<void> {
    if (running && now() - running.started < watchdogMs) return running.promise;
    if (running) log('flush stuck: replacing it');
    const myGen = ++gen;
    const promise = run(myGen)
      .catch((e) => log(`flush threw ${e instanceof Error ? e.message : e}`))
      .finally(() => {
        if (running && running.gen === myGen) running = null;
      });
    running = { promise, started: now(), gen: myGen };
    return promise;
  }

  return {
    /** save points to the queue (they are kept even if nothing can be sent right now) */
    async enqueue(points: Point[]): Promise<void> {
      const fresh = clean(points);
      if (fresh.length === 0) return;
      await locked(async () => {
        const merged = [...(await read()), ...fresh].sort((a, b) => a.t - b.t);
        const seen = new Set<number>();
        const unique = merged.filter((p) => (seen.has(p.t) ? false : (seen.add(p.t), true)));
        await write(compact(unique).slice(-MAX_QUEUE));
      });
    },
    flush,
    /** enqueue + send; resolves when the attempt is over (never hangs: sends have deadlines) */
    async report(points: Point[]): Promise<void> {
      await this.enqueue(points);
      // callers (background task, SOS, check-in) never wait longer than this, whatever the network does
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cap = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, maxWaitMs);
      });
      try {
        await Promise.race([flush(), cap]);
      } finally {
        clearTimeout(timer);
      }
    },
    async health(): Promise<Health> {
      const [ok, err, q] = await Promise.all([storage.getItem(LAST_OK_KEY).catch(() => null), storage.getItem(LAST_ERR_KEY).catch(() => null), read()]);
      return { lastOk: ok, lastError: err, queued: q.length, running: !!running };
    },
    async clear(): Promise<void> {
      gen++;
      running = null;
      await locked(() => write([]));
    },
    queue: read,
  };
}
