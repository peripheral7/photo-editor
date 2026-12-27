# 내보내기 시험용 합성 JPEG — 위치 정보(GPS)가 든 EXIF. 사진이 아니라 만든 무늬다
#   python3 tests/export/make_assets.py   → tests/export/assets/gps-le.jpg · gps-be.jpg
import os

from PIL import Image
from PIL.TiffImagePlugin import IFDRational

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'assets')
# 서울시청 앞(공개된 좌표) — 37°33'59.4"N 126°58'40.8"E
LAT = (37.0, 33.0, 59.4)
LON = (126.0, 58.0, 40.8)


def pattern(w=240, h=160):
    im = Image.new('RGB', (w, h))
    im.putdata([(40 + 180 * x // w, 60 + 150 * y // h, 200 - 120 * ((x // 20 + y // 20) % 2)) for y in range(h) for x in range(w)])
    return im


def exif(endian):
    ex = Image.Exif()
    ex.endian = endian
    ex[0x010F] = 'Hyeonsang'
    ex[0x0110] = 'Test Cam G'
    ex[0x0112] = 1
    sub = ex.get_ifd(0x8769)
    sub[0x829A] = IFDRational(1, 200)
    sub[0x8827] = 200
    sub[0x9003] = '2026:05:17 14:23:05'
    gps = ex.get_ifd(0x8825)
    gps[0] = b'\x02\x03\x00\x00'
    gps[1] = 'N'
    gps[2] = LAT
    gps[3] = 'E'
    gps[4] = LON
    gps[5] = b'\x00'
    gps[6] = 38.5
    gps[29] = '2026:05:17'
    return ex


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, endian in (('gps-le.jpg', '<'), ('gps-be.jpg', '>')):
        path = os.path.join(OUT, name)
        pattern().save(path, quality=88, exif=exif(endian))
        back = Image.open(path).getexif()
        g = back.get_ifd(0x8825)
        head = Image.open(path).info['exif'][6:8]
        print(name, os.path.getsize(path), head, {k: g[k] for k in (1, 2, 3, 4)})
