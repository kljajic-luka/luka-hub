#!/usr/bin/env python3
"""
build_pack.py - turns the Gemini "P06 Pixel" brain-dot stills (S1..S8, 2048px, magenta bg)
into a Rive-ready pixel asset pack on a true 64x64 integer grid.

Re-runnable: python3 build_pack.py   (reads ../pixel/S*.png, writes ../pack and ../pixel-mascot-pack.zip)
Deps: numpy, Pillow, scipy.

Stages
 1 key magenta (tolerance) -> transparent, drop fringe
 2 snap every source pixel to a small shared palette (no anti-aliasing)
 3 measure body (opening removes hands/fx), scale every frame so the BODY has the same size as S1
   (S1 = master), centre body on x=32 and put body bottom on the same baseline row
 4 re-sample onto a true 64x64 logical grid by weighted majority vote per block
 5 split into layers by colour/region (body, eyes L/R, hands L/R, fx) + rig library
 6 export PNG/8x/16x/SVG, manifest.json, contact sheets, 28px strip, README, zip
"""
import json, os, sys, zipfile, shutil, math, collections
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
SRC = os.path.join(ROOT, 'pixel')
OUT = os.path.join(ROOT, 'pack')
ZIP = os.path.join(ROOT, 'pixel-mascot-pack.zip')

N = 64                 # logical canvas
CX = 32                # body centre column boundary (x=32.0)
BASE = 56              # body bottom edge row boundary (ground line)
K_MASTER = 2           # S1 master: 1 source cell -> K logical pixels (integer, exact)

STATES = [  # id, file, key, label
    ('S1', 'S1_idle.png', 'idle', 'Idle'),
    ('S2', 'S2_thinking.png', 'thinking', 'Thinking'),
    ('S3', 'S3_typing.png', 'typing', 'Editing / typing'),
    ('S4', 'S4_terminal.png', 'terminal', 'Terminal / build'),
    ('S5', 'S5_searching.png', 'searching', 'Searching'),
    ('S6', 'S6_waiting.png', 'waiting', 'Waiting for you'),
    ('S7', 'S7_celebrating.png', 'celebrating', 'Celebrating'),
    ('S8', 'S8_dizzy.png', 'dizzy', 'Hit a snag (dizzy)'),
]

# ---- shared palette (name, rgb, vote weight) -------------------------------------------------
PALETTE = [
    ('outline',   (14, 14, 17),    1.35),
    ('shadow',    (36, 36, 42),    1.0),
    ('base',      (61, 60, 66),    1.0),
    ('light',     (84, 84, 91),    1.0),
    ('violet',    (139, 140, 255), 1.3),
    ('violet_dk', (99, 100, 205),  1.3),
    ('glint',     (205, 206, 255), 1.9),
    ('white',     (246, 246, 255), 2.0),
]
PNAMES = [p[0] for p in PALETTE]
PRGB = np.array([p[1] for p in PALETTE], dtype=np.float32)
PW = np.array([p[2] for p in PALETTE], dtype=np.float32)
K = len(PALETTE)
VIOLET_IDS = [PNAMES.index(n) for n in ('violet', 'violet_dk', 'glint', 'white')]
BASE_ID = PNAMES.index('base')
OUTLINE_ID = PNAMES.index('outline')
BG_HEX = {'dark': (22, 23, 26), 'light': (243, 243, 246)}


def hexc(rgb):
    return '#%02x%02x%02x' % tuple(rgb)


# ---------------------------------------------------------------------------------------------
# stage 1/2: key + snap
# ---------------------------------------------------------------------------------------------
def load_and_snap(path):
    im = np.array(Image.open(path).convert('RGB')).astype(np.int16)
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    mag = ((r - g) > 90) & ((b - g) > 90)          # tolerant magenta key (bg ~ (253,0,251))
    # snap to palette (chunked nearest colour)
    h, w, _ = im.shape
    flat = im.reshape(-1, 3).astype(np.float32)
    lab = np.empty(flat.shape[0], dtype=np.int8)
    for i in range(0, flat.shape[0], 1 << 20):
        d = ((flat[i:i + (1 << 20), None, :] - PRGB[None]) ** 2).sum(2)
        lab[i:i + (1 << 20)] = d.argmin(1)
    lab = lab.reshape(h, w)
    lab[mag] = K                                   # K = transparent
    return lab


def cell_size_fit(lab):
    """estimate source cell size (px) + phase from palette-edge transitions (used for S1 master)."""
    L = lab.astype(np.int16)
    tx = ((L[:, 1:] != L[:, :-1]) & (L[:, 1:] < K) & (L[:, :-1] < K)).sum(0).astype(float)
    ty = ((L[1:, :] != L[:-1, :]) & (L[1:, :] < K) & (L[:-1, :] < K)).sum(1).astype(float)
    tx = np.convolve(tx, [1, 1, 1], 'same'); ty = np.convolve(ty, [1, 1, 1], 'same')
    best = None
    for c in np.arange(20, 120, 0.25):
        sc = 0; phs = []
        for p in (tx, ty):
            bp, bs = 0, -1
            for ph in np.arange(0, c, 1.0):
                pos = np.round(np.arange(ph, len(p), c)).astype(int); pos = pos[pos < len(p)]
                s = p[pos].sum()
                if s > bs: bs, bp = s, ph
            sc += bs / p.sum(); phs.append(bp)
        # prefer coarse grids; 3/c is the random expectation
        score = sc / 2 - 3.0 / c
        if best is None or score > best[0] + 1e-9:
            best = (score, c, phs)
    return best[1], best[2], best[0]


