import { fitBox } from '@/lib/mapFit';
import { buildFamilyStyle } from '@/lib/mapTheme';

const zoomFor = ([w, , e]: number[], px: number) => Math.log2((360 * px) / (512 * (e - w)));

test('a family all at home is not zoomed in to the doorstep', () => {
  const home = [{ lat: 51.44, lng: -1.07 }, { lat: 51.44005, lng: -1.07005 }];
  const box = fitBox(home, 260, 14.5);
  expect(zoomFor(box, 260)).toBeCloseTo(14.5);
  expect((box[0] + box[2]) / 2).toBeCloseTo(-1.070025); // still centred on them
  // same spot exactly
  expect(zoomFor(fitBox([home[0], home[0]], 260, 14.5), 260)).toBeCloseTo(14.5);
});

test('people far apart still all fit', () => {
  expect(fitBox([{ lat: 51.4, lng: -1.2 }, { lat: 51.6, lng: -0.1 }], 260, 14.5)).toEqual([-1.2, 51.4, -0.1, 51.6]);
});

test('satellite covers every map shape, so no boxes on roofs, and stays under labels', () => {
  const base = {
    version: 8,
    sources: { openmaptiles: { type: 'vector', url: 'x' } },
    layers: [
      { id: 'background', type: 'background' },
      { id: 'road_one_way_arrow', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation' },
      { id: 'bridge_street', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation' },
      { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building' },
      { id: 'label_town', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place' },
    ],
  } as never;
  for (const imagery of ['auto', 'always'] as const) {
    const ids = buildFamilyStyle(base, { dark: false, imagery, imageryTiles: 't' }).layers.map((l) => l.id);
    expect(ids).toEqual(['background', 'bridge_street', 'building', 'fh-imagery', 'road_one_way_arrow', 'label_town']);
  }
  expect(buildFamilyStyle(base, { dark: false, imagery: 'none', imageryTiles: 't' }).layers.map((l) => l.id)).not.toContain('fh-imagery');
});
