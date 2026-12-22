import { clean, compact, createUploader, LAST_ERR_KEY, LAST_OK_KEY, QUEUE_KEY, type Point, type SendResult } from '@/lib/uploadQueue';

const mem = () => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: async (k: string) => m.get(k) ?? null,
    setItem: async (k: string, v: string) => void m.set(k, v),
    removeItem: async (k: string) => void m.delete(k),
  };
};
const pt = (t: number, lat = 51.4663, lng = -0.9527): Point => ({ lat, lng, accuracy: 10, speed: 0, heading: null, t });
const queued = (s: ReturnType<typeof mem>): Point[] => JSON.parse(s.m.get(QUEUE_KEY) ?? '[]');

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('upload queue', () => {
  test('sends points in order and empties the queue', async () => {
    const storage = mem();
    const sent: number[][] = [];
    const up = createUploader({ storage, send: async (b) => (sent.push(b.map((p) => p.t)), { ok: true, device: 'active' }) });
    await up.report([pt(3), pt(1), pt(2)]);
    expect(sent).toEqual([[1, 2, 3]]);
    expect(queued(storage)).toEqual([]);
    expect(storage.m.get(LAST_OK_KEY)).toBeTruthy();
  });

  test('keeps points when offline and delivers them with the next attempt', async () => {
    const storage = mem();
    let online = false;
    const got: number[] = [];
    const up = createUploader({
      storage,
      send: async (b) => (online ? (got.push(...b.map((p) => p.t)), { ok: true }) : { ok: false, permanent: false, message: 'Network request failed' }),
    });
    await up.report([pt(1)]);
    await up.report([pt(2)]);
    expect(queued(storage).map((p) => p.t)).toEqual([1, 2]);
    expect(storage.m.get(LAST_ERR_KEY)).toContain('Network request failed');
    online = true;
    await up.report([pt(3)]);
    expect(got).toEqual([1, 2, 3]);
    expect(queued(storage)).toEqual([]);
    expect(storage.m.get(LAST_ERR_KEY)).toBeUndefined();
  });

  test('a request that never answers is abandoned at the deadline, points are kept', async () => {
    const storage = mem();
    const up = createUploader({ storage, send: () => new Promise(() => undefined), sendTimeoutMs: 30_000 });
    const done = up.report([pt(1)]);
    await jest.advanceTimersByTimeAsync(30_001);
    await done; // resolves: it did not hang
    expect(queued(storage).map((p) => p.t)).toEqual([1]);
    expect(storage.m.get(LAST_ERR_KEY)).toContain('timeout');
  });

  test('a stuck flush is replaced by the watchdog and sharing recovers', async () => {
    const storage = mem();
    let calls = 0;
    const got: number[] = [];
    const up = createUploader({
      storage,
      watchdogMs: 60_000,
      sendTimeoutMs: 10 * 60_000, // longer than the watchdog: the first send hangs "forever"
      send: async (b) => {
        calls++;
        if (calls === 1) return new Promise<SendResult>(() => undefined);
        got.push(...b.map((p) => p.t));
        return { ok: true };
      },
    });
    const first = up.report([pt(1)]); // hangs
    await jest.advanceTimersByTimeAsync(5_000);
    const second = up.report([pt(2)]); // joins the hung flush
    await jest.advanceTimersByTimeAsync(36_000);
    await Promise.all([first, second]); // callers were released after the cap, not stuck
    expect(got).toEqual([]);
    await jest.advanceTimersByTimeAsync(61_000);
    await up.report([pt(3)]); // watchdog: new flush starts and delivers everything
    expect(got).toEqual([1, 2, 3]);
    expect(queued(storage)).toEqual([]);
  });

  test('a stale hung flush finishing late never re-sends or corrupts the queue', async () => {
    const storage = mem();
    let release: (r: SendResult) => void = () => undefined;
    let calls = 0;
    const got: number[][] = [];
    const up = createUploader({
      storage,
      watchdogMs: 1_000,
      sendTimeoutMs: 10 * 60_000,
      send: (b) => {
        calls++;
        if (calls === 1) return new Promise<SendResult>((r) => (release = r));
        got.push(b.map((p) => p.t));
        return Promise.resolve({ ok: true });
      },
    });
    void up.report([pt(1)]);
    await jest.advanceTimersByTimeAsync(2_000);
    await up.report([pt(2)]); // watchdog (1 s) already passed: a new flush takes over
    release({ ok: true }); // the old attempt finally answers
    await jest.advanceTimersByTimeAsync(10);
    expect(got).toEqual([[1, 2]]);
    expect(queued(storage)).toEqual([]);
  });

  test('batches shrink after failures and the queue still drains', async () => {
    const storage = mem();
    const sizes: number[] = [];
    let fails = 2;
    const up = createUploader({
      storage,
      send: async (b) => {
        sizes.push(b.length);
        if (fails-- > 0) return { ok: false, permanent: false, message: 'server busy' };
        return { ok: true };
      },
    });
    await up.enqueue(Array.from({ length: 80 }, (_, i) => pt(i + 1, 51.4663 + i * 0.001)));
    await up.flush();
    await up.flush();
    await up.flush();
    expect(sizes[0]).toBe(50);
    expect(sizes[1]).toBe(25);
    expect(queued(storage)).toEqual([]);
  });

  test('one point the server refuses is isolated and dropped, the rest get through', async () => {
    const storage = mem();
    const got: number[] = [];
    const up = createUploader({
      storage,
      send: async (b) => {
        if (b.some((p) => p.t === 5)) return { ok: false, permanent: true, message: 'invalid input syntax' };
        got.push(...b.map((p) => p.t));
        return { ok: true };
      },
    });
    await up.report(Array.from({ length: 10 }, (_, i) => pt(i + 1)));
    expect(got.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10]);
    expect(queued(storage)).toEqual([]);
  });

  test('standby answer clears the queue and tells the app', async () => {
    const storage = mem();
    const onInactive = jest.fn();
    const up = createUploader({ storage, onInactive, send: async () => ({ ok: true, device: 'standby' }) });
    await up.report([pt(1), pt(2)]);
    expect(onInactive).toHaveBeenCalledWith('standby');
    expect(queued(storage)).toEqual([]);
  });

  test('corrupt storage does not break sharing', async () => {
    const storage = mem();
    storage.m.set(QUEUE_KEY, '{not json');
    const got: number[] = [];
    const up = createUploader({ storage, send: async (b) => (got.push(...b.map((p) => p.t)), { ok: true }) });
    await up.report([pt(1)]);
    expect(got).toEqual([1]);
  });

  test('junk points never enter the queue', async () => {
    const storage = mem();
    const up = createUploader({ storage, send: async () => ({ ok: false, permanent: false, message: 'offline' }) });
    await up.enqueue([
      { ...pt(1), lat: NaN },
      { ...pt(2), lng: 999 },
      { ...pt(3), lat: 0, lng: 0 },
      pt(4),
    ]);
    expect(queued(storage).map((p) => p.t)).toEqual([4]);
  });

  test('duplicates are removed and a huge backlog is compacted, ending on the newest point', async () => {
    const storage = mem();
    const up = createUploader({ storage, send: async () => ({ ok: false, permanent: false, message: 'offline' }) });
    const many = Array.from({ length: 1000 }, (_, i) => pt(i * 1000)); // a standing-still second-by-second backlog
    await up.enqueue([...many, pt(0)]);
    const q = queued(storage);
    expect(q.length).toBeLessThan(120);
    expect(q[q.length - 1].t).toBe(999_000);
    expect(new Set(q.map((p) => p.t)).size).toBe(q.length);
  });

  test('compact keeps movement', () => {
    const track = Array.from({ length: 600 }, (_, i) => pt(i * 1000, 51 + i * 0.0002)); // ~22 m per second
    expect(compact(track).length).toBe(600);
    expect(clean([pt(1)]).length).toBe(1);
  });

  test('health reports last success, last error and what is waiting', async () => {
    const storage = mem();
    let ok = true;
    const up = createUploader({ storage, send: async () => (ok ? { ok: true } : { ok: false, permanent: false, message: 'offline' }) });
    await up.report([pt(1)]);
    ok = false;
    await up.report([pt(2)]);
    const h = await up.health();
    expect(h.queued).toBe(1);
    expect(h.lastError).toContain('offline');
    expect(h.lastOk).toBeTruthy();
  });
});
