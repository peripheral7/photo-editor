#!/usr/bin/env python3
# 디코더 시험 파일 만들기 — python3 tests/decode/make-assets.py [--big]
#   scene.dng   베이어 DNG(해 주변 센서 넘침, 내장 JPEG 미리보기, 썸네일)
#   ramp.dng    회색 · 주황 · 하늘색 밝기 계단(하이라이트 여유 수치 확인용, 텅스텐 화이트밸런스, 미리보기 없음)
#   rot.dng     Orientation=6 작은 DNG(미리보기 JPEG 에 회전 정보 없음)
#   nopv.dng    Orientation=3, 내장 JPEG 없이 IFD0 의 작은 RGB 그림만
#   fake.nef    NEF 구조(IFD0 썸네일 · SubIFD JPEG · 메이커노트 미리보기)만 흉내 — 원본 자료는 쓰레기값
#   fake.raf / fake.cr3 / fake.rw2 / fake.orf   그릇 구조만 흉내(내장 JPEG 찾기 시험)
#   scene.heic(8비트) · rot.heic(회전) · ten.heic(10비트) · p3.heic(Display P3 nclx) · p3icc.heic(ICC) · hlg.heic(HDR HLG 10비트)
#   deep.png(16비트 PNG) · deep.tif(16비트 TIFF LZW) · deep-zip.tif(Deflate) · deep-raw.tif(무압축) · exif.jpg(EXIF + 회전 6)
#   필요: pip install numpy pillow pillow-heif tifffile imagecodecs
#   --big: tests/assets/big/big.dng (4,500만 화소, git 제외)
import io
import os
import struct
import sys
import zlib

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'assets')
SCENE = os.path.join(HERE, '..', 'assets', 'scene.jpg')
BIG = os.path.join(HERE, '..', 'assets', 'big')

# 카메라 모형(XYZ D65 → 카메라, D750 비슷한 값)
CM = np.array([[0.9020, -0.2890, -0.0715], [-0.4535, 1.2436, 0.2348], [-0.0934, 0.1919, 0.7086]])
SRGB_TO_XYZ = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
BLACK = 600
WHITE = 16383
# 장면 흰색(선형 1.0)이 초록 채널 포화의 이 비율에 온다 → 그 위 0.74 EV 가 센서 여유
SENSOR_EXPOSURE = 0.6
# HLG 기준 흰색(75% 신호)의 장면 빛
HLG_WHITE = 0.265


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def planck_xy(kelvin):
    t = float(kelvin)
    if t <= 4000:
        x = -0.2661239e9 / t**3 - 0.2343589e6 / t**2 + 0.8776956e3 / t + 0.17991
    else:
        x = -3.0258469e9 / t**3 + 2.1070379e6 / t**2 + 0.2226347e3 / t + 0.24039
    if t <= 2222:
        y = -1.1063814 * x**3 - 1.3481102 * x**2 + 2.18555832 * x - 0.20219683
    elif t <= 4000:
        y = -0.9549476 * x**3 - 1.37418593 * x**2 + 2.09137015 * x - 0.16748867
    else:
        y = 3.081758 * x**3 - 5.8733867 * x**2 + 3.75112997 * x - 0.37001483
    return x, y


def neutral_for(kelvin=None):
    """그 광원의 흰색이 카메라에 찍히는 값(G=1)"""
    if kelvin is None:
        xyz = SRGB_TO_XYZ @ np.ones(3)
    else:
        x, y = planck_xy(kelvin)
        xyz = np.array([x / y, 1.0, (1 - x - y) / y])
    n = CM @ xyz
    return n / n[1]


def scene_linear(size):
    im = Image.open(SCENE).convert('RGB').resize(size, Image.LANCZOS)
    lin = srgb_to_linear(np.asarray(im) / 255.0)
    # 해 주변을 장면 밝기 8배까지 올린다(원본 JPEG 은 1.0 에서 잘려 있다)
    lum = lin @ np.array([0.2126, 0.7152, 0.0722])
    t = np.clip((lum - 0.55) / 0.45, 0, 1)
    return lin * (1 + 7 * t**2)[..., None], im


