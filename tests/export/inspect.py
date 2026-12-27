# 내보낸 파일 확인(Pillow): 크기 · 형식 · EXIF · 귀퉁이 색, 두 그림 견주기
#   python3 tests/export/inspect.py info a.jpg b.png …        → JSON 목록
#   python3 tests/export/inspect.py diff out.jpg ref.jpg W H cover|fit   → ref 를 같은 크기로 맞춰 평균 차이
import json
import sys

from PIL import Image, ImageChops, ImageOps, ImageStat

TAGS = {0x010F: 'Make', 0x0110: 'Model', 0x0112: 'Orientation', 0x0131: 'Software', 0x0132: 'DateTime'}
SUB = {
    0x829A: 'ExposureTime',
    0x829D: 'FNumber',
    0x8827: 'ISO',
    0x9003: 'DateTimeOriginal',
    0x920A: 'FocalLength',
    0xA001: 'ColorSpace',
    0xA002: 'PixelXDimension',
    0xA003: 'PixelYDimension',
    0xA434: 'LensModel',
}


def plain(v):
    try:
        return float(v) if not isinstance(v, (str, int, bytes)) else (v.decode('latin1') if isinstance(v, bytes) else v)
    except Exception:
        return str(v)


def info(path):
    im = Image.open(path)
    ex = im.getexif()
    sub = ex.get_ifd(0x8769) if ex else {}
    rgb = im.convert('RGB')
    w, h = rgb.size
    out = {
        'file': path,
        'format': im.format,
        'width': w,
        'height': h,
        'exifBytes': len(im.info.get('exif', b'')),
        'exif': {name: plain(ex[tag]) for tag, name in TAGS.items() if tag in ex},
        'sub': {name: plain(sub[tag]) for tag, name in SUB.items() if tag in sub},
        'hasThumb': bool(ex.get_ifd(1)) if ex else False,
        # 위치 정보: GPS IFD 의 칸(없으면 빈 것) · IFD0 에 GPS 주소 칸이 있는가
        'gps': {str(k): plain(v) if not isinstance(v, tuple) else [float(x) for x in v] for k, v in (ex.get_ifd(0x8825) if ex else {}).items()},
        'gpsTag': bool(ex) and 0x8825 in ex,
        'corner': rgb.getpixel((2, 2)),
        'cornerBR': rgb.getpixel((w - 3, h - 3)),
        'midTop': rgb.getpixel((w // 2, 2)),
        'midLeft': rgb.getpixel((2, h // 2)),
        'center': rgb.getpixel((w // 2, h // 2)),
        'mean': [round(x, 2) for x in ImageStat.Stat(rgb).mean],
    }
    return out


def diff(out_path, ref_path, w, h, mode):
    out = Image.open(out_path).convert('RGB')
    ref = Image.open(ref_path).convert('RGB')
    ref = ImageOps.exif_transpose(ref)
    if mode == 'cover':
        ref = ImageOps.fit(ref, (w, h), Image.LANCZOS, centering=(0.5, 0.5))
    else:
        ref = ref.resize((w, h), Image.LANCZOS)
    d = ImageChops.difference(out, ref)
    st = ImageStat.Stat(d)
    return {'size': out.size == (w, h), 'meanDiff': round(sum(st.mean) / 3, 3), 'maxDiff': max(x[1] for x in d.getextrema())}


if __name__ == '__main__':
    if sys.argv[1] == 'info':
        print(json.dumps([info(p) for p in sys.argv[2:]]))
    else:
        print(json.dumps(diff(sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6])))
