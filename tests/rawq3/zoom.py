# 100% 그림의 한 구석을 몇 배로 키워 나란히 붙인다(눈으로 비교)
#   python3 tests/rawq3/zoom.py <결과.png> <x> <y> <w> <h> <배율> <그림1.png> [그림2.png ...]
import sys
from PIL import Image

out, x, y, w, h, k = sys.argv[1], *map(int, sys.argv[2:7])
tiles = [Image.open(p).convert('RGB').crop((x, y, x + w, y + h)).resize((w * k, h * k), Image.NEAREST) for p in sys.argv[7:]]
sheet = Image.new('RGB', (sum(t.size[0] for t in tiles) + 8 * (len(tiles) - 1), h * k), (40, 40, 40))
px = 0
for t in tiles:
    sheet.paste(t, (px, 0))
    px += t.size[0] + 8
sheet.save(out)