def ramp_linear(w=512, h=192):
    """가로로 0.04..6.0(로그) 밝기 계단 세 줄: 회색 · 주황 · 하늘색"""
    x = np.linspace(0, 1, w)
    level = 0.04 * (6.0 / 0.04) ** x
    colors = [np.array([1.0, 1.0, 1.0]), np.array([1.0, 0.45, 0.12]), np.array([0.35, 0.6, 1.0])]
    out = np.zeros((h, w, 3))
    band = h // 3
    for i, c in enumerate(colors):
        out[i * band : (i + 1) * band] = level[:, None] * c[None, :]
    return out, level


def mosaic(lin, neutral, noise=True, seed=7):
    """선형 sRGB(D65) → 카메라 원색 → 센서 값(RGGB, 검정 · 포화 · 노이즈)"""
    h, w, _ = lin.shape
    d65 = neutral_for(None)
    cam = lin @ (CM @ SRGB_TO_XYZ).T / d65  # 화이트밸런스 맞은 카메라 값(흰색 = 1,1,1)
    cam = cam * neutral  # 촬영 광원 색
    sig = np.clip(cam, 0, None) * SENSOR_EXPOSURE * (WHITE - BLACK)
    raw = np.empty((h, w))
    raw[0::2, 0::2] = sig[0::2, 0::2, 0]
    raw[0::2, 1::2] = sig[0::2, 1::2, 1]
    raw[1::2, 0::2] = sig[1::2, 0::2, 1]
    raw[1::2, 1::2] = sig[1::2, 1::2, 2]
    if noise:
        rng = np.random.default_rng(seed)
        raw = raw + rng.normal(0, 1, raw.shape) * np.sqrt(9 + 0.15 * raw)
    return np.clip(np.round(raw + BLACK), 0, WHITE).astype('<u2')


# ───────── TIFF 쓰기 ─────────
BYTE, ASCII, SHORT, LONG, RATIONAL, UNDEF, SRATIONAL = 1, 2, 3, 4, 5, 7, 10
TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8}


def rat(v, den=10000):
    return (int(round(v * den)), den)


class Tiff:
    """작은 TIFF 조립기(리틀 엔디언). IFD · 자료 덩어리를 차례로 붙이고 오프셋을 나중에 메운다"""

    def __init__(self, magic=b'II*\x00'):
        self.buf = bytearray(magic + b'\x00\x00\x00\x00')
        self.fix = []  # (위치, 가리킬 이름)
        self.marks = {}

    def align(self):
        if len(self.buf) % 2:
            self.buf += b'\x00'

    def blob(self, name, data):
        self.align()
        self.marks[name] = len(self.buf)
        self.buf += data

    def pack_value(self, typ, vals):
        if typ == ASCII:
            return vals.encode('ascii') + b'\x00' if isinstance(vals, str) else bytes(vals)
        if typ in (BYTE, UNDEF):
            return bytes(vals)
        if typ == SHORT:
            return struct.pack('<%dH' % len(vals), *vals)
        if typ == LONG:
            return struct.pack('<%dI' % len(vals), *vals)
        if typ == RATIONAL:
            return b''.join(struct.pack('<II', *v) for v in vals)
        if typ == SRATIONAL:
            return b''.join(struct.pack('<ii', *v) for v in vals)
        raise ValueError(typ)

    def ifd(self, name, entries, next_name=None):
        """entries: (tag, type, 값들 | ('ref', 이름[, 더할 값]) | ('refs', [이름…]))"""
        self.align()
        self.marks[name] = len(self.buf)
        entries = sorted(entries, key=lambda e: e[0])
        head = len(self.buf)
        self.buf += struct.pack('<H', len(entries)) + b'\x00' * (12 * len(entries) + 4)
        extra = []
        for i, (tag, typ, vals) in enumerate(entries):
            pos = head + 2 + 12 * i
            if isinstance(vals, tuple) and vals and vals[0] == 'ref':
                struct.pack_into('<HHI', self.buf, pos, tag, typ, 1)
                self.fix.append((pos + 8, vals[1], vals[2] if len(vals) > 2 else 0))
                continue
            if isinstance(vals, tuple) and vals and vals[0] == 'refs':
                names = vals[1]
                struct.pack_into('<HHI', self.buf, pos, tag, typ, len(names))
                if len(names) == 1:
                    self.fix.append((pos + 8, names[0], 0))
                else:
                    extra.append((pos + 8, None, names))
                continue
            if not isinstance(vals, (list, tuple, str, bytes, bytearray)):
                vals = [vals]
            data = self.pack_value(typ, vals)
            count = len(data) // TYPE_SIZE[typ]
            struct.pack_into('<HHI', self.buf, pos, tag, typ, count)
            if len(data) <= 4:
                self.buf[pos + 8 : pos + 8 + len(data)] = data
            else:
                extra.append((pos + 8, data, None))
        if next_name:
            self.fix.append((head + 2 + 12 * len(entries), next_name, 0))
        for pos, data, names in extra:
            self.align()
            struct.pack_into('<I', self.buf, pos, len(self.buf))
            if names is None:
                self.buf += data
            else:
                for n in names:
                    self.fix.append((len(self.buf), n, 0))
                    self.buf += b'\x00\x00\x00\x00'

    def finish(self, first='ifd0'):
        struct.pack_into('<I', self.buf, 4, self.marks[first])
        for pos, name, add in self.fix:
            struct.pack_into('<I', self.buf, pos, self.marks[name] + add)
        return bytes(self.buf)


