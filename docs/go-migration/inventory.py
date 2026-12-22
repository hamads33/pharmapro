"""Rebuild the source index against the frozen legacy tree, retaining manual evidence by id."""
import io,tarfile,pathlib, subprocess, hashlib, re, csv
base='44eb5fdc57448dc0d95062479de6c5f3e020e504'
mobile='3bb3282'
def git(*args):
 return subprocess.check_output(['git',*args]).decode('utf8',errors='replace')
out=pathlib.Path(__file__).with_name('FEATURE_PARITY_MATRIX.csv')
old={}
if out.exists():
 with out.open(encoding='utf8') as f:
  for row in list(csv.reader(f))[1:]: old[row[0]]=row[4:]
with out.open('w',newline='',encoding='utf8') as f:
 w=csv.writer(f)
 w.writerow(['id','source','kind','operation','caller','constraints','Go','test','result'])
 def add(kind,operation):
  if kind=='HTTP' and not path.startswith(('apps/api/','apps/license-server/')):kind='client reference'
  key=hashlib.sha256((path+'|'+kind+'|'+operation).encode()).hexdigest()[:12]
  w.writerow([key,path,kind,operation,*old.get(key,['','','','','UNVERIFIED'])])
 for rev,root in [(base,'apps'),(mobile,'mobile')]:
  archive=tarfile.open(fileobj=io.BytesIO(subprocess.check_output(['git','archive',rev,root])))
  for item in archive:
   path=item.name
   if not re.search(r'\.tsx?$',path) or re.search(r'\.(spec|test)\.',path):continue
   text=archive.extractfile(item).read().decode('utf8',errors='replace')
   if '/desktop/' not in path: add('screen/component' if path.endswith('tsx') else 'module',path.split('/')[-1])
   for method,url in re.findall(r"""(?:app|server|router)\.(get|post|patch|put|delete)\(\s*['"]([^'"]+)""",text):
    add('HTTP',method.upper()+' '+url)
   for method,url in re.findall(r"""(?<![.\w])(report|sessionPost|post)\(['"]([^'"]+)""",text):add('HTTP',('GET ' if method=='report' else 'POST ')+url)
   for x in sorted(set(re.findall(r"""['"`](/(?:owner|sync|licenses?|api|v1|support)/[^'"`\s]+)""",text))):add('path reference',x)
   for x in sorted(set(re.findall(r'process\.env(?:\.|\[.)([A-Z_0-9]+)',text))):add('config',x)




