#!/usr/bin/env python3
"""
Builds the map icon sprite served from the website (site/map/sprite*).

It is OpenFreeMap's own sprite plus Family Hub's coloured place pins (shop =
blue cart, food = orange, parks = green, ...) drawn from src/lib/map-pois.json
with MaterialCommunityIcons glyphs. Run after editing that file:

    python3 scripts/make-sprite.py
"""
import io
import json
import math
import os
import urllib.request

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'site', 'map')
BASE = 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm'
FONT = os.path.join(ROOT, 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/MaterialCommunityIcons.ttf')
GLYPHS = os.path.join(ROOT, 'node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json')

# pin geometry in @1x pixels: circle head, pointed tail, thin white edge
W, H = 22, 32          # the circle centre is the image centre, so labels line up with it
CX, CY = 11, 16
R = 9.0                # outer radius (white edge included)
EDGE = 1.3
TAIL = 14.0            # centre -> tip
GLYPH = 11.5           # glyph size
SS = 8                 # supersampling


def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (sprite builder)'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def teardrop(draw, cx, cy, r, tail, fill):
    a = math.acos(min(0.999, r / tail))
    left = (cx - r * math.sin(a), cy + r * math.cos(a))
    right = (cx + r * math.sin(a), cy + r * math.cos(a))
    draw.polygon([left, right, (cx, cy + tail)], fill=fill)
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)


def pin(color, glyph_char, font, scale):
    s = scale * SS
    big = Image.new('RGBA', (W * s, H * s), (0, 0, 0, 0))
    # soft shadow
    sh = Image.new('L', big.size, 0)
    teardrop(ImageDraw.Draw(sh), CX * s, (CY + 0.7) * s, R * s, TAIL * s, 90)
    sh = sh.filter(ImageFilter.GaussianBlur(0.9 * s))
    big.paste((0, 0, 0, 255), (0, 0), sh)
    d = ImageDraw.Draw(big)
    teardrop(d, CX * s, CY * s, R * s, TAIL * s, (255, 255, 255, 255))
    teardrop(d, CX * s, CY * s, (R - EDGE) * s, (TAIL - EDGE * 1.7) * s, color)
    # white glyph centred in the head
    g = Image.new('L', big.size, 0)
    gd = ImageDraw.Draw(g)
    x0, y0, x1, y1 = gd.textbbox((0, 0), glyph_char, font=font)
    gd.text((CX * s - (x0 + x1) / 2, CY * s - (y0 + y1) / 2), glyph_char, font=font, fill=255)
    big.paste((255, 255, 255, 255), (0, 0), g)
    return big.resize((W * scale, H * scale), Image.LANCZOS)


def hex_rgba(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def main():
    pois = json.load(open(os.path.join(ROOT, 'src/lib/map-pois.json')))
    glyphs = json.load(open(GLYPHS))
    pairs = sorted({tuple(v) for v in pois['classes'].values()} | {tuple(pois['fallback'])})
    os.makedirs(OUT, exist_ok=True)
    for scale, suffix in ((1, ''), (2, '@2x')):
        base_png = Image.open(io.BytesIO(fetch(f'{BASE}{suffix}.png'))).convert('RGBA')
        index = json.loads(fetch(f'{BASE}{suffix}.json'))
        font = ImageFont.truetype(FONT, int(GLYPH * scale * SS))
        icons = [(f'fh-{cat}-{glyph}', pin(hex_rgba(pois['categories'][cat]['pin']), chr(glyphs[glyph]), font, scale)) for cat, glyph in pairs]
        per_row = max(1, base_png.width // (W * scale))
        rows = math.ceil(len(icons) / per_row)
        sheet = Image.new('RGBA', (max(base_png.width, per_row * W * scale), base_png.height + rows * H * scale), (0, 0, 0, 0))
        sheet.paste(base_png, (0, 0))
        for i, (name, img) in enumerate(icons):
            x = (i % per_row) * W * scale
            y = base_png.height + (i // per_row) * H * scale
            sheet.paste(img, (x, y))
            index[name] = {'x': x, 'y': y, 'width': W * scale, 'height': H * scale, 'pixelRatio': scale}
        sheet.save(os.path.join(OUT, f'sprite{suffix}.png'), optimize=True)
        with open(os.path.join(OUT, f'sprite{suffix}.json'), 'w') as f:
            json.dump(index, f, separators=(',', ':'))
        print(f'sprite{suffix}: {len(icons)} pins + {len(index) - len(icons)} base icons, {sheet.size[0]}x{sheet.size[1]}')


if __name__ == '__main__':
    main()