def jpeg_bytes(im, quality=85):
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=quality)
    return b.getvalue()


def exif_entries(iso=200, shutter=(1, 250), fnum=5.6, focal=50.0, lens='NIKKOR Z 50mm f/1.8 S', when='2026:05:17 14:23:05'):
    return [
        (0x829A, RATIONAL, [shutter]),
        (0x829D, RATIONAL, [rat(fnum, 10)]),
        (0x8827, SHORT, [iso]),
        (0x9000, UNDEF, b'0231'),
        (0x9003, ASCII, when),
        (0x920A, RATIONAL, [rat(focal, 10)]),
        (0xA434, ASCII, lens),
    ]


def write_dng(path, raw, neutral, preview=None, thumb=None, orientation=1, baseline=None, model='Hyeonsang Test D1', flat=False):
    """flat=True 면 IFD 하나(썸네일 · 미리보기 없음)"""
    h, w = raw.shape
    t = Tiff()
    common = [
        (0x010F, ASCII, 'Hyeonsang'),
        (0x0110, ASCII, model),
        (0x0112, SHORT, [orientation]),
        (0x0131, ASCII, 'make-assets.py'),
        (0x0132, ASCII, '2026:05:17 14:23:05'),
        (0x8769, LONG, ('ref', 'exif')),
        (0xC612, BYTE, [1, 4, 0, 0]),
        (0xC613, BYTE, [1, 1, 0, 0]),
        (0xC614, ASCII, model),
        (0xC621, SRATIONAL, [rat(v) for v in CM.flatten()]),
        (0xC627, RATIONAL, [(1, 1)] * 3),
        (0xC628, RATIONAL, [rat(v, 1000000) for v in neutral]),
        (0xC65A, SHORT, [21]),
    ]
    if baseline is not None:
        common.append((0xC62A, SRATIONAL, [rat(baseline, 100)]))
    raw_tags = [
        (0x00FE, LONG, [0]),
        (0x0100, LONG, [w]),
        (0x0101, LONG, [h]),
        (0x0102, SHORT, [16]),
        (0x0103, SHORT, [1]),
        (0x0106, SHORT, [32803]),
        (0x0111, LONG, ('ref', 'rawdata')),
        (0x0115, SHORT, [1]),
        (0x0116, LONG, [h]),
        (0x0117, LONG, [w * h * 2]),
        (0x011C, SHORT, [1]),
        (0x828D, SHORT, [2, 2]),
        (0x828E, BYTE, [0, 1, 1, 2]),
        (0xC616, BYTE, [0, 1, 2]),
        (0xC617, SHORT, [1]),
        (0xC619, SHORT, [1, 1]),
        (0xC61A, SHORT, [BLACK]),
        (0xC61D, SHORT, [WHITE]),
        (0xC61F, LONG, [0, 0]),
        (0xC620, LONG, [w, h]),
    ]
    if flat:
        t.ifd('ifd0', common + raw_tags)
        t.ifd('exif', exif_entries())
        t.blob('rawdata', raw.tobytes())
        with open(path, 'wb') as f:
            f.write(t.finish())
        return
    subs = ['raw'] + (['prev'] if preview is not None else [])
    if thumb is None:
        thumb = Image.new('RGB', (64, 43), (90, 90, 90))
    tw, th = thumb.size
    ifd0 = common + [
        (0x00FE, LONG, [1]),
        (0x0100, LONG, [tw]),
        (0x0101, LONG, [th]),
        (0x0102, SHORT, [8, 8, 8]),
        (0x0103, SHORT, [1]),
        (0x0106, SHORT, [2]),
        (0x0111, LONG, ('ref', 'thumbdata')),
        (0x0115, SHORT, [3]),
        (0x0116, LONG, [th]),
        (0x0117, LONG, [tw * th * 3]),
        (0x011C, SHORT, [1]),
        (0x014A, LONG, ('refs', subs)),
    ]
    t.ifd('ifd0', ifd0)
    t.ifd('exif', exif_entries())
    t.ifd('raw', raw_tags)
    if preview is not None:
        pj = jpeg_bytes(preview)
        t.ifd(
            'prev',
            [
                (0x00FE, LONG, [1]),
                (0x0100, LONG, [preview.size[0]]),
                (0x0101, LONG, [preview.size[1]]),
                (0x0102, SHORT, [8, 8, 8]),
                (0x0103, SHORT, [7]),
                (0x0106, SHORT, [6]),
                (0x0111, LONG, ('ref', 'prevdata')),
                (0x0115, SHORT, [3]),
                (0x0116, LONG, [preview.size[1]]),
                (0x0117, LONG, [len(pj)]),
            ],
        )
        t.blob('prevdata', pj)
    t.blob('thumbdata', thumb.tobytes())
    t.blob('rawdata', raw.tobytes())
    with open(path, 'wb') as f:
        f.write(t.finish())


