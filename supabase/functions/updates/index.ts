// Expo Updates endpoint for Family Hub.
// The update files live on the free GitHub Pages site; this function only
// serves the current manifest with the headers the expo-updates protocol needs.
const SITE = 'https://umbrit.github.io/family-hub';

const noUpdate = () =>
  new Response(null, { status: 204, headers: { 'expo-protocol-version': '1', 'cache-control': 'private, max-age=0' } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const platform = req.headers.get('expo-platform') ?? url.searchParams.get('platform') ?? 'android';
  const runtime = req.headers.get('expo-runtime-version') ?? url.searchParams.get('runtime-version') ?? '';
  if (!/^[\w.\-]+$/.test(runtime) || !/^(android|ios)$/.test(platform)) {
    return new Response('bad request', { status: 400 });
  }
  const res = await fetch(`${SITE}/updates/${runtime}/${platform}/manifest.json?t=${Date.now()}`);
  if (!res.ok) return noUpdate();
  const manifest = await res.text();
  return new Response(manifest, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'expo-protocol-version': '1',
      'expo-sfv-version': '0',
      'cache-control': 'private, max-age=0',
    },
  });
});
