import { FetchTimeoutError, fetchWithTimeout } from '@/lib/netFetch';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  jest.useRealTimers();
});

test('a request that never answers is cut off at the deadline', async () => {
  jest.useFakeTimers();
  globalThis.fetch = jest.fn((_u, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
  const p = fetchWithTimeout('https://x.supabase.co/rest/v1/rpc/report_locations', {}, 25_000);
  const assertion = expect(p).rejects.toBeInstanceOf(FetchTimeoutError);
  await jest.advanceTimersByTimeAsync(25_001);
  await assertion;
});

test('a normal answer passes straight through and the timer is cleared', async () => {
  jest.useFakeTimers();
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;
  const res = await fetchWithTimeout('https://x', {}, 25_000);
  expect(res.status).toBe(200);
  expect(jest.getTimerCount()).toBe(0);
});

test('other network errors are passed on unchanged', async () => {
  globalThis.fetch = jest.fn(async () => {
    throw new TypeError('Network request failed');
  }) as unknown as typeof fetch;
  await expect(fetchWithTimeout('https://x')).rejects.toThrow('Network request failed');
});

test('the caller can still cancel', async () => {
  globalThis.fetch = jest.fn((_u, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('cancelled'))))) as unknown as typeof fetch;
  const outer = new AbortController();
  const p = fetchWithTimeout('https://x', { signal: outer.signal });
  outer.abort();
  await expect(p).rejects.toThrow('cancelled');
});