def write_fake_nef(path, scene_im):
    """NEF 그릇 흉내: IFD0(썸네일, Orientation=8) → SubIFD[큰 JPEG, 원본(쓰레기값), 중간 JPEG] + 메이커노트 미리보기"""
    big = jpeg_bytes(scene_im.resize((900, 600), Image.LANCZOS), 82)
    mid = jpeg_bytes(scene_im.resize((480, 320), Image.LANCZOS), 80)
    small = jpeg_bytes(scene_im.resize((240, 160), Image.LANCZOS), 75)
    thumb = scene_im.resize((64, 43), Image.LANCZOS)
    # 메이커노트: "Nikon\0" + 버전 + 자기 TIFF 머리. 안쪽 오프셋은 그 TIFF 머리 기준
    mn = Tiff()
    mn.ifd('ifd0', [(0x0001, UNDEF, b'0211'), (0x0011, LONG, ('ref', 'pv'))])
    mn.ifd('pv', [(0x0103, SHORT, [6]), (0x0201, LONG, ('ref', 'pvdata')), (0x0202, LONG, [len(small)])])
    mn.blob('pvdata', small)
    maker = b'Nikon\x00\x02\x11\x00\x00' + mn.finish()

    t = Tiff()
    tw, th = thumb.size
    t.ifd(
        'ifd0',
        [
            (0x00FE, LONG, [1]),
            (0x0100, LONG, [tw]),
            (0x0101, LONG, [th]),
            (0x0102, SHORT, [8, 8, 8]),
            (0x0103, SHORT, [1]),
            (0x0106, SHORT, [2]),
            (0x010F, ASCII, 'NIKON CORPORATION'),
            (0x0110, ASCII, 'NIKON D750'),
            (0x0111, LONG, ('ref', 'thumbdata')),
            (0x0112, SHORT, [8]),
            (0x0115, SHORT, [3]),
            (0x0116, LONG, [th]),
            (0x0117, LONG, [tw * th * 3]),
            (0x011C, SHORT, [1]),
            (0x0132, ASCII, '2026:05:17 14:23:05'),
            (0x014A, LONG, ('refs', ['jpg', 'raw', 'jpg2'])),
            (0x8769, LONG, ('ref', 'exif')),
        ],
    )
    t.ifd('exif', exif_entries(iso=800, shutter=(1, 60), fnum=2.8, focal=35.0, lens='AF-S NIKKOR 35mm f/1.8G') + [(0x927C, UNDEF, maker)])
    t.ifd('jpg', [(0x00FE, LONG, [1]), (0x0103, SHORT, [6]), (0x0201, LONG, ('ref', 'jpgdata')), (0x0202, LONG, [len(big)]), (0x0213, SHORT, [2])])
    junk = bytes((i * 37 + 11) & 255 for i in range(4096))
    t.ifd(
        'raw',
        [
            (0x00FE, LONG, [0]),
            (0x0100, LONG, [6032]),
            (0x0101, LONG, [4032]),
            (0x0102, SHORT, [14]),
            (0x0103, SHORT, [34713]),
            (0x0106, SHORT, [32803]),
            (0x0111, LONG, ('ref', 'rawdata')),
            (0x0115, SHORT, [1]),
            (0x0116, LONG, [4032]),
            (0x0117, LONG, [len(junk)]),
            (0x828D, SHORT, [2, 2]),
            (0x828E, BYTE, [0, 1, 1, 2]),
        ],
    )
    t.ifd('jpg2', [(0x00FE, LONG, [1]), (0x0103, SHORT, [6]), (0x0201, LONG, ('ref', 'jpg2data')), (0x0202, LONG, [len(mid)])])
    t.blob('thumbdata', thumb.tobytes())
    t.blob('jpgdata', big)
    t.blob('jpg2data', mid)
    t.blob('rawdata', junk)
    with open(path, 'wb') as f:
        f.write(t.finish())


