// Called by the database with the id of a pending check. Reads the fixes, fetches the matching map tiles
// (same free source as the app's map; only whole tiles are asked for, never exact positions), writes the verdict back.
import { VectorTile } from 'npm:@mapbox/vector-tile@2.0.3';
import Pbf from 'npm:pbf@4.0.1';
import { classify, type Lines, type Pt } from './classify.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const Z = 14;
const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'motorway_construction', 'busway']);

const rpc = (fn: string, body: unknown) =>
  fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

let template: { url: string; at: number } | null = null;
async function tileUrl() {
  if (!template || Date.now() - template.at > 3600_000) {
    const r = await fetch('https://tiles.openfreemap.org/planet');
    if (!r.ok) throw new Error(`tiles ${r.status}`);
    template = { url: (await r.json()).tiles[0], at: Date.now() };
  }
  return template.url;
}

/** fraction of the world, 0..1 */
const world = (lat: number, lng: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: lng / 360 + 0.5, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
};

export async function judge(points: [number, number][]) {
  const n = 2 ** Z;
  const o = world(points[0][0], points[0][1]);
  const m = 40_075_016 * Math.cos((points[0][0] * Math.PI) / 180);
  const local = (w: Pt): Pt => ({ x: (w.x - o.x) * m, y: (w.y - o.y) * m });
  const tiles = new Set<string>();
  const pts = points.map(([lat, lng]) => {
    const w = world(lat, lng);
    tiles.add(`${Math.floor(w.x * n)}/${Math.floor(w.y * n)}`);
    return local(w);
  });
  const url = await tileUrl();
  const lines: Lines = { rail: [], road: [] };
  await Promise.all(
    [...tiles].slice(0, 24).map(async (k) => {
      const [tx, ty] = k.split('/').map(Number);
      const r = await fetch(url.replace('{z}', `${Z}`).replace('{x}', `${tx}`).replace('{y}', `${ty}`));
      if (!r.ok) throw new Error(`tile ${r.status}`);
      const layer = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))).layers.transportation;
      for (let i = 0; layer && i < layer.length; i++) {
        const f = layer.feature(i);
        const { class: c, subclass: s, brunnel: b } = f.properties as Record<string, string>;
        const rail = (c === 'rail' || c === 'transit') && s !== 'tram' && b !== 'tunnel';
        if (f.type !== 2 || (!rail && !ROADS.has(c))) continue;
        for (const l of f.loadGeometry())
          (rail ? lines.rail : lines.road).push(l.map((p: Pt) => local({ x: (tx + p.x / f.extent) / n, y: (ty + p.y / f.extent) / n })));
      }
    }),
  );
  return classify(pts, lines);
}

Deno.serve(async (req) => {
  const { id } = await req.json().catch(() => ({}));
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 400 });
  const points = await rpc('rail_take', { p_id: id }).then((r) => r.json());
  if (!Array.isArray(points) || !points.length) return new Response(null, { status: 404 });
  const verdict = await judge(points).catch((e) => (console.error(e), 'unsure'));
  const w = await rpc('rail_verdict', { p_id: id, p_verdict: verdict });
  return new Response(null, { status: w.ok ? 204 : 500 });
});
