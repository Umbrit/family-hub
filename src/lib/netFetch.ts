/**
 * fetch with a deadline.
 *
 * React Native's networking has NO timeout by default. A request on a dead
 * connection (wifi ↔ mobile switch, phone dozing, a tunnel) can wait forever,
 * and anything queued behind it waits too: that is how a phone could silently
 * stop sending its location until the app process was restarted.
 */
export const DEFAULT_TIMEOUT_MS = 25_000;

export class FetchTimeoutError extends Error {
  constructor(url: string, ms: number) {
    super(`Request timed out after ${Math.round(ms / 1000)}s (${url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]})`);
    this.name = 'FetchTimeoutError';
  }
}

export function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, ms = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const ctl = new AbortController();
  const outer = init.signal;
  let timedOut = false;
  const onOuterAbort = () => ctl.abort();
  if (outer) {
    if (outer.aborted) ctl.abort();
    else outer.addEventListener('abort', onOuterAbort);
  }
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, ms);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
  return fetch(input, { ...init, signal: ctl.signal }).then(
    (res) => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);
      return res;
    },
    (err) => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);
      throw timedOut ? new FetchTimeoutError(url, ms) : err;
    },
  );
}