def write_fake_raf(path, scene_im):
    j = jpeg_bytes(scene_im.resize((480, 320), Image.LANCZOS), 80)
    head = bytearray(160)
    head[0:16] = b'FUJIFILMCCD-RAW '
    head[16:20] = b'0201'
    head[28:36] = b'X-T0\x00\x00\x00\x00'
    struct.pack_into('>II', head, 84, 160, len(j))
    with open(path, 'wb') as f:
        f.write(bytes(head) + j + b'\x00' * 64)


def box(kind, payload):
    return struct.pack('>I', len(payload) + 8) + kind + payload


def write_fake_cr3(path, scene_im):
    j = jpeg_bytes(scene_im.resize((480, 320), Image.LANCZOS), 80)
    tj = jpeg_bytes(scene_im.resize((160, 107), Image.LANCZOS), 70)
    ftyp = box(b'ftyp', b'crx \x00\x00\x00\x01crx isom')
    thmb = box(b'THMB', struct.pack('>IHHIHH', 0, 160, 107, len(tj), 1, 0) + tj)
    moov = box(b'moov', box(b'uuid', bytes.fromhex('85c0b687820f11e08111f4ce462b6a48') + box(b'CNCV', b'CanonCR3_001/00.09.00/00.00.00') + thmb))
    prvw = box(b'PRVW', struct.pack('>IHHHHI', 0, 1, 480, 320, 1, len(j)) + j)
    uuid = box(b'uuid', bytes.fromhex('eaf42b5e1c984b88b9fbb7dc406e4d16') + struct.pack('>II', 0, 1) + prvw)
    with open(path, 'wb') as f:
        f.write(ftyp + moov + uuid + box(b'mdat', b'\x00' * 256))


def write_fake_rw2(path, scene_im):
    j = jpeg_bytes(scene_im.resize((480, 320), Image.LANCZOS), 80)
    t = Tiff(b'IIU\x00')
    t.ifd('ifd0', [(0x0001, UNDEF, b'0310'), (0x002E, UNDEF, j), (0x010F, ASCII, 'Panasonic'), (0x0110, ASCII, 'DC-TEST'), (0x0112, SHORT, [1])])
    with open(path, 'wb') as f:
        f.write(t.finish())


def write_fake_orf(path, scene_im):
    # 메이커노트 안 미리보기는 흉내 내지 않는다 → 「JPEG 표지 훑기」 경로 시험
    j = jpeg_bytes(scene_im.resize((480, 320), Image.LANCZOS), 80)
    t = Tiff(b'IIRO')
    t.ifd('ifd0', [(0x010F, ASCII, 'OLYMPUS CORPORATION'), (0x0110, ASCII, 'E-TEST'), (0x0112, SHORT, [1])])
    t.blob('stray', j)
    with open(path, 'wb') as f:
        f.write(t.finish() + b'\x00' * 32)


