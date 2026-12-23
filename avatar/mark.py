#!/usr/bin/env python3
"""The mark of Feed: tiles (posts) that come from the left and the right in turn and are woven into one braid.
mark.py OUT.png | mark.py sheet OUT.png | mark.py readme DIR

One number drives it: the tile is W thick. Everything else is a fraction of it.
A tile is a message bar with rounded corners, not a strand: the same thickness all along, corners of W/4.
"""
import cairo, math, sys
from PIL import Image, ImageDraw, ImageFont
N = 800

def tile(c, cx, cy, L, W, a, r, sag):
    """A bar L long and W thick with corners r, turned by a and bowed along an arc whose middle hangs `sag` below its
    ends. Bowed as a real strip: every point is carried along the arc's own normal, so the thickness never changes."""
    h, l = W / 2, L / 2; pts = []
    for sx, sy, a0 in ((1, -1, -90), (1, 1, 0), (-1, 1, 90), (-1, -1, 180)):
        for i in range(25): f = math.radians(a0 + i * 3.75); pts.append((sx * (l - r) + r * math.cos(f), sy * (h - r) + r * math.sin(f)))
    e = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        k = max(1, int(abs(x1 - x0) / 6)); e += [(x0 + (x1 - x0) * i / k, y0 + (y1 - y0) * i / k) for i in range(k)]
    if sag:
        R = (l * l + sag * sag) / (2 * sag); e = [((R + y) * math.sin(x / R), (R + y) * math.cos(x / R) - R + sag / 2) for x, y in e]
    ca, sa = math.cos(a), math.sin(a); c.new_path()
    for x, y in e: c.line_to(cx + x * ca - y * sa, cy + x * sa + y * ca)
    c.close_path()

def glyph(n, W, turn, gap, over, corner, bend, half, tip, snug, at=(0, 0)):
    """n tiles from the left and the right in turn, each laid over the one before, a slit of gap * W cut round it: so
    every slit is the same. All the lengths are counted in W, the thickness of a tile.
    half: from the middle of the braid to its edge. over, tip: how far a tile passes the middle, the last one apart.
    Tiles of one side would stand (W + slit) / cos(turn) apart if they only touched; `snug` pulls them closer, so that
    each hides the end of the one before, as in hair."""
    a = cairo.ImageSurface(cairo.FORMAT_A8, N, N); c = cairo.Context(a); c.set_antialias(cairo.ANTIALIAS_BEST); c.set_line_join(cairo.LINE_JOIN_ROUND); c.translate(*at)
    t = math.radians(turn); y = 200.0
    for i in range(n):
        s = 1 if i % 2 else -1; w = W; g = w * gap; h = w * half
        inner = w * (tip if i == n - 1 else over); L = (h + inner) / math.cos(t); x = N / 2 + s * (h - inner) / 2
        for op, grow in ((cairo.OPERATOR_DEST_OUT, True), (cairo.OPERATOR_OVER, False)):
            tile(c, x, y, L, w, -s * t, w * corner, bend * w); c.set_operator(op); c.set_source_rgba(1, 1, 1, 1)
            if grow: c.set_line_width(2 * g); c.stroke_preserve()
            c.fill()
        y += (w + g) / math.cos(t) / 2 * snug
    return a

def centred(a, r=.345):
    """Centred by its mass, as the eye weighs it: the smallest circle round it hangs on two corners and pushed the mark
    aside. The size: its farthest point stands r of the side from the centre, inside the round crop."""
    im = Image.frombytes('L', (a.get_stride(), N), bytes(a.get_data())).crop((0, 0, N, N)); px = im.load(); m = sx = sy = 0; pts = []
    for y in range(N):
        row = [x for x in range(N) if px[x, y] > 127]
        if row: m += len(row); sx += sum(row); sy += y * len(row); pts += [(row[0], y), (row[-1] + 1, y)]
    x, y = sx / m + .5, sy / m + .5
    return x, y, r * N / max(math.dist(p, (x, y)) for p in pts)

def mark(**k):
    """Drawn twice: once to find the circle, once at the size it asks for, so that nothing is resampled."""
    base = {**FINAL, **k}; x, y, f = centred(glyph(**base)); base['W'] *= f
    x, y, _ = centred(glyph(**base))
    g = glyph(**base, at=(N / 2 - x, N / 2 - y)); return Image.frombytes('L', (g.get_stride(), N), bytes(g.get_data())).crop((0, 0, N, N)), base['W']

FINAL = dict(n=6, W=92.0, turn=40.0, gap=.23, over=.62, corner=.34, bend=.32, half=1.7, tip=.5, snug=.94)

def paint(mask):
    t, b = (0x2A, 0xAB, 0xEE), (0x22, 0x9E, 0xD9); g = Image.new('RGB', (1, N))
    for y in range(N): g.putpixel((0, y), tuple(round(p + (q - p) * y / (N - 1)) for p, q in zip(t, b)))
    im = g.resize((N, N)); im.paste((255, 255, 255), mask=mask); return im

def disc(im, z):
    k = im.resize((z * 4, z * 4), Image.LANCZOS); m = Image.new('L', (z * 4, z * 4), 0); ImageDraw.Draw(m).ellipse([0, 0, z * 4 - 1, z * 4 - 1], fill=255)
    return k.resize((z, z), Image.LANCZOS), m.resize((z, z), Image.LANCZOS)

def readme(dst):
    """The mark alone in GitHub's own text colours (Primer fgColor-default), for the light page and the dark one."""
    m = mark()[0]; b = m.getbbox(); z = max(b[2] - b[0], b[3] - b[1]); m = m.crop(b); q = Image.new('L', (z, z), 0); q.paste(m, ((z - m.width) // 2, (z - m.height) // 2)); q = q.resize((512, 512), Image.LANCZOS)
    for name, rgb in (('icon.png', (0x1F, 0x23, 0x28)), ('icon-dark.png', (0xF0, 0xF6, 0xFC))):
        o = Image.new('RGBA', (512, 512), rgb + (0,)); o.putalpha(q); o.save(f'{dst}/{name}', optimize=True)

def sheet(dst):
    im = paint(mark()[0]); F = lambda z: ImageFont.truetype('/System/Library/Fonts/SFNS.ttf', z); o = Image.new('RGB', (1080, 1180), 'white'); d = ImageDraw.Draw(o)
    p, q = disc(im, 640); o.paste(p, (220, 40), q)
    for i, (bg, name, sub) in enumerate((('#ffffff', '#000000', '#8a8a8f'), ('#000000', '#ffffff', '#8d8d93'))):       # a row of the iPhone's chat list, 2x
        y = 740 + i * 220; d.rectangle([0, y, 1080, y + 220], fill=bg); p, q = disc(im, 120); o.paste(p, (60, y + 50), q)
        d.text((212, y + 52), 'Feed', font=F(38), fill=name); d.text((212, y + 104), 'New posts of chosen channels', font=F(32), fill=sub)
        p, q = disc(im, 46); o.paste(p, (900, y + 87), q)
    o.save(dst)

if __name__ == '__main__':
    if sys.argv[1] == 'sheet': sheet(sys.argv[2])
    elif sys.argv[1] == 'readme': readme(sys.argv[2])
    else: m, W = mark(); paint(m).save(sys.argv[1], quality=100, subsampling=0); print('tile', round(W, 1), 'slit', round(W * FINAL['gap'], 1), 'box', m.getbbox())
