# Converts pages crawled by scripts/drap-crawl.py into apps/desktop/test-data/drap-catalog.json,
# the catalogue the TEST-DATA installer imports on first-time setup.
# Usage: python3 -I scripts/drap-to-catalog.py <crawl-dir> <out.json>
import datetime, glob, json, re, sys

src, out = sys.argv[1], sys.argv[2]
rows, bad = [], 0
for path in sorted(glob.glob(f"{src}/p*.json")):
    for r in json.load(open(path)):
        c = r['cells']
        try:
            name = c[0][0]
            generic = c[0][1] if len(c[0]) > 1 else ''
            reg = c[1][0] if c[1] else ''
            maker = c[2][0] if c[2] else ''
            category = c[3][0] if c[3] else ''
            pack = c[4][0] if c[4] else ''
            price = re.sub(r'[^0-9.]', '', ''.join(c[5]))
            paisa = round(float(price) * 100)
            eff = datetime.datetime.strptime(c[6][0], '%d %b, %Y').date().isoformat() if c[6] else ''
            if not name or paisa <= 0:
                raise ValueError('no name or price')
            rows.append([name, generic, reg, maker, category, pack, paisa, eff])
        except Exception:
            bad += 1
json.dump({'source': 'https://e.dra.gov.pk/public/price',
           'retrievedAt': datetime.date.today().isoformat(), 'rows': rows},
          open(out, 'w'), ensure_ascii=False, separators=(',', ':'))
print(f"{len(rows)} rows written, {bad} unparseable rows skipped")
