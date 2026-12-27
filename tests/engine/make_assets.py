# 엔진 시험용 합성 그림 — 역광(밝은 구름 + 어두운 앞산) · 안개 낀 산 · 노이즈 판
# python3 tests/engine/make_assets.py
import os
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'assets')
rng = np.random.default_rng(7)


def fractal(h, w, beta=2.0, seed=0):
    """1/f 노이즈(0..1)"""
    r = np.random.default_rng(seed)
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.fftfreq(w)[None, :]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1
    spec = (r.normal(size=(h, w)) + 1j * r.normal(size=(h, w))) / f ** (beta / 2)
    spec[0, 0] = 0
    n = np.real(np.fft.ifft2(spec))
    n = (n - n.min()) / (n.max() - n.min())
    return n


def encode(lin):
    lin = np.clip(lin, 0, 1)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)


def save(name, lin, q=92):
    img = (encode(lin) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(img).save(os.path.join(OUT, name), quality=q, subsampling=0)
    print(name, img.shape)


def ridge(w, base, amp, seed, beta=2.4):
    n = fractal(8, w * 2, beta, seed)[0, :w]
    return base + (n - 0.5) * amp


def backlit(w=1500, h=1000):
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    # 하늘: 거의 흰색, 구름 결은 옅게
    cloud = fractal(h, w, 2.6, 1)
    fine = fractal(h, w, 1.6, 2)
    sky = 0.62 + 0.3 * cloud + 0.07 * (fine - 0.5)
    sun = np.exp(-(((x - 0.7) * w / h) ** 2 + (y - 0.22) ** 2) / 0.012)
    sky = sky + 1.2 * sun
    sky_rgb = np.stack([sky * 0.97, sky * 0.99, sky * 1.05], -1)
    # 앞산: 어둡고 결이 많다
    line = ridge(w, 0.56, 0.22, 3)
    trees = (fractal(8, w * 2, 1.2, 4)[0, :w] - 0.5) * 0.035
    line = line + trees
    rock = fractal(h, w, 1.9, 5)
    grit = fractal(h, w, 1.0, 6)
    g = 0.012 + 0.05 * rock + 0.02 * grit
    ground = np.stack([g * 0.9, g * 1.05, g * 0.75], -1)
    # 색 있는 것 몇 개(그림자 안)
    for cx, cy, col in [(0.25, 0.8, (0.09, 0.02, 0.015)), (0.55, 0.86, (0.02, 0.035, 0.09)), (0.8, 0.78, (0.08, 0.06, 0.01))]:
        m = np.exp(-(((x - cx) * w / h) ** 2 + (y - cy) ** 2) / 0.004)[..., None]
        ground = ground * (1 - m) + np.array(col) * (0.6 + 0.8 * rock[..., None]) * m
    mask = (y > line[None, :]).astype(float)[..., None]
    save('backlit.jpg', sky_rgb * (1 - mask) + ground * mask)


def haze(w=1500, h=1000):
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    air = np.array([0.72, 0.76, 0.82])
    sky = np.stack([0.35 + 0.3 * y, 0.5 + 0.25 * y, 0.8 + 0.05 * y], -1) * np.ones((1, w, 1))
    img = sky * 0.25 + air * 0.75
    tex = fractal(h, w, 1.7, 11)[..., None]
    layers = [(0.42, 0.10, 0.10, (0.10, 0.14, 0.10)), (0.50, 0.12, 0.2, (0.09, 0.14, 0.08)), (0.60, 0.14, 0.38, (0.08, 0.13, 0.06)), (0.72, 0.12, 0.62, (0.07, 0.12, 0.05)), (0.86, 0.10, 0.92, (0.05, 0.09, 0.03))]
    for i, (base, amp, t, col) in enumerate(layers):
        line = ridge(w, base, amp, 20 + i)
        m = (y > line[None, :]).astype(float)[..., None]
        j = np.array(col) * (0.5 + 1.1 * tex)
        img = img * (1 - m) + (j * t + air * (1 - t)) * m
    # 가까운 나무 몇 그루(안개 없음)
    for cx in (0.12, 0.3, 0.83):
        m = ((np.abs(x - cx) < 0.012 + 0.03 * np.clip(y - 0.55, 0, 1)) & (y > 0.5)).astype(float)[..., None]
        img = img * (1 - m) + np.array((0.02, 0.035, 0.015)) * (0.6 + tex) * m
    save('haze.jpg', img)


def noisy(w=1200, h=800):
    y = np.linspace(0, 1, h)[:, None]
    x = np.linspace(0, 1, w)[None, :]
    base = np.stack([0.05 + 0.5 * x + 0 * y, 0.05 + 0.45 * x + 0 * y, 0.06 + 0.4 * x + 0 * y], -1)
    # 또렷한 경계 · 가는 줄
    for k in range(8):
        x0 = 0.08 + k * 0.11
        m = ((np.abs(x - x0) < 0.02) & (y > 0.15) & (y < 0.45)).astype(float)[..., None]
        col = np.array([(0.5, 0.1, 0.1), (0.5, 0.3, 0.05), (0.5, 0.5, 0.05), (0.1, 0.4, 0.1), (0.05, 0.4, 0.4), (0.08, 0.1, 0.5), (0.3, 0.1, 0.5), (0.5, 0.08, 0.4)][k])
        base = base * (1 - m) + col * m
    stripes = ((np.sin(x * w / (2 + 6 * y)) > 0) & (y > 0.6)).astype(float)[..., None]
    base = base * (1 - 0.5 * stripes)
    # 밝기 노이즈 + 색 얼룩 노이즈
    luma_n = rng.normal(0, 1, (h, w, 1)) * 0.035 * np.sqrt(base.mean(-1, keepdims=True) + 0.02)
    chroma = np.stack([fractal(h, w, 0.6, 31 + c) - 0.5 for c in range(3)], -1) * 0.12 * np.sqrt(base.mean(-1, keepdims=True) + 0.02)
    save('noisy.jpg', base + luma_n + chroma, q=96)


os.makedirs(OUT, exist_ok=True)
backlit()
haze()
noisy()