# ---------------------------------------------------------------------------------------------
# stage 3: body measure
# ---------------------------------------------------------------------------------------------
def measure_body(lab):
    fg = lab < K
    s = 4
    small = fg[:fg.shape[0] // s * s, :fg.shape[1] // s * s].reshape(fg.shape[0] // s, s, fg.shape[1] // s, s).mean((1, 3)) > 0.5
    small = ndi.binary_fill_holes(small)
    edt = ndi.distance_transform_edt(small)
    R = edt.max()
    r = 0.5 * R
    er = edt >= r
    opened = ndi.distance_transform_edt(~er) <= r
    opened &= small
    lbl, n = ndi.label(opened)
    if n > 1:
        sz = ndi.sum(opened, lbl, range(1, n + 1)); opened = lbl == (1 + int(np.argmax(sz)))
    ys, xs = np.where(opened)
    x0, x1, y0, y1 = xs.min() * s, (xs.max() + 1) * s, ys.min() * s, (ys.max() + 1) * s
    return dict(x0=int(x0), x1=int(x1), y0=int(y0), y1=int(y1), W=int(x1 - x0), H=int(y1 - y0),
                cx=(x0 + x1) / 2.0, bottom=float(y1), R=float(R * s))


# ---------------------------------------------------------------------------------------------
# stage 4: block-vote re-sample onto 64x64
# ---------------------------------------------------------------------------------------------
def resample(lab, cx_src, base_src, p):
    h, w = lab.shape
    xs = cx_src + (np.arange(N + 1) - CX) * p
    ys = base_src + (np.arange(N + 1) - BASE) * p
    xi = np.clip(np.round(xs).astype(int), 0, w); yi = np.clip(np.round(ys).astype(int), 0, h)
    counts = np.zeros((K + 1, N, N), dtype=np.float32)
    for k in range(K + 1):
        ii = np.zeros((h + 1, w + 1), dtype=np.int64)
        ii[1:, 1:] = np.cumsum(np.cumsum((lab == k), 0), 1)
        blk = ii[np.ix_(yi[1:], xi[1:])] - ii[np.ix_(yi[:-1], xi[1:])] - ii[np.ix_(yi[1:], xi[:-1])] + ii[np.ix_(yi[:-1], xi[:-1])]
        counts[k] = blk
    # out-of-image area counts as transparent
    area = (xs[1:][None, :] - xs[:-1][None, :]) * (ys[1:][:, None] - ys[:-1][:, None])
    inside = (xi[1:] - xi[:-1])[None, :] * (yi[1:] - yi[:-1])[:, None]
    counts[K] += np.maximum(area - inside, 0)
    wts = np.concatenate([PW, [1.0]])[:, None, None]
    out = (counts * wts).argmax(0).astype(np.int16)
    out[out == K] = -1
    # frame-edge clipping report
    clipped = bool((xs[0] < 0) or (xs[-1] > w) or (ys[0] < 0) or (ys[-1] > h))
    return out


def clean_specks(g):
    """remove single isolated palette pixels that are 1px stray fringe (keeps sparkle pixels = violet)."""
    fg = g >= 0
    nb = ndi.convolve(fg.astype(int), np.ones((3, 3), int), mode='constant') - fg
    iso = fg & (nb == 0) & ~np.isin(g, VIOLET_IDS)
    g = g.copy(); g[iso] = -1
    return g



def relocate_eyes(g, min_shift=2, max_shift=8):
    """S4 fix: the gaze-aside eyes overlap/poke through the face outline. Move BOTH eyes inward (left) by the
    smallest even number of logical px (1 source cell = 2 px) so every eye pixel sits on face interior with a
    1px margin, and restore the outline/background underneath by copying the nearest pixel in the same column."""
    vio = np.isin(g, VIOLET_IDS)
    lb, n = ndi.label(vio, structure=np.ones((3, 3)))
    eye = np.zeros_like(vio)
    for i in range(1, n + 1):
        m = lb == i; yy, xx = np.where(m)
        if m.sum() > 20 and yy.mean() > 24: eye |= m
    if not eye.any(): return g, 0
    under = vfill(np.where(eye, -9, g), eye)
    interior = np.isin(under, [PNAMES.index('shadow'), BASE_ID, PNAMES.index('light')])
    yy, xx = np.where(eye)
    for sft in range(min_shift, max_shift + 1, 2):
        moved = np.zeros_like(eye)
        ok = True
        for y, x in zip(yy, xx):
            nx = x - sft
            if nx < 0: ok = False; break
            moved[y, nx] = True
        if not ok: continue
        grown = ndi.binary_dilation(moved, structure=np.ones((3, 3)))
        if (grown & ~interior).sum() == 0:
            out = under.copy()
            for y, x in zip(yy, xx): out[y, x - sft] = g[y, x]
            return out, sft
    return g, 0


# ---------------------------------------------------------------------------------------------
# stage 5: layer split
# ---------------------------------------------------------------------------------------------
def split_layers(g, key):
    fg = g >= 0
    filled = ndi.binary_fill_holes(fg)
    edt = ndi.distance_transform_edt(filled)
    R = edt.max()
    r = 0.5 * R
    opened = ndi.distance_transform_edt(~(edt >= r)) <= r
    opened &= filled
    zone = ndi.binary_dilation(opened, structure=ndi.generate_binary_structure(2, 2), iterations=3) & fg
    owner = np.full(g.shape, -1, dtype=np.int8)     # 0 body 1 eyeL 2 eyeR 3 handL 4 handR 5 fx
    owner[zone] = 0
    ys, xs = np.where(opened)
    bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    cx = (bx0 + bx1) / 2.0
    info = dict(body_bbox=[int(bx0), int(by0), int(bx1), int(by1)], notes=[])

    # ---- eyes: violet-family pixels in the body zone
    vio = np.isin(g, VIOLET_IDS) & zone
    # include the thin outline ring touching eyes? no - keep eyes = violet family only (outline stays body)
    lblv, nv = ndi.label(vio, structure=np.ones((3, 3)))
    eye_comps = []
    for i in range(1, nv + 1):
        m = lblv == i
        a = m.sum()
        if a < 3: continue
        yy, xx = np.where(m)
        eye_comps.append((i, a, xx.mean(), yy.mean()))
    if len(eye_comps) >= 2:
        # pair eyes by x, not by body centre (gaze-aside states put both eyes on one side)
        srt = sorted(eye_comps, key=lambda c: c[2])
        gaps = [srt[j + 1][2] - srt[j][2] for j in range(len(srt) - 1)]
        cut = int(np.argmax(gaps)) + 1
        left_ids = {c[0] for c in srt[:cut]}
        for i, a, mx, my in eye_comps:
            owner[lblv == i] = 1 if i in left_ids else 2
    else:
        for i, a, mx, my in eye_comps:
            owner[lblv == i] = 1 if mx < cx else 2
    # a violet speck inside the body that is tiny stays with body (cannot be an eye)

    # ---- non-body fg: hands / fx
    rest = fg & ~zone
    lbr, nr = ndi.label(rest, structure=np.ones((3, 3)))
    comps = []
    for i in range(1, nr + 1):
        m = lbr == i
        yy, xx = np.where(m)
        vf = np.isin(g[m], VIOLET_IDS).mean()
        comps.append(dict(id=i, area=int(m.sum()), cx=float(xx.mean()), cy=float(yy.mean()),
                          bbox=[int(xx.min()), int(yy.min()), int(xx.max() + 1), int(yy.max() + 1)], vf=float(vf)))
    for c in comps:
        m = lbr == c['id']
        if c['vf'] >= 0.12 or key in ('typing',) and c['bbox'][1] > by1 - 6 and c['area'] > 20 and c['vf'] > 0.05:
            owner[m] = 5; c['cls'] = 'fx'
        else:
            dx = c['cx'] - cx
            if abs(dx) < 0.12 * (bx1 - bx0) and c['cy'] > by1 - 3:
                owner[m] = 0; c['cls'] = 'body(nub)'
            elif c['area'] < 5:
                owner[m] = 0; c['cls'] = 'body(speck)'
            else:
                owner[m] = 3 if dx < 0 else 4; c['cls'] = 'hand_l' if dx < 0 else 'hand_r'
    info['components'] = comps
    return owner, info, zone


def vfill(g, holes):
    """fill hole pixels from the nearest non-hole pixel in the same column (above/below) - keeps straight outlines."""
    b = g.copy()
    H, W = g.shape
    for x in range(W):
        col_h = holes[:, x]
        if not col_h.any(): continue
        ok = np.where(~col_h)[0]
        for y in np.where(col_h)[0]:
            j = ok[np.argmin(np.abs(ok - y))]
            b[y, x] = g[j, x]
    return b


def fill_eye_holes(g, owner):
    """body layer with eye pixels replaced by the nearest-in-column body pixel (so body+eyes composite == original)."""
    holes = np.isin(owner, (1, 2))
    b = vfill(np.where(holes, -9, g), holes)
    # never let violet leak into the body layer
    b[holes & np.isin(b, VIOLET_IDS)] = BASE_ID
    return b


def layer_img(g, owner, ids, fill_g=None):
    m = np.isin(owner, ids)
    out = np.full(g.shape, -1, dtype=np.int16)
    src = g if fill_g is None else fill_g
    out[m] = src[m]
    return out


# ---------------------------------------------------------------------------------------------
# export helpers
# ---------------------------------------------------------------------------------------------
def to_rgba(g):
    a = np.zeros(g.shape + (4,), dtype=np.uint8)
    for k in range(K):
        a[g == k] = (*PALETTE[k][1], 255)
    return a


def save_png(g, path, scale=1):
    im = Image.fromarray(to_rgba(g), 'RGBA')
    if scale != 1:
        im = im.resize((N * scale, N * scale), Image.NEAREST)
    im.save(path)


def runs_path(mask):
    """merge a boolean mask into rectangles (horizontal runs, then vertical merge) -> svg path data."""
    rects = []
    open_runs = {}
    for y in range(mask.shape[0] + 1):
        row = mask[y] if y < mask.shape[0] else np.zeros(mask.shape[1], bool)
        runs = []
        x = 0
        while x < len(row):
            if row[x]:
                x0 = x
                while x < len(row) and row[x]: x += 1
                runs.append((x0, x))
            else:
                x += 1
        new_open = {}
        for r in runs:
            if r in open_runs:
                new_open[r] = open_runs.pop(r)
            else:
                new_open[r] = y
        for r, y0 in open_runs.items():
            rects.append((r[0], y0, r[1] - r[0], y - y0))
        open_runs = new_open
    return ''.join('M%d %dh%dv%dh-%dz' % (x, y, w, h, w) for x, y, w, h in rects)


def svg_groups(groups):
    """groups: list of (group_id, g array). one <path> per colour per group. crispEdges."""
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" shape-rendering="crispEdges">']
    for gid, g in groups:
        parts.append('<g id="%s">' % gid)
        for k in range(K):
            m = g == k
            if m.any():
                parts.append('<path id="%s_%s" fill="%s" d="%s"/>' % (gid, PNAMES[k], hexc(PALETTE[k][1]), runs_path(m)))
        parts.append('</g>')
    parts.append('</svg>')
    return '\n'.join(parts)


def composite(layers):
    out = np.full((N, N), -1, dtype=np.int16)
    for l in layers:
        out = np.where(l >= 0, l, out)
    return out


def contact(frames, labels, bgkey, scale, cols=4, pad=24, title=None):
    n = len(frames); rows = (n + cols - 1) // cols
    cw = N * scale + pad * 2; chh = N * scale + pad * 2 + 18
    W, H = cols * cw, rows * chh + (30 if title else 0)
    bg = BG_HEX[bgkey]
    sheet = Image.new('RGBA', (W, H), (*bg, 255))
    d = ImageDraw.Draw(sheet)
    tc = (200, 200, 210, 255) if bgkey == 'dark' else (40, 40, 50, 255)
    if title: d.text((pad, 8), title, fill=tc)
    try: font = ImageFont.load_default()
    except Exception: font = None
    for i, (g, lb) in enumerate(zip(frames, labels)):
        x = (i % cols) * cw + pad; y = (i // cols) * chh + pad + (30 if title else 0)
        im = Image.fromarray(to_rgba(g), 'RGBA').resize((N * scale, N * scale), Image.NEAREST)
        # faint frame box so baseline/centre drift is visible
        d.rectangle([x - 1, y - 1, x + N * scale, y + N * scale], outline=(120, 120, 140, 90) if bgkey == 'dark' else (150, 150, 160, 120))
        d.line([x, y + BASE * scale, x + N * scale, y + BASE * scale], fill=(255, 90, 90, 70))
        d.line([x + CX * scale, y, x + CX * scale, y + N * scale], fill=(255, 90, 90, 70))
        sheet.alpha_composite(im, (x, y))
        d.text((x, y + N * scale + 4), lb, fill=tc)
    return sheet



QUALITY_NOTES = {
    'S1': 'Master. Exact 2x2 per source cell (cell fit 71px). Source hands touch the left/right image edge so the outer hand outline pixel is clipped by about half a cell; hands are small triangles.',
    'S2': 'New redo (edited from S1, so scale/position match). The chin hand is now a charcoal blob merged into the lower-left body, so it lives in the body layer (no hand_l layer; only hand_r). Floating sparkle above the head is the only fx. Eyes = S1 eyes with highlights shifted up-left (fine).',
    'S3': 'Source is on a finer, mixed grid (cell ~20/41px), so keyboard keys and the thin hand strokes are re-quantised and slightly noisy. Hands are thin outline strokes drawn ON the body, so they stay in the body layer (hand_l/hand_r layers only hold the tiny outer slivers). The keyboard plate and its violet keys sit in the BODY layer (they overlap the body zone; no fx layer). Weakest state for rigging - recommend animating typing procedurally (body squash + eye + key flicker) instead of using the hands from this frame.',
    'S4': 'New redo (edited from S1). Gaze-aside eyes originally poked through the right face outline. The pipeline moves BOTH eyes inward (left) by 8 logical px (4 source cells; 1 cell still overlapped the outline) and restores the outline and background underneath by column extrapolation. Eyes still read as looking right toward the prompt. The `>_` prompt glyph is slightly ragged after re-quantising: use rig/fx_clean/prompt_gt_underscore instead.',
    'S5': 'Magnifier ring around the left eye is only a dark outline ring (no handle, no glass fill) and it lives in the BODY layer, not a separate lens layer; the eye behind it is separable. A couple of stray violet specks near the lens rim belong to the eye layer. Sparkles = fx parts. If you want a movable lens, redraw it as its own layer.',
    'S6': 'Clean. Half-lid eyes are separable. The three violet dots above the head are small (fx parts); rig/fx_clean/thought_dots_3 is a larger drop-in.',
    'S7': 'Clean split. Raised arms are the hand layers. Body is slightly squashed (intended). Many scattered 1-3px fx pixels (11 parts); some sparkles are 1px, so thin them out or replace with rig/fx_clean sparkles.',
    'S8': 'Spiral eyes separable (left and right). 10 fx parts (plus signs, rings). Right hand is a larger blob than the left (off-model by a little). Source grid is finer (cell ~20px), so spirals are re-quantised and look busier than the other eyes.',
}

# clean hand-drawn fx (pixel patterns) so the Rive build does not depend on ragged re-quantised sparkles
FX_CLEAN = {
    'sparkle_plus_3': ['.X.', 'XXX', '.X.'],
    'sparkle_star_5': ['..X..', '..X..', 'XXXXX', '..X..', '..X..'],
    'sparkle_dot_2': ['XX', 'XX'],
    'sparkle_dot_1': ['X'],
    'thought_dots_3': ['XX.XX.XX', 'XX.XX.XX'],
    'prompt_gt_underscore': ['X.......', '.X......', '..X.....', '...X....', '..X.....', '.X......', 'X.......', '.......', '.....XXXX'][:8] + ['.....XXXX'],
    'exclaim': ['XX', 'XX', 'XX', 'XX', '..', 'XX'],
    'question': ['.XXX.', 'X...X', '...X.', '..X..', '.....', '..X..'],
    'ring_6': ['.XXXX.', 'X....X', 'X....X', 'X....X', 'X....X', '.XXXX.'],
}


def svg_crop(g):
    h, w = g.shape
    parts = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges">' % (w, h, w, h)]
    for k in range(K):
        m = g == k
        if m.any():
            parts.append('<path fill="%s" d="%s"/>' % (hexc(PALETTE[k][1]), runs_path(m)))
    parts.append('</svg>')
    return '\n'.join(parts)


def export_clean_fx(outdir):
    os.makedirs(outdir, exist_ok=True)
    lib = {}
    for name, rows in FX_CLEAN.items():
        if name == 'prompt_gt_underscore':
            rows = ['X.......', '.X......', '..X.....', '...X....', '..X.....', '.X......', 'X.......', '........', '.....XXX']
            col = PNAMES.index('glint')
        elif name.startswith('ring'):
            col = PNAMES.index('violet_dk')
        elif name in ('sparkle_dot_1', 'sparkle_dot_2', 'thought_dots_3', 'exclaim', 'question'):
            col = PNAMES.index('violet')
        else:
            col = PNAMES.index('glint')
        w = max(len(r) for r in rows)
        g = np.full((len(rows), w), -1, dtype=np.int16)
        for y, r in enumerate(rows):
            for x, ch in enumerate(r):
                if ch == 'X': g[y, x] = col
        a = to_rgba(g)
        Image.fromarray(a, 'RGBA').save(os.path.join(outdir, name + '_1x.png'))
        Image.fromarray(a, 'RGBA').resize((w * 16, len(rows) * 16), Image.NEAREST).save(os.path.join(outdir, name + '_16x.png'))
        open(os.path.join(outdir, name + '.svg'), 'w').write(svg_crop(g))
        lib[name] = dict(size=[w, len(rows)], colour=PNAMES[col], files='rig/fx_clean/%s_{1x.png,16x.png,svg}' % name)
    return lib


def write_readme(manifest, path):
    L = []
    A = L.append
    A('# luka-ai-hub pixel buddy - Rive-ready asset pack')
    A('')
    A('Source: Gemini "P06 Pixel" brain dot (charcoal fuzzy blob, violet #8b8cff eyes, mitten hands), 8 states S1..S8.')
    A('Everything here is generated by `build_pack.py` (a copy is included for reference; it expects to live in `hub-mascot/pipeline/` next to `hub-mascot/pixel/S*.png`, so it will not run from inside this folder). Re-run it whenever a source frame changes:')
    A('')
    A('    python3 build_pack.py     # reads ../pixel/S*.png, rewrites ./pack and the zip (needs numpy, Pillow, scipy)')
    A('')
    A('## What is a "logical pixel" here')
    A('Every frame lives on a **64x64 integer grid**, no anti-aliasing, 8 palette colours only (`palette/palette.json`):')
    A('outline `#0e0e11`, shadow `#24242a`, base `#3d3c42`, light `#54545b`, violet `#8b8cff`, violet_dk `#6364cd`, glint `#cdceff`, white `#f6f6ff`.')
    A('Render it with nearest-neighbour only. Use integer scales (x1, x2, x4, x8, x16) or a canvas that is a multiple of 64 / 32 px; 28 px is a non-integer 0.4375x and will shimmer.')
    A('')
    A('## Normalisation (why the buddy "stands in the same spot")')
    A('- S1 idle is the master: 1 source cell = exactly 2x2 logical px.')
    A('- Every other frame is scaled so its **body** (hands/fx removed by morphological opening, area-equivalent) matches S1 body size (see `scale_info.body_ratio_vs_S1` in the manifest: the redone S2/S4 are ~1.0; S5-S8 were drawn smaller and are scaled up 1.1x-1.3x).')
    A('- Body centre is x = 32.0 and the body bottom edge (ground line) is y = 56 in every state. Effects can go beyond the body but stay in the 64 frame (S7 touches the frame edge: arms/sparkles).')
    A('- Note: S1 is the coarsest grid (24 cells across); S3 and S8 were drawn on finer grids, so their internal detail is denser than S1 after normalising.')
    A('')
    A('## Folder map')
    A('- `states/Sx_name/composite_64.png`, `composite_512_8x.png`, `composite_1024_16x.png`, `composite.svg` (groups body/hand_l/hand_r/eyes_l/eyes_r/fx, one path per colour, rect-only, crispEdges).')
    A('- `states/Sx_name/layers/` body, hand_l, hand_r, eyes_l, eyes_r, fx as 64 px PNG, 16x PNG and SVG, **all on the same 64x64 canvas** (drop them on top of each other at 0,0). Missing file = nothing in that layer.')
    A('- `states/Sx_name/fx_parts/` each separate sparkle/glyph/ring as a cropped PNG; bbox in manifest so Rive can animate them individually.')
    A('- `rig/base/body_neutral*` the S1 body with eyes AND hands removed (eye holes filled): the base for procedural animation (breathe, squash, look-at).')
    A('- `rig/eyes/` eye variants as {name}_l / _r / _pair (64 canvas, in place): open_round, blink_line, blink_half, glance_up/left/right (these 5 synthesised from S1), thinking_uneven, typing, terminal, searching, sleepy_halflid, happy_arcs, spirals.')
    A('- `rig/hands/` every hand per state (canvas-aligned) with shoulder pivots in the manifest.')
    A('- `rig/fx_clean/` hand-drawn crisp fx (plus, star, dots, `>_`, !, ?, ring) to replace ragged re-quantised ones.')
    A('- `previews/` contact sheets (dark `#16171a`, light), 28 px strips, and `layer_split_debug.png` (layers tinted: body grey, eye L green, eye R yellow, hand L orange, hand R cyan, fx magenta).')
    A('- `source_ref/` the original 2048 stills (downsized to 512) and P06 reference for art direction.')
    A('- `manifest.json` states, files, anchors (body centre, baseline, eye centres/bboxes, hand pivots in 64-grid coords, pixel centres at +0.5), palette, rig library.')
    A('')
    A('## Layer order, bottom to top')
    A('body, hand_l, hand_r, eyes_l, eyes_r, fx. Eye holes in the body layer are filled so body + eyes recomposes exactly to the composite (`recompose_diff_px` = 0 for all states).')
    A('')
    A('## Per-state notes (as of this build)')
    for m in manifest['states']:
        A('- **%s %s** - %s' % (m['id'], m['label'], QUALITY_NOTES.get(m['id'], '')))
    A('')
    A('## Honest limits')
    A('- Layers are split automatically by colour and region. Where a hand is drawn on top of the body (S2 chin, S3 typing) it cannot be split; see notes.')
    A('- The 5 synthesised eye variants (blink, glances) are mechanical edits of the S1 eyes, not new art. Rive can produce blink with scaleY on the eye layer; glances with translation.')
    A('- The per-state fx are source art re-quantised; prefer `rig/fx_clean` where they look ragged.')
    open(path, 'w').write('\n'.join(L) + '\n')


# ---------------------------------------------------------------------------------------------
def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    for sub in ('states', 'rig/eyes', 'rig/hands', 'rig/base', 'rig/fx_clean', 'previews', 'palette', 'source_ref'):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)

    # ---- load + snap
    labs, meas = {}, {}
    for sid, fn, key, lbl in STATES:
        p = os.path.join(SRC, fn)
        labs[sid] = load_and_snap(p)
        meas[sid] = measure_body(labs[sid])
        print(sid, 'body', meas[sid])
    # ---- master scale from S1
    c1, ph1, sc1 = cell_size_fit(labs['S1'])
    print('S1 cell fit: c=%.2f phase=%s score=%.3f' % (c1, ph1, sc1))
    p1 = c1 / K_MASTER                                   # source px per logical px, S1 master
    A1 = math.sqrt(meas['S1']['W'] * meas['S1']['H'])
    frames, infos = {}, {}
    for sid, fn, key, lbl in STATES:
        m = meas[sid]
        A = math.sqrt(m['W'] * m['H'])
        p = p1 * A / A1                                  # normalise body (area-equivalent) to S1
        cxs, bs = m['cx'], m['bottom']
        if sid == 'S1':
            # snap S1 to its own cell lattice so every S1 cell becomes exactly KxK logical px
            xs0 = cxs - CX * p; ys0 = bs - BASE * p
            sx = (ph1[0] - xs0) % p; sy = (ph1[1] - ys0) % p
            if sx > p / 2: sx -= p
            if sy > p / 2: sy -= p
            cxs += sx; bs += sy
        g = resample(labs[sid], cxs, bs, p)
        g = clean_specks(g)
        fixnote = None
        if sid == 'S4':
            g, sft = relocate_eyes(g); fixnote = 'S4 eyes moved %d logical px (%d source cell) inward so they no longer overlap the face outline' % (sft, sft // 2)
            print(fixnote)
        frames[sid] = g
        infos[sid] = dict(scale_src_px_per_logical=round(p, 2), body_W=m['W'], body_H=m['H'], body_ratio_vs_S1=round(A / A1, 3),
                          aspect_WoverH=round(m['W'] / m['H'], 3))
        # overflow check: fx touching frame edge
        edge = (g[0].max() >= 0) or (g[-1].max() >= 0) or (g[:, 0].max() >= 0) or (g[:, -1].max() >= 0)
        infos[sid]['touches_frame_edge'] = bool(edge)
        infos[sid]['fix'] = fixnote

    # ---- layers
    layers, owners = {}, {}
    for sid, fn, key, lbl in STATES:
        g = frames[sid]
        owner, linfo, zone = split_layers(g, key)
        owners[sid] = owner
        body_g = fill_eye_holes(g, owner)
        L = dict(
            body=layer_img(g, owner, [0], fill_g=body_g),
            eyes_l=layer_img(g, owner, [1]),
            eyes_r=layer_img(g, owner, [2]),
            hand_l=layer_img(g, owner, [3]),
            hand_r=layer_img(g, owner, [4]),
            fx=layer_img(g, owner, [5]),
        )
        # body layer includes the eye-hole fill (fill only where eyes were)
        hole = np.isin(owner, (1, 2))
        L['body'] = np.where(hole, body_g, L['body'])
        layers[sid] = L
        infos[sid].update(linfo)
        # verify layers recompose to the frame
        comp = composite([L['body'], L['hand_l'], L['hand_r'], L['eyes_l'], L['eyes_r'], L['fx']])
        diff = int(((comp != g)).sum())
        infos[sid]['recompose_diff_px'] = diff

    # ---- per-state exports
    manifest_states = []
    for sid, fn, key, lbl in STATES:
        g = frames[sid]; L = layers[sid]
        d = os.path.join(OUT, 'states', '%s_%s' % (sid, key)); os.makedirs(os.path.join(d, 'layers'), exist_ok=True)
        save_png(g, os.path.join(d, 'composite_64.png'))
        save_png(g, os.path.join(d, 'composite_512_8x.png'), 8)
        save_png(g, os.path.join(d, 'composite_1024_16x.png'), 16)
        order = [('body', L['body']), ('hand_l', L['hand_l']), ('hand_r', L['hand_r']), ('eyes_l', L['eyes_l']), ('eyes_r', L['eyes_r']), ('fx', L['fx'])]
        open(os.path.join(d, 'composite.svg'), 'w').write(svg_groups(order))
        files = {}
        for name, lg in order:
            if (lg >= 0).any():
                save_png(lg, os.path.join(d, 'layers', name + '_64.png'))
                save_png(lg, os.path.join(d, 'layers', name + '_1024_16x.png'), 16)
                open(os.path.join(d, 'layers', name + '.svg'), 'w').write(svg_groups([(name, lg)]))
                files[name] = 'states/%s_%s/layers/%s' % (sid, key, name)
        # fx parts
        fxp = []
        fxm = L['fx'] >= 0
        lb, nb = ndi.label(fxm, structure=np.ones((3, 3)))
        os.makedirs(os.path.join(d, 'fx_parts'), exist_ok=True)
        for i in range(1, nb + 1):
            m = lb == i; yy, xx = np.where(m)
            x0, y0, x1, y1 = int(xx.min()), int(yy.min()), int(xx.max() + 1), int(yy.max() + 1)
            part = np.where(m, g, -1)
            crop = part[y0:y1, x0:x1]
            Image.fromarray(to_rgba(crop), 'RGBA').save(os.path.join(d, 'fx_parts', 'fx_%02d.png' % i))
            fxp.append(dict(file='states/%s_%s/fx_parts/fx_%02d.png' % (sid, key, i), bbox=[x0, y0, x1, y1], centre=[(x0 + x1) / 2, (y0 + y1) / 2], area=int(m.sum())))
        # anchors
        def centroid(lg):
            yy, xx = np.where(lg >= 0)
            return None if len(xx) == 0 else [round(float(xx.mean() + 0.5), 1), round(float(yy.mean() + 0.5), 1)]
        def bbox(lg):
            yy, xx = np.where(lg >= 0)
            return None if len(xx) == 0 else [int(xx.min()), int(yy.min()), int(xx.max() + 1), int(yy.max() + 1)]
        bb = infos[sid]['body_bbox']
        anchors = dict(
            body_centre=[float((bb[0] + bb[2]) / 2), float((bb[1] + bb[3]) / 2)],
            baseline_y=BASE, body_bbox=bb,
            eye_l=centroid(L['eyes_l']), eye_r=centroid(L['eyes_r']), eye_l_bbox=bbox(L['eyes_l']), eye_r_bbox=bbox(L['eyes_r']),
            hand_l=centroid(L['hand_l']), hand_r=centroid(L['hand_r']), hand_l_bbox=bbox(L['hand_l']), hand_r_bbox=bbox(L['hand_r']),
        )
        # hand shoulder pivot = hand pixel nearest to body centre
        for side in ('l', 'r'):
            lg = L['hand_' + side]
            yy, xx = np.where(lg >= 0)
            if len(xx):
                bc = anchors['body_centre']
                j = np.argmin((xx + .5 - bc[0]) ** 2 + (yy + .5 - bc[1]) ** 2)
                anchors['hand_%s_pivot' % side] = [float(xx[j] + .5), float(yy[j] + .5)]
            else:
                anchors['hand_%s_pivot' % side] = None
        comps = [dict(c, bbox=c['bbox']) for c in infos[sid]['components']]
        manifest_states.append(dict(
            id=sid, key=key, label=lbl, source=fn, composite='states/%s_%s/composite_64.png' % (sid, key),
            composite_8x='states/%s_%s/composite_512_8x.png' % (sid, key), composite_16x='states/%s_%s/composite_1024_16x.png' % (sid, key),
            composite_svg='states/%s_%s/composite.svg' % (sid, key),
            layers={k: v for k, v in files.items()}, fx_parts=fxp, anchors=anchors,
            scale_info={k: infos[sid][k] for k in ('scale_src_px_per_logical', 'body_ratio_vs_S1', 'aspect_WoverH', 'touches_frame_edge', 'recompose_diff_px')},
            component_classes=[dict(cls=c.get('cls'), area=c['area'], bbox=c['bbox']) for c in comps],
        ))

    # ---- rig base (S1 master body, no eyes, no hands)
    base = layers['S1']['body']
    save_png(base, os.path.join(OUT, 'rig/base/body_neutral_64.png'))
    save_png(base, os.path.join(OUT, 'rig/base/body_neutral_1024_16x.png'), 16)
    open(os.path.join(OUT, 'rig/base/body_neutral.svg'), 'w').write(svg_groups([('body', base)]))
    save_png(composite([base, layers['S1']['hand_l'], layers['S1']['hand_r']]), os.path.join(OUT, 'rig/base/body_with_hands_S1_64.png'))

    # ---- eye library
    eyelib = {}
    def put_eye(name, gl, gr, src, synth=False):
        pair = composite([gl, gr])
        d = os.path.join(OUT, 'rig/eyes')
        for side, lg in (('l', gl), ('r', gr)):
            if (lg >= 0).any():
                save_png(lg, os.path.join(d, '%s_%s_64.png' % (name, side)))
                save_png(lg, os.path.join(d, '%s_%s_1024_16x.png' % (name, side)), 16)
                open(os.path.join(d, '%s_%s.svg' % (name, side)), 'w').write(svg_groups([('eye_' + side, lg)]))
        save_png(pair, os.path.join(d, '%s_pair_64.png' % name))
        open(os.path.join(d, '%s_pair.svg' % name), 'w').write(svg_groups([('eyes', pair)]))
        yy, xx = np.where(pair >= 0)
        eyelib[name] = dict(from_state=src, synthesised=synth, files='rig/eyes/%s_{l,r,pair}' % name,
                            bbox=[int(xx.min()), int(yy.min()), int(xx.max() + 1), int(yy.max() + 1)])
    S1L, S1R = layers['S1']['eyes_l'], layers['S1']['eyes_r']
    put_eye('open_round', S1L, S1R, 'S1')
    for sid, nm in (('S2', 'thinking_uneven'), ('S3', 'typing'), ('S4', 'terminal'), ('S5', 'searching'), ('S6', 'sleepy_halflid'), ('S7', 'happy_arcs'), ('S8', 'spirals')):
        put_eye(nm, layers[sid]['eyes_l'], layers[sid]['eyes_r'], sid)
    # synthesised from S1 open eyes
    def shift(lg, dx, dy):
        o = np.full_like(lg, -1)
        ys, xs = np.where(lg >= 0)
        for y, x in zip(ys, xs):
            ny, nx = y + dy, x + dx
            if 0 <= ny < N and 0 <= nx < N: o[ny, nx] = lg[y, x]
        return o
    def blink_line(lg, thick=2):
        ys, xs = np.where(lg >= 0)
        o = np.full_like(lg, -1)
        if len(xs) == 0: return o
        cy = int(round((ys.min() + ys.max() + 1) / 2.0)) - thick // 2
        for x in range(xs.min() + 1, xs.max()):
            for t in range(thick): o[cy + t, x] = PNAMES.index('violet')
        return o
    def blink_half(lg):
        ys, xs = np.where(lg >= 0)
        o = lg.copy(); cut = ys.min() + (ys.max() + 1 - ys.min()) // 2
        o[:cut] = -1
        return o
    put_eye('blink_line', blink_line(S1L), blink_line(S1R), 'S1', True)
    put_eye('blink_half', blink_half(S1L), blink_half(S1R), 'S1', True)
    put_eye('glance_up', shift(S1L, 0, -2), shift(S1R, 0, -2), 'S1', True)
    put_eye('glance_left', shift(S1L, -2, 0), shift(S1R, -2, 0), 'S1', True)
    put_eye('glance_right', shift(S1L, 2, 0), shift(S1R, 2, 0), 'S1', True)

    # ---- hand set
    handlib = {}
    for sid, fn, key, lbl in STATES:
        for side in ('l', 'r'):
            lg = layers[sid]['hand_' + side]
            if (lg >= 0).any():
                nm = '%s_%s_%s' % (key, 'hand', side)
                save_png(lg, os.path.join(OUT, 'rig/hands', nm + '_64.png'))
                save_png(lg, os.path.join(OUT, 'rig/hands', nm + '_1024_16x.png'), 16)
                open(os.path.join(OUT, 'rig/hands', nm + '.svg'), 'w').write(svg_groups([('hand_' + side, lg)]))
                handlib[nm] = dict(from_state=sid, pivot=[m for m in manifest_states if m['id'] == sid][0]['anchors']['hand_%s_pivot' % side])

    # ---- previews
    ordered = [frames[s[0]] for s in STATES]
    labels = ['%s %s' % (s[0], s[2]) for s in STATES]
    for bgk in ('dark', 'light'):
        contact(ordered, labels, bgk, 8, title='luka-ai-hub pixel buddy - cleaned set, 64x64 @8x (red = centre + baseline)').convert('RGB').save(os.path.join(OUT, 'previews', 'contact_sheet_%s.png' % bgk))
    # 28px strip: how the hub would draw a 64px frame at 28 css px (nearest) + 56 (2x dpr) + zoomed copy for eyes
    def strip(bgk, size, zoom):
        pad = 6; W = len(STATES) * (size * zoom + pad) + pad; H = size * zoom + 2 * pad
        sh = Image.new('RGBA', (W, H), (*BG_HEX[bgk], 255))
        for i, g in enumerate(ordered):
            im = Image.fromarray(to_rgba(g), 'RGBA').resize((size, size), Image.NEAREST).resize((size * zoom, size * zoom), Image.NEAREST)
            sh.alpha_composite(im, (pad + i * (size * zoom + pad), pad))
        return sh.convert('RGB')
    strip('dark', 28, 1).save(os.path.join(OUT, 'previews', 'strip_28px_actual_dark.png'))
    strip('light', 28, 1).save(os.path.join(OUT, 'previews', 'strip_28px_actual_light.png'))
    strip('dark', 28, 4).save(os.path.join(OUT, 'previews', 'strip_28px_zoom4x_dark.png'))
    strip('light', 28, 4).save(os.path.join(OUT, 'previews', 'strip_28px_zoom4x_light.png'))
    strip('dark', 32, 4).save(os.path.join(OUT, 'previews', 'strip_32px_integer_zoom4x_dark.png'))
    # layer debug sheet: each state's layers tinted
    tint = {'body': (90, 90, 110), 'eyes_l': (120, 255, 120), 'eyes_r': (255, 255, 120), 'hand_l': (255, 140, 60), 'hand_r': (60, 200, 255), 'fx': (255, 80, 220)}
    dbg = []
    for sid, *_ in STATES:
        a = np.zeros((N, N, 4), np.uint8)
        for nm, col in tint.items():
            m = layers[sid][nm] >= 0
            a[m] = (*col, 255)
        dbg.append(a)
    W = 4 * (N * 6 + 16) + 16; H = 2 * (N * 6 + 16) + 16
    sh = Image.new('RGBA', (W, H), (*BG_HEX['dark'], 255))
    for i, a in enumerate(dbg):
        sh.alpha_composite(Image.fromarray(a, 'RGBA').resize((N * 6, N * 6), Image.NEAREST), (16 + (i % 4) * (N * 6 + 16), 16 + (i // 4) * (N * 6 + 16)))
    sh.convert('RGB').save(os.path.join(OUT, 'previews', 'layer_split_debug.png'))

    # palette
    pal = Image.new('RGB', (K * 64, 64))
    for i, (_, rgb, _) in enumerate(PALETTE):
        pal.paste(rgb, (i * 64, 0, i * 64 + 64, 64))
    pal.save(os.path.join(OUT, 'palette', 'palette.png'))
    open(os.path.join(OUT, 'palette', 'palette.json'), 'w').write(json.dumps({n: hexc(c) for n, c, _ in PALETTE}, indent=2))

    # source reference
    for f in ('P06_Pixel.png',):
        sp = os.path.join(ROOT, 'proposals', f)
        if os.path.exists(sp):
            Image.open(sp).convert('RGB').resize((1376, 768), Image.LANCZOS).save(os.path.join(OUT, 'source_ref', 'P06_Pixel_reference_1376.png'))
    for sid, fn, key, lbl in STATES:
        Image.open(os.path.join(SRC, fn)).convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'source_ref', '%s_source_512.png' % sid))

    manifest = dict(
        name='luka-ai-hub pixel buddy (P06 Pixel brain dot) - Rive-ready pack',
        generated_by='pipeline/build_pack.py', canvas=[N, N], grid='64x64 logical pixels, integer, no anti-aliasing',
        coordinate_system='64-grid units, origin top-left, +y down; pixel centres at +0.5',
        baseline_y=BASE, body_centre_x=CX, master_scale_note='S1 idle is the master: 1 source cell = %d logical px; other states are scaled so the body (area-equivalent) matches S1' % K_MASTER,
        palette={n: hexc(c) for n, c, _ in PALETTE},
        layer_order_bottom_to_top=['body', 'hand_l', 'hand_r', 'eyes_l', 'eyes_r', 'fx'],
        states=manifest_states,
        rig=dict(base_body='rig/base/body_neutral', eyes=eyelib, hands=handlib, fx_clean=export_clean_fx(os.path.join(OUT, 'rig/fx_clean'))),
        quality_notes=QUALITY_NOTES,
    )
    json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1, default=lambda o: o.item() if hasattr(o, 'item') else str(o))
    # quality report
    q = []
    for m in manifest_states:
        q.append('%s %-11s body_scale_vs_S1=%.2f recompose_diff=%d touches_edge=%s hands=%s/%s eyes=%s/%s fx_parts=%d' % (
            m['id'], m['key'], m['scale_info']['body_ratio_vs_S1'], m['scale_info']['recompose_diff_px'], m['scale_info']['touches_frame_edge'],
            'L' if m['anchors']['hand_l'] else '-', 'R' if m['anchors']['hand_r'] else '-',
            'L' if m['anchors']['eye_l'] else '-', 'R' if m['anchors']['eye_r'] else '-', len(m['fx_parts'])))
    open(os.path.join(OUT, 'previews', 'build_report.txt'), 'w').write('\n'.join(q) + '\n')
    print('\n'.join(q))
    return manifest


def zip_pack():
    if os.path.exists(ZIP): os.remove(ZIP)
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED) as z:
        for r, ds, fs in os.walk(OUT):
            for f in sorted(fs):
                full = os.path.join(r, f)
                z.write(full, os.path.join('pixel-mascot-pack', os.path.relpath(full, OUT)))
    print('zip', ZIP, os.path.getsize(ZIP))


if __name__ == '__main__':
    main()
    write_readme(json.load(open(os.path.join(OUT, 'manifest.json'))), os.path.join(OUT, 'README.md'))
    shutil.copy(os.path.abspath(__file__), os.path.join(OUT, 'build_pack.py'))
    zip_pack()
