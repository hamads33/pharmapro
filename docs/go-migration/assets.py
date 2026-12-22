"""Measure production files. Run from repo root, passing a built legacy worktree."""
import gzip,pathlib,sys,csv
base=pathlib.Path(sys.argv[1])
target=pathlib.Path(__file__).with_name('ASSETS.csv')
with target.open('w',newline='',encoding='utf8') as out:
 w=csv.writer(out)
 w.writerow(['surface','file','bytes','gzip_6'])
 def record(name,path):
  data=path.read_bytes()
  w.writerow([name,path.name,len(data),len(gzip.compress(data,6,mtime=0))])
 for app in ['admin-web','license-admin']:
  d=base/'apps'/app/'dist'
  record(app,d/'index.html')
  for p in sorted((d/'assets').glob('*')):
   if p.suffix in ['.js','.css']:record(app,p)
 for p in ['goapp/assets/htmx.min.js','goapp/owner/owner.js','goapp/owner/owner.css']:
  record('go',pathlib.Path(p))
