# 컨셉별 전후를 한 장으로(접촉 인화). python3 tests/auto3/sheet.py <전 이름표> <후 이름표>
import json, sys
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'out' / 'auto3'
a, b = sys.argv[1], sys.argv[2]
ja, jb = json.load(open(OUT / f'{a}.json')), json.load(open(OUT / f'{b}.json'))
CW, COLS, PAD, LAB = 300, 7, 6, 30
for key in ('MCG_4583', '5', '6'):
    ids = ['base'] + list(ja[key]['concepts'].keys())
    sample = Image.open(OUT / a / f'{key}-base.jpg')
    ch = round(CW * sample.height / sample.width)
    rows = (len(ids) + COLS - 1) // COLS
    cell_h = LAB + ch * 2 + PAD
    sheet = Image.new('RGB', (COLS * (CW + PAD) + PAD, rows * (cell_h + PAD) + PAD), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    for i, cid in enumerate(ids):
        x = PAD + (i % COLS) * (CW + PAD)
        y = PAD + (i // COLS) * (cell_h + PAD)
        la = ja[key]['base'] if cid == 'base' else ja[key]['concepts'][cid]['lum']
        lb = jb[key]['base'] if cid == 'base' else jb[key]['concepts'][cid]['lum']
        ev = '' if cid == 'base' else f"  ev {ja[key]['concepts'][cid]['light']['exposure']:+.2f} > {jb[key]['concepts'][cid]['light']['exposure']:+.2f}"
        d.text((x, y), f'{cid}{ev}', fill=(235, 235, 235))
        d.text((x, y + 14), f'p50 {la[1]:.0f} > {lb[1]:.0f}   (top: {a}, bottom: {b})', fill=(170, 170, 170))
        for k, lab in enumerate((a, b)):
            im = Image.open(OUT / lab / f'{key}-{cid}.jpg').resize((CW, ch), Image.LANCZOS)
            sheet.paste(im, (x, y + LAB + k * ch))
    out = OUT / f'sheet-{key}-{a}-{b}.jpg'
    sheet.save(out, quality=88)
    print(out, sheet.size)
