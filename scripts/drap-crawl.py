# Crawls DRAP's public price list (https://e.dra.gov.pk/public/price) for the TEST-DATA build.
# Polite: 4 requests in flight, 0.5 s pause each, retries with back-off, resumable (one file per page).
# Usage: python3 -I scripts/drap-crawl.py <out-dir> <last-page>; then scripts/drap-to-catalog.py.
import re, html, json, sys, time, os, urllib.request, concurrent.futures as cf
OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
def fetch(p):
    path = f"{OUT}/p{p:04d}.json"
    if os.path.exists(path): return p, 'cached'
    for attempt in range(5):
        try:
            req = urllib.request.Request(f"https://e.dra.gov.pk/public/price?page={p}",
                headers={'User-Agent': 'PharmaPro test-data crawler (polite, 2 req/s)'})
            s = urllib.request.urlopen(req, timeout=60).read().decode('utf-8', 'replace')
            rows = []
            for r in re.findall(r'<tr[^>]*>(.*?)</tr>', s, re.S):
                tds = re.findall(r'<td[^>]*>(.*?)</td>', r, re.S)
                if len(tds) < 7: continue
                parts = lambda c: [html.unescape(x).strip() for x in re.split(r'<[^>]+>', c) if x.strip()]
                rows.append({'cells': [parts(c) for c in tds[:7]]})
            json.dump(rows, open(path, 'w'))
            time.sleep(0.5)
            return p, len(rows)
        except Exception as e:
            time.sleep(2 ** attempt)
    return p, 'FAILED'
pages = range(1, int(sys.argv[2]) + 1)
with cf.ThreadPoolExecutor(4) as ex:
    for p, n in ex.map(fetch, pages):
        if p % 100 == 0 or n in ('FAILED', 0): print(p, n, flush=True)
print('DONE', flush=True)
