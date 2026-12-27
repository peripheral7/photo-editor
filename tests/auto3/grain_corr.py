# 화면 그림에서 알갱이 크기(자기상관이 절반으로 떨어지는 거리, 화소)를 잰다
from pathlib import Path
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / 'out' / 'auto3'

def half_lag(name):
    a = np.asarray(Image.open(OUT / f'grain-{name}.png').convert('RGB')).astype(float)[..., 1]
    a = a - a.mean()
    c0 = (a * a).mean()
    rho = [1.0] + [float((a[:, :-k] * a[:, k:]).mean() / c0) for k in range(1, 24)]
    for k in range(1, 24):
        if rho[k] < 0.5:
            return k - 1 + (rho[k - 1] - 0.5) / (rho[k - 1] - rho[k]), a.std(), rho[1:5]
    return 24.0, a.std(), rho[1:5]

NAMES = ('s100-z100', 's100-z200', 's100-z50', 's100-crop', 's60-z100', 's60-z200', 's60-crop')
res = {n: half_lag(n) for n in NAMES}
for n, (lag, std, rho) in res.items():
    print(f'{n:10s} 절반 거리 {lag:5.2f}px  표준편차 {std:5.2f}  상관 {[round(r, 2) for r in rho]}')
r200 = res['s100-z200'][0] / res['s100-z100'][0]
r50 = res['s100-z50'][0] / res['s100-z100'][0]
rcrop = res['s100-crop'][0] / res['s100-z100'][0]
rcrop60 = res['s60-crop'][0] / res['s60-z100'][0]
print(f'크기 100: 200%/100% = {r200:.2f}(2 근처) · 50%/100% = {r50:.2f}(0.5 근처) · 자른 뒤/앞 = {rcrop:.2f}(1 근처)')
print(f"크기 60: 200%/100% = {res['s60-z200'][0] / res['s60-z100'][0]:.2f}(잔 겹이 2화소 바닥에 걸려 2 보다 작다) · 자른 뒤/앞 = {rcrop60:.2f}")
assert 1.8 < r200 < 2.2, r200
assert 0.9 < rcrop < 1.1 and 0.9 < rcrop60 < 1.1, (rcrop, rcrop60)
print('ok')
