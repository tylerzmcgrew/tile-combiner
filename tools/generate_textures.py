#!/usr/bin/env python3
"""
Procedural seamless texture generator for the Tile Combiner module.

Every texture is built only from periodic operations (FFT-filtered noise, wrapped Voronoi
cells, integer-frequency waves, np.roll based shading), so each image tiles perfectly in
both directions. The lowest noise frequencies are removed on purpose so there are no big
blobs or gradients that would make the repeat easy to spot.

All output is original work released under CC0 1.0 (public domain).
Usage: python3 generate_textures.py <output_dir>
"""
import os, sys
import numpy as np
from PIL import Image

N = 1024
THUMB = 192

def rng_for(name):
    return np.random.default_rng(sum(ord(c) * 31 ** i for i, c in enumerate(name)) % (2**32))

# ---------------------------------------------------------------- noise tools
_fx = np.fft.fftfreq(N)[None, :]
_fy = np.fft.fftfreq(N)[:, None]
_rad = np.hypot(_fx, _fy) * N  # radial frequency in cycles per image

def norm01(a, lo=2, hi=98):
    l, h = np.percentile(a, [lo, hi])
    return np.clip((a - l) / (h - l + 1e-9), 0, 1)

def fnoise(rng, beta=2.0, kmin=3.0, kmax=None, aniso=None):
    """Periodic noise. beta = spectral slope (higher = smoother). kmin removes the lowest
    frequencies (no large blobs). aniso=(angle_rad, stretch) elongates features."""
    w = rng.standard_normal((N, N))
    F = np.fft.fft2(w)
    r = _rad.copy()
    if aniso is not None:
        ang, stretch = aniso
        u = _fx * np.cos(ang) + _fy * np.sin(ang)
        v = -_fx * np.sin(ang) + _fy * np.cos(ang)
        r = np.hypot(u * N * stretch, v * N / stretch)
    amp = 1.0 / np.maximum(r, 1.0) ** (beta / 2.0)
    amp[_rad < kmin] = 0
    if kmax:
        amp *= np.exp(-(_rad / kmax) ** 4)
    out = np.real(np.fft.ifft2(F * amp))
    return norm01(out)

def smooth(x, a, b):
    t = np.clip((x - a) / (b - a + 1e-9), 0, 1)
    return t * t * (3 - 2 * t)

def ramp(v, stops):
    """stops: list of (pos, (r,g,b)). v in 0..1 -> HxWx3 float 0..255"""
    pos = np.array([s[0] for s in stops])
    out = np.zeros(v.shape + (3,))
    for c in range(3):
        out[..., c] = np.interp(v, pos, [s[1][c] for s in stops])
    return out

