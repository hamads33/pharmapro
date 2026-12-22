"""Apply domain and evidence links. A domain test link is not a claim of full coverage."""
import csv,pathlib
mat=pathlib.Path(__file__).with_name('FEATURE_PARITY_MATRIX.csv')
with mat.open(encoding='utf8') as f:rows=list(csv.reader(f))
for row in rows[1:]:
 key,path,kind,op=row[:4]
 if kind=='HTTP':
  method,url=op.split(' ',1)
  if 'license-server' in path:
   if url.startswith('/vendor'):domain=('Vendor portal','RBAC, MFA, audit and CSRF for writes','license','LIC')
   elif url.startswith('/updates'):domain=('Desktop updater','Signed release and rollout channel','license/main.go','LIC')
   else:domain=('Desktop / probes','Device proof, entitlement scope and signing key','license','LIC')
  elif url.startswith('/sync/'):domain=('Desktop POS','Device identity, immutable events, ordered retries, integer paisa','syncapi','SYNC')
  elif 'support/' in url:domain=('Owner and vendor','Nonproduction only, MFA, signed request and owner consent','support','SUP')
  elif '/auth/' in url:domain=('Owner web and mobile','Origin, CSRF, account status, session expiry, MFA','auth','AUTH')
  elif url.startswith('/owner/'):domain=('Owner web and mobile','Read only, MFA enrollment, integer paisa, cashier permission','owner','REPORTS')
  else:domain=('Probe','No business data','main.go','MUX')
  row[4:]=[*domain,'IMPLEMENTATION REVIEW REQUIRED']
 elif kind=='screen/component':
  if 'admin-web/' in path:row[4:]=['Owner','Read only with authenticated session','owner or auth','BROWSER','PARTIAL']
  elif 'license-admin/' in path:row[4:]=['Vendor','Permission specific','license','LIC','PARTIAL']
  elif 'mobile/' in path:row[4:]=['Mobile','Client preserved','unchanged','MOBILE','NATIVE CHECK REQUIRED']
with mat.open('w',newline='',encoding='utf8') as f:csv.writer(f).writerows(rows)