# ───────── 그 밖 형식 ─────────
def write_png16(path, arr):
    """arr: uint16 (h,w,3) sRGB 감마"""
    h, w, _ = arr.shape
    rows = arr.astype('>u2').tobytes()
    stride = w * 6
    data = bytearray()
    prev = bytes(stride)
    for y in range(h):
        row = rows[y * stride : (y + 1) * stride]
        kind = y % 5  # 필터 다섯 가지를 다 쓴다
        a = np.frombuffer(row, dtype=np.uint8).astype(np.int32)
        b = np.frombuffer(prev, dtype=np.uint8).astype(np.int32)
        left = np.concatenate([np.zeros(6, dtype=np.int32), a[:-6]])
        ul = np.concatenate([np.zeros(6, dtype=np.int32), b[:-6]])
        if kind == 0:
            f = a
        elif kind == 1:
            f = a - left
        elif kind == 2:
            f = a - b
        elif kind == 3:
            f = a - ((left + b) >> 1)
        else:
            p = left + b - ul
            pa, pb, pc = np.abs(p - left), np.abs(p - b), np.abs(p - ul)
            pred = np.where((pa <= pb) & (pa <= pc), left, np.where(pb <= pc, b, ul))
            f = a - pred
        data.append(kind)
        data += (f & 255).astype(np.uint8).tobytes()
        prev = row

    def chunk(kind, payload):
        return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload) & 0xFFFFFFFF)

    z = zlib.compress(bytes(data), 6)
    half = len(z) // 2
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 16, 2, 0, 0, 0)) + chunk(b'IDAT', z[:half]) + chunk(b'IDAT', z[half:]) + chunk(b'IEND', b''))


def p3_icc():
    """Display P3 ICC v2(행렬 + sRGB 곡선) — 손으로 조립"""
    def s15(v):
        return struct.pack('>i', int(round(v * 65536)))

    def xyz(v):
        return b'XYZ \x00\x00\x00\x00' + b''.join(s15(x) for x in v)

    def text_desc(s):
        b = s.encode('ascii') + b'\x00'
        return b'desc\x00\x00\x00\x00' + struct.pack('>I', len(b)) + b + b'\x00' * 79

    para = b'para\x00\x00\x00\x00\x00\x03\x00\x00' + s15(2.4) + s15(1 / 1.055) + s15(0.055 / 1.055) + s15(1 / 12.92) + s15(0.04045)
    tags = [
        (b'desc', text_desc('Display P3')),
        (b'cprt', b'text\x00\x00\x00\x00test\x00'),
        (b'wtpt', xyz([0.9642, 1.0, 0.8249])),
        (b'rXYZ', xyz([0.5151, 0.2412, -0.0011])),
        (b'gXYZ', xyz([0.2919, 0.6922, 0.0419])),
        (b'bXYZ', xyz([0.1572, 0.0666, 0.7841])),
        (b'rTRC', para),
        (b'gTRC', para),
        (b'bTRC', para),
    ]
    body = bytearray()
    table = bytearray(struct.pack('>I', len(tags)))
    offset = 128 + 4 + 12 * len(tags)
    seen = {}
    for sig, data in tags:
        if data in seen:
            off = seen[data]
        else:
            while (offset + len(body)) % 4:
                body += b'\x00'
            off = offset + len(body)
            seen[data] = off
            body += data
        table += sig + struct.pack('>II', off, len(data))
    size = offset + len(body)
    head = bytearray(128)
    struct.pack_into('>I', head, 0, size)
    head[8:12] = b'\x02\x40\x00\x00'
    head[12:16] = b'mntr'
    head[16:20] = b'RGB '
    head[20:24] = b'XYZ '
    head[36:40] = b'acsp'
    head[68:80] = s15(0.9642) + s15(1.0) + s15(0.8249)
    return bytes(head + table + body)