def voronoi(rng, g, jitter=1.0):
    """Tileable Voronoi. Returns F1, F2, a random value per nearest cell, the cell size and
    `edge` = true distance in pixels from the pixel to the nearest cell border."""
    cs = N / g
    pts = (rng.random((g, g, 2)) - 0.5) * jitter + 0.5
    vals = rng.random((g, g))
    Y, X = np.mgrid[0:N, 0:N].astype(np.float32)
    ci = (X // cs).astype(int)
    cj = (Y // cs).astype(int)
    f1 = np.full((N, N), 1e9, np.float32)
    f2 = np.full((N, N), 1e9, np.float32)
    p1x = np.zeros((N, N), np.float32); p1y = np.zeros((N, N), np.float32)
    p2x = np.zeros((N, N), np.float32); p2y = np.zeros((N, N), np.float32)
    val = np.zeros((N, N), np.float32)
    for dj in (-2, -1, 0, 1, 2):
        for di in (-2, -1, 0, 1, 2):
            ii = ci + di
            jj = cj + dj
            p = pts[jj % g, ii % g]
            px = ((ii + p[..., 0]) * cs).astype(np.float32)
            py = ((jj + p[..., 1]) * cs).astype(np.float32)
            d = np.hypot(X - px, Y - py)
            closer = d < f1
            second = (~closer) & (d < f2)
            # new second-nearest
            p2x = np.where(closer, p1x, np.where(second, px, p2x))
            p2y = np.where(closer, p1y, np.where(second, py, p2y))
            f2 = np.where(closer, f1, np.where(second, d, f2))
            val = np.where(closer, vals[jj % g, ii % g], val)
            p1x = np.where(closer, px, p1x)
            p1y = np.where(closer, py, p1y)
            f1 = np.where(closer, d, f1)
    sep = np.hypot(p1x - p2x, p1y - p2y) + 1e-6
    edge = (f2 * f2 - f1 * f1) / (2 * sep)
    return f1, f2, val, cs, edge

def shade(height, strength=1.0, light=(-0.6, -0.7)):
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5
    s = -(gx * light[0] + gy * light[1]) * strength
    return 1.0 + s

def grain(rng, amount=0.05, blur=0.0):
    g = rng.standard_normal((N, N))
    if blur:
        F = np.fft.fft2(g)
        F *= np.exp(-(_rad / (N / (blur * 6))) ** 2)
        g = np.real(np.fft.ifft2(F))
        g /= g.std() + 1e-9
    return g * amount

def finish(rgb, rng, dither=1.2):
    rgb = rgb + rng.standard_normal(rgb.shape) * dither
    return np.clip(rgb, 0, 255).astype(np.uint8)

# ---------------------------------------------------------------- textures
def grass(rng):
    patch = fnoise(rng, 2.6, kmin=5)
    mid = fnoise(rng, 1.6, kmin=8)
    mask = smooth(fnoise(rng, 2.4, kmin=4), 0.35, 0.65)
    b1 = fnoise(rng, 0.8, kmin=60, aniso=(rng.uniform(0, 3.14), 3.5))
    b2 = fnoise(rng, 0.8, kmin=60, aniso=(rng.uniform(0, 3.14), 3.5))
    blades = b1 * mask + b2 * (1 - mask)
    v = 0.30 * patch + 0.25 * mid + 0.55 * blades
    v = norm01(v, 1, 99)
    rgb = ramp(v, [(0, (26, 52, 20)), (0.35, (52, 88, 30)), (0.7, (88, 128, 44)), (1, (150, 176, 74))])
    dry = smooth(fnoise(rng, 2.2, kmin=6), 0.55, 0.85)[..., None]
    rgb = rgb * (1 - 0.35 * dry) + np.array([150, 130, 60]) * 0.35 * dry * (v[..., None] * 0.6 + 0.4)
    return finish(rgb, rng)

def dirt(rng):
    base = fnoise(rng, 2.0, kmin=4)
    mid = fnoise(rng, 1.3, kmin=10)
    fine = fnoise(rng, 0.5, kmin=80)
    v = norm01(0.4 * base + 0.35 * mid + 0.25 * fine, 1, 99)
    rgb = ramp(v, [(0, (50, 36, 24)), (0.5, (96, 72, 48)), (1, (142, 112, 78))])
    # sparse pebbles of different sizes
    for g, thresh in ((24, 0.86), (38, 0.90)):
        f1, f2, val, cs, edge = voronoi(rng, g, 1.0)
        rad = cs * (0.10 + 0.18 * ((val * 9) % 1.0))
        sel = (val > thresh)
        m = smooth(rad - f1, 0, 1.6) * sel
        dome = np.clip(1 - f1 / np.maximum(rad, 1), 0, 1)
        col = ramp((val * 5) % 1.0, [(0, (84, 72, 60)), (1, (132, 114, 92))])
        col = col * (0.80 + 0.22 * dome[..., None] + 0.12 * fnoise(rng, 0.8, kmin=60)[..., None])
        shadow = smooth(rad * 1.5 - f1, 0, rad * 1.5) * sel * 0.25
        rgb = rgb * (1 - shadow[..., None]) * (1 - m[..., None]) + col * m[..., None]
    return finish(rgb, rng)

def rock(rng):
    f1, f2, val, cs, edge = voronoi(rng, 9, 0.95)
    crack = 1 - smooth(edge, 1.5, 6.0)
    h = smooth(edge, 0, cs * 0.35) + 0.25 * fnoise(rng, 2.0, kmin=6)
    detail = fnoise(rng, 1.1, kmin=12)
    fine = fnoise(rng, 0.5, kmin=80)
    tone = 0.35 + 0.45 * val + 0.25 * (detail - 0.5) + 0.08 * (fine - 0.5)
    tone = np.clip(tone, 0, 1) * np.clip(shade(h, 2.0), 0.75, 1.25)
    rgb = ramp(np.clip(tone, 0, 1), [(0, (40, 38, 36)), (0.45, (108, 102, 94)), (1, (176, 168, 156))])
    rgb = rgb * (1 - 0.8 * crack[..., None])
    return finish(rgb, rng)

def rubble(rng):
    def stones(g, dome):
        f1, f2, val, cs, edge = voronoi(rng, g, 1.0)
        ht = smooth(edge, 0, cs * dome) + 0.10 * fnoise(rng, 1.4, kmin=10)
        tone = 0.32 + 0.5 * val + 0.12 * (fnoise(rng, 1.0, kmin=12) - 0.5)
        tone = np.clip(tone, 0, 1) * np.clip(shade(ht, 3.0), 0.6, 1.35)
        rgb = ramp(np.clip(tone, 0, 1), [(0, (52, 46, 40)), (0.45, (116, 104, 90)), (0.8, (164, 150, 126)), (1, (190, 176, 150))])
        warm = ((val * 7) % 1.0)[..., None]
        rgb = rgb * (0.9 + 0.2 * warm) * (0.15 + 0.85 * smooth(edge, 1.5, 6.0))[..., None]
        return rgb, val
    big, vbig = stones(6, 0.35)
    small, _ = stones(14, 0.35)
    # choose per large stone (not per pixel) so stones are never cut in half
    m = (vbig > 0.45).astype(np.float32)[..., None]
    rgb = big * m + small * (1 - m)
    dust = smooth(fnoise(rng, 2.6, kmin=4), 0.55, 0.95)[..., None] * 0.18
    rgb = rgb * (1 - dust) + np.array([150, 132, 104]) * dust
    rgb *= (1 + grain(rng, 0.05, 0.2))[..., None]
    return finish(rgb, rng)

def gravel(rng):
    f1, f2, val, cs, edge = voronoi(rng, 40, 1.0)
    h = smooth(edge, 0, cs * 0.30)
    shd = np.clip(shade(h, 3.0), 0.6, 1.35)
    tone = 0.25 + 0.65 * val
    rgb = ramp(tone, [(0, (70, 66, 62)), (0.5, (128, 120, 108)), (1, (190, 176, 152))])
    tint = ((val * 13) % 1.0)[..., None]
    rgb = rgb * (0.9 + 0.2 * tint) * shd[..., None] * (0.15 + 0.85 * smooth(edge, 0.6, 2.4))[..., None]
    rgb *= (1 + grain(rng, 0.06, 0.2))[..., None]
    return finish(rgb, rng)

def cobblestone(rng):
    f1, f2, val, cs, edge = voronoi(rng, 9, 0.45)
    h = smooth(edge, 0, cs * 0.30) - 0.4 * (f1 / cs)
    shd = np.clip(shade(h, 3.5), 0.6, 1.35)
    detail = fnoise(rng, 1.2, kmin=14)
    tone = 0.38 + 0.4 * val + 0.2 * (detail - 0.5)
    rgb = ramp(np.clip(tone, 0, 1), [(0, (58, 56, 56)), (0.5, (120, 118, 114)), (1, (180, 176, 168))])
    moss = smooth(fnoise(rng, 2.0, kmin=5), 0.62, 0.9)[..., None] * (1 - smooth(edge, 0, cs * 0.2))[..., None]
    rgb = rgb * shd[..., None] * (0.12 + 0.88 * smooth(edge, 1.5, 5.0))[..., None]
    rgb = rgb * (1 - 0.5 * moss) + np.array([64, 88, 40]) * 0.5 * moss
    rgb *= (1 + grain(rng, 0.05, 0.2))[..., None]
    return finish(rgb, rng)

def cracked_earth(rng):
    f1, f2, val, cs, edge = voronoi(rng, 8, 0.9)
    crack = 1 - smooth(edge, 1.0, 4.5)
    curl = smooth(edge, 0, cs * 0.30)
    base = fnoise(rng, 1.8, kmin=5)
    fine = fnoise(rng, 0.6, kmin=70)
    tone = 0.45 + 0.30 * val + 0.2 * (base - 0.5) + 0.07 * (fine - 0.5)
    tone = np.clip(tone, 0, 1) * (0.88 + 0.12 * curl)
    rgb = ramp(np.clip(tone, 0, 1), [(0, (132, 104, 74)), (0.5, (188, 156, 112)), (1, (226, 198, 150))])
    rgb = rgb * (1 - 0.85 * crack[..., None]) + np.array([34, 24, 16]) * 0.85 * crack[..., None]
    rgb *= (1 + grain(rng, 0.04, 0.2))[..., None]
    return finish(rgb, rng)

def sand(rng):
    warp = fnoise(rng, 2.5, kmin=3, kmax=30)
    warp2 = fnoise(rng, 2.5, kmin=3, kmax=30)
    x = np.arange(N)[None, :] / N
    y = np.arange(N)[:, None] / N
    rip = np.sin(2 * np.pi * (7 * x + 3 * y + 0.35 * warp))
    rip2 = np.sin(2 * np.pi * (-4 * x + 9 * y + 0.35 * warp2))
    ripfine = np.sin(2 * np.pi * (23 * x + 9 * y + 0.8 * warp))
    soft = fnoise(rng, 1.8, kmin=8)
    mid = fnoise(rng, 1.0, kmin=30, kmax=200)
    gr = grain(rng, 1.0, blur=0.18)
    v = 0.5 + 0.05 * rip + 0.035 * rip2 + 0.02 * ripfine + 0.10 * (soft - 0.5) + 0.12 * (mid - 0.5) + 0.20 * gr
    rgb = ramp(np.clip(v, 0, 1), [(0, (160, 130, 92)), (0.5, (205, 178, 130)), (1, (236, 214, 168))])
    return finish(rgb, rng, 1.0)

def mud(rng):
    base = fnoise(rng, 2.2, kmin=4)
    mid = fnoise(rng, 1.4, kmin=10)
    fine = fnoise(rng, 0.7, kmin=60)
    v = norm01(0.45 * base + 0.35 * mid + 0.2 * fine)
    rgb = ramp(v, [(0, (34, 26, 18)), (0.5, (70, 52, 36)), (1, (112, 86, 58))])
    pud = smooth(fnoise(rng, 2.4, kmin=4), 0.66, 0.74)
    wet = ramp(norm01(mid), [(0, (46, 42, 34)), (1, (88, 82, 68))])
    rgb = rgb * (1 - 0.8 * pud[..., None]) + wet * 0.8 * pud[..., None]
    return finish(rgb, rng)

def snow(rng):
    soft = fnoise(rng, 2.6, kmin=4)
    wind = fnoise(rng, 2.0, kmin=6, aniso=(0.5, 2.5))
    fine = fnoise(rng, 0.8, kmin=60)
    spark = (fnoise(rng, 0.2, kmin=200) > 0.985).astype(np.float32)
    v = 0.5 * soft + 0.35 * wind + 0.15 * fine
    rgb = ramp(norm01(v), [(0, (190, 205, 226)), (0.5, (228, 237, 246)), (1, (252, 253, 255))])
    rgb = rgb + spark[..., None] * 25
    return finish(rgb, rng, 0.8)

def water(rng):
    f1, f2, val, cs, edge = voronoi(rng, 7, 1.0)
    f1b, f2b, _, csb, edgeb = voronoi(rng, 10, 1.0)
    caustic = (1 - smooth(edge, 1, 16)) * 0.6 + (1 - smooth(edgeb, 1, 13)) * 0.4
    w1 = fnoise(rng, 2.6, kmin=4, kmax=40)
    x = np.arange(N)[None, :] / N
    y = np.arange(N)[:, None] / N
    rip = np.sin(2 * np.pi * (4 * x + 3 * y + 0.5 * w1)) * 0.5 + 0.5
    deep = fnoise(rng, 2.4, kmin=4)
    v = norm01(0.55 * deep + 0.45 * rip)
    rgb = ramp(v, [(0, (14, 52, 86)), (0.5, (28, 96, 132)), (1, (52, 140, 168))])
    rgb = rgb + caustic[..., None] * np.array([40, 70, 70])
    return finish(rgb, rng)

def lava(rng):
    f1, f2, val, cs, edge = voronoi(rng, 8, 0.95)
    glow = 1 - smooth(edge, 2, 17)
    wob = fnoise(rng, 1.8, kmin=6)
    glow = np.clip(glow * (0.7 + 0.6 * wob), 0, 1)
    h = smooth(edge, 0, cs * 0.35) + 0.2 * fnoise(rng, 1.5, kmin=10)
    crust = np.clip(0.18 + 0.28 * fnoise(rng, 1.2, kmin=14) + 0.1 * val, 0, 1) * np.clip(shade(h, 2.0), 0.7, 1.3)
    rgb = ramp(crust, [(0, (14, 12, 12)), (1, (74, 66, 62))])
    heat = ramp(glow, [(0, (0, 0, 0)), (0.3, (150, 30, 0)), (0.65, (255, 110, 10)), (1, (255, 220, 90))])
    rgb = rgb * (1 - glow[..., None] * 0.9) + heat
    return finish(rgb, rng, 0.6)

def wood_planks(rng):
    planks = 16
    pw = N // planks
    x = np.arange(N)[None, :].repeat(N, 0)
    y = np.arange(N)[:, None].repeat(N, 1)
    idx = x // pw
    local = (x % pw) / pw
    seam_y = rng.integers(0, N, planks)
    tone = rng.random(planks)
    vshift = rng.random(planks)
    seg = ((y - seam_y[idx]) % N) < rng.integers(N // 4, 3 * N // 4, planks)[idx]
    t = np.where(seg, tone[idx], (tone[idx] + 0.37) % 1.0)
    grainv = fnoise(rng, 1.0, kmin=40, aniso=(np.pi / 2, 6.0))
    warp = fnoise(rng, 2.5, kmin=3, kmax=20)
    rings = np.sin(2 * np.pi * (3 * local + 4 * warp * 0.3 + vshift[idx] * 4 + 2 * grainv)) * 0.5 + 0.5
    v = 0.30 + 0.30 * t + 0.20 * rings + 0.25 * (grainv - 0.5)
    rgb = ramp(np.clip(v, 0, 1), [(0, (62, 40, 24)), (0.5, (128, 88, 52)), (1, (182, 138, 88))])
    gap = np.minimum(local, 1 - local) < 0.018
    gapy = np.minimum(((y - seam_y[idx]) % N), N - ((y - seam_y[idx]) % N)) < 2
    rgb = rgb * np.where(gap | gapy, 0.25, 1.0)[..., None]
    return finish(rgb, rng)

TEXTURES = {
    "grass": grass, "sand": sand, "dirt": dirt, "mud": mud, "snow": snow,
    "rock": rock, "rubble": rubble, "gravel": gravel, "cobblestone": cobblestone,
    "cracked-earth": cracked_earth, "water": water, "lava": lava, "wood-planks": wood_planks,
}

def main(out):
    tex_dir = os.path.join(out, "textures")
    thumb_dir = os.path.join(out, "thumbs")
    os.makedirs(tex_dir, exist_ok=True)
    os.makedirs(thumb_dir, exist_ok=True)
    only = sys.argv[2:]
    for name, fn in TEXTURES.items():
        if only and name not in only:
            continue
        print("generating", name, flush=True)
        img = Image.fromarray(fn(rng_for(name)))
        img.save(os.path.join(tex_dir, name + ".webp"), "WEBP", quality=90, method=6)
        img.resize((THUMB, THUMB), Image.LANCZOS).save(os.path.join(thumb_dir, name + ".webp"), "WEBP", quality=85)

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "assets")
