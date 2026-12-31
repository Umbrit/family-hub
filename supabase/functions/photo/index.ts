// Turns a photo straight from someone's phone into a small square profile picture.
// Nothing is stored here: the app saves the result itself. Metadata (including where the
// photo was taken) is stripped.
//   POST <image bytes>
//     x-fit: 1080                 the whole photo, upright, at most this many pixels a side (for choosing the crop)
//     x-crop: "left,top,size"     a 320 px square; fractions (left & size of the width, top of the height)
import { ImageMagick, initializeImageMagick, MagickFormat, MagickGeometry, MagickReadSettings } from 'npm:@imagemagick/magick-wasm@0.0.47';

const SIZE = 320;
const MAX_BYTES = 20 * 1024 * 1024;

const wasm = await Deno.readFile(new URL('x86/magick.wasm', import.meta.resolve('npm:@imagemagick/magick-wasm@0.0.47')));
await initializeImageMagick(wasm);

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const fail = (error: string, status = 400) => Response.json({ error }, { status });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return fail('POST only', 405);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length < 100) return fail('No photo');
  if (bytes.length > MAX_BYTES) return fail('That photo is too big', 413);
  const [left, top, size] = (req.headers.get('x-crop') ?? '').split(',').map(Number);
  const fit = clamp(Number(req.headers.get('x-fit')) || 0, 0, 1280);
  try {
    const settings = new MagickReadSettings();
    // let the JPEG decoder shrink as it reads: a 50 MP photo then costs a fraction of the time and memory
    settings.setDefine(MagickFormat.Jpeg, 'size', '1280x1280');
    const out = ImageMagick.read(bytes, settings, (img) => {
      img.autoOrient();
      if (fit) {
        const k = Math.min(1, fit / Math.max(img.width, img.height));
        img.resize(Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
        img.strip();
        img.quality = 82;
        return img.write(MagickFormat.Jpeg, (d) => new Uint8Array(d));
      }
      const w = img.width;
      const h = img.height;
      const ok = [left, top, size].every(Number.isFinite) && size > 0;
      const side = ok ? clamp(Math.round(size * w), 16, Math.min(w, h)) : Math.min(w, h);
      const x = clamp(Math.round(ok ? left * w : (w - side) / 2), 0, w - side);
      const y = clamp(Math.round(ok ? top * h : (h - side) / 2), 0, h - side);
      img.crop(new MagickGeometry(x, y, side, side));
      img.resetPage();
      img.resize(SIZE, SIZE);
      img.strip();
      img.quality = 82;
      return img.write(MagickFormat.Jpeg, (d) => new Uint8Array(d));
    });
    return new Response(out, { headers: { 'content-type': 'image/jpeg' } });
  } catch (e) {
    console.error(String(e));
    return fail('That file could not be read as a photo');
  }
});