def write_heics(scene_im):
    import pillow_heif

    pillow_heif.register_heif_opener()
    small = scene_im.resize((450, 300), Image.LANCZOS)
    small.save(os.path.join(OUT, 'scene.heic'), format='HEIF', quality=85)
    # 회전: 세로로 눕혀 저장하고 Orientation=6 → 풀면 원래 가로 그림
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = 'Hyeonsang'
    exif[0x0110] = 'Test Phone'
    small.transpose(Image.ROTATE_90).save(os.path.join(OUT, 'rot.heic'), format='HEIF', quality=85, exif=exif.tobytes())
    # 10비트
    deep16 = (np.asarray(small).astype(np.uint32) * 257).astype(np.uint16)
    h10 = pillow_heif.from_bytes(mode='RGB;10', size=small.size, data=(deep16 >> 6).tobytes())
    h10.save(os.path.join(OUT, 'ten.heic'), quality=90)
    # Display P3: 화소값을 P3 로 바꿔 담고 nclx 12 로 표시
    lin = srgb_to_linear(np.asarray(small) / 255.0)
    p3_to_xyz = np.array([[0.4865709, 0.2656677, 0.1982173], [0.2289746, 0.6917385, 0.0792869], [0.0, 0.0451134, 1.0439444]])
    p3 = lin @ (np.linalg.inv(p3_to_xyz) @ SRGB_TO_XYZ).T
    p3im = Image.fromarray(np.round(linear_to_srgb(p3) * 255).astype(np.uint8), 'RGB')
    p3im.save(os.path.join(OUT, 'p3.heic'), format='HEIF', quality=90, color_primaries=12, transfer_characteristics=13, matrix_coefficients=6)
    p3im.save(os.path.join(OUT, 'p3icc.heic'), format='HEIF', quality=90, icc_profile=p3_icc())
    # HDR(HLG 10비트): 장면 흰색(1.0)을 HLG 기준 흰색(장면 빛 0.265)에 놓는다 → 그 위 1.9 EV 까지 담긴다
    hdr, _ = scene_linear(small.size)
    e = np.clip(hdr * HLG_WHITE, 0, 1)
    a, b, c = 0.17883277, 0.28466892, 0.55991073
    sig = np.where(e <= 1 / 12, np.sqrt(3 * e), a * np.log(np.maximum(12 * e - b, 1e-9)) + c)
    code = np.round(sig * 1023).astype(np.uint16)
    hlg = pillow_heif.from_bytes(mode='RGB;10', size=small.size, data=code.tobytes())
    hlg.save(os.path.join(OUT, 'hlg.heic'), quality=95, color_primaries=1, transfer_characteristics=18, matrix_coefficients=1)
    return np.clip(hdr, 0, 1 / HLG_WHITE)


def write_exif_jpg(scene_im):
    exif = Image.Exif()
    exif[0x0112] = 6
    exif[0x010F] = 'Hyeonsang'
    exif[0x0110] = 'Test Cam J'
    ifd = exif.get_ifd(0x8769)
    ifd[0x8827] = 400
    from PIL.TiffImagePlugin import IFDRational

    ifd[0x829A] = IFDRational(1, 125)
    ifd[0x829D] = IFDRational(40, 10)
    ifd[0x920A] = IFDRational(240, 10)
    ifd[0x9003] = '2026:05:17 14:23:05'
    ifd[0xA434] = 'Test 24mm F4'
    scene_im.resize((450, 300), Image.LANCZOS).transpose(Image.ROTATE_90).save(os.path.join(OUT, 'exif.jpg'), quality=85, exif=exif.tobytes())


def write_tiff16(path, arr, compression):
    """16비트 RGB TIFF(가로 예측, 줄 묶음 여러 개) — Pillow 는 16비트 RGB 를 못 써서 tifffile"""
    import tifffile

    tifffile.imwrite(path, arr, photometric='rgb', compression=compression, predictor=compression is not None, rowsperstrip=64)


def main():
    os.makedirs(OUT, exist_ok=True)
    scene_im = Image.open(SCENE).convert('RGB')

    lin, im = scene_linear((900, 600))
    write_dng(os.path.join(OUT, 'scene.dng'), mosaic(lin, neutral_for(None)), neutral_for(None), preview=im, thumb=im.resize((64, 43), Image.LANCZOS))

    ramp, level = ramp_linear()
    tung = neutral_for(3200)
    write_dng(os.path.join(OUT, 'ramp.dng'), mosaic(ramp, tung, noise=False), tung, flat=True)

    lin_s, im_s = scene_linear((360, 240))
    write_dng(os.path.join(OUT, 'rot.dng'), mosaic(lin_s, neutral_for(None)), neutral_for(None), preview=im_s, orientation=6, baseline=0.74)

    # 내장 JPEG 없이 IFD0 의 작은 RGB 그림만(Orientation=3) — LibRaw 썸네일 길 시험
    lin_n, im_n = scene_linear((240, 160))
    write_dng(os.path.join(OUT, 'nopv.dng'), mosaic(lin_n, neutral_for(None)), neutral_for(None), thumb=im_n.resize((96, 64), Image.LANCZOS), orientation=3)

    write_fake_nef(os.path.join(OUT, 'fake.nef'), scene_im)
    write_fake_raf(os.path.join(OUT, 'fake.raf'), scene_im)
    write_fake_cr3(os.path.join(OUT, 'fake.cr3'), scene_im)
    write_fake_rw2(os.path.join(OUT, 'fake.rw2'), scene_im)
    write_fake_orf(os.path.join(OUT, 'fake.orf'), scene_im)

    small = np.asarray(scene_im.resize((300, 200), Image.LANCZOS)).astype(np.uint32)
    deep = (small * 257 + (np.arange(300)[None, :, None] % 7) * 9).clip(0, 65535).astype(np.uint16)
    write_png16(os.path.join(OUT, 'deep.png'), deep)
    try:
        write_tiff16(os.path.join(OUT, 'deep.tif'), deep, 'lzw')
        write_tiff16(os.path.join(OUT, 'deep-zip.tif'), deep, 'zlib')
        write_tiff16(os.path.join(OUT, 'deep-raw.tif'), deep[:64], None)
    except Exception as e:  # tifffile · imagecodecs 없음
        print('deep.tif 건너뜀:', e)
    write_exif_jpg(scene_im)
    hlg_truth = None
    try:
        hlg_truth = write_heics(scene_im)
    except Exception as e:  # pillow-heif 없음
        print('heic 건너뜀:', e)

    if '--big' in sys.argv:
        os.makedirs(BIG, exist_ok=True)
        lin_b, im_b = scene_linear((8256, 5504))
        write_dng(os.path.join(BIG, 'big.dng'), mosaic(lin_b.astype(np.float32), neutral_for(None)), neutral_for(None), preview=im_b, thumb=im_b.resize((64, 43)))
        jpeg = jpeg_bytes(im_b, 90)
        with open(os.path.join(BIG, 'big.jpg'), 'wb') as f:
            f.write(jpeg)

    # 시험이 읽을 기준값
    d65 = neutral_for(None)
    import json

    with open(os.path.join(OUT, 'expected.json'), 'w') as f:
        json.dump(
            {
                'sensorExposure': SENSOR_EXPOSURE,
                'neutralD65': d65.tolist(),
                'neutralTungsten': tung.tolist(),
                'rampLevels': [float(level[0]), float(level[-1])],
                'rampColors': [[1, 1, 1], [1, 0.45, 0.12], [0.35, 0.6, 1.0]],
                'black': BLACK,
                'white': WHITE,
                'hlgSize': [450, 300],
                'hlgPoints': [] if hlg_truth is None else [[x, y, [float(v) for v in hlg_truth[y - 2 : y + 3, x - 2 : x + 3].mean(axis=(0, 1))]] for x, y in [(60, 40), (225, 150), (190, 210), (190, 265), (351, 54), (330, 54), (400, 265)]],
                'deepSize': [int(deep.shape[1]), int(deep.shape[0])],
                'deepPoints': [[x, y, [int(v) for v in deep[y, x]]] for x, y in [(0, 0), (10, 5), (150, 100), (299, 199), (123, 45), (1, 63), (2, 64), (298, 128)]],
            },
            f,
            indent=1,
        )
    for n in sorted(os.listdir(OUT)):
        print('%9d  %s' % (os.path.getsize(os.path.join(OUT, n)), n))


if __name__ == '__main__':
    main()
