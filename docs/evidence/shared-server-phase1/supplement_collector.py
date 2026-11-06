from pathlib import Path
import subprocess,json,time,re
def run(a):
 p=subprocess.run(a,capture_output=True,text=True,timeout=10);return p.stdout.strip()
b=json.loads(Path('/var/backups/pharmapro-staging/predeploy/baseline.json').read_text());services=[]
for i,(n,old) in enumerate(b['units'].items()):
 s=run(['systemctl','show',n,'-p','MainPID','-p','ActiveEnterTimestamp','-p','ActiveState'])
 services.append({'alias':f'protected-{i+1:02}','same_pid_and_start_as_predeploy':s.strip()==old.strip(),'active':'ActiveState=active' in s})
names=run(['systemctl','list-units','--type=service','--state=running','--no-legend','--plain']).splitlines();inventory=[]
for line in names:
 name=line.split()[0];p=run(['systemctl','show',name,'-p','ExecStart','-p','MemoryCurrent','-p','NRestarts'])
 if not any(v in p.lower() for v in ['node','php','nginx','mariadb','postgres','redis','pm2','gunicorn','uvicorn']):continue
 kind=next((v for v in ['node','php','nginx','mariadb','postgres','redis','pm2','gunicorn','uvicorn'] if v in p.lower()),'other')
 props=dict(l.split('=',1) for l in p.splitlines());props.pop('ExecStart',None)
 inventory.append({'alias':name if name.startswith('pharmapro-staging-') else 'existing-app-'+str(len(inventory)+1),'runtime':kind,**props})
def throttle():
 d={}
 for n in ['cloud','vendor','postgres','proxy']:
  cg=run(['systemctl','show','pharmapro-staging-'+n,'-p','ControlGroup','--value']);p=Path('/sys/fs/cgroup'+cg+'/cpu.stat');v=dict(l.split() for l in p.read_text().splitlines());d[n]={k:int(v[k]) for k in ['nr_throttled','throttled_usec']}
 return d
t0=throttle();time.sleep(5);t1=throttle()
print(json.dumps({'protected_services':services,'running_application_services':inventory,'staging_throttle_5second_deltas':{n:{k:t1[n][k]-t0[n][k] for k in t1[n]} for n in t1},'disk_iostat_1second_two_reports':run(['iostat','-dx','1','2']),'vmstat_2second_three_reports':run(['vmstat','2','3']),'apache_active_state':run(['systemctl','is-active','apache2']),'note':'Trim-normalized service baseline comparison; prior aggregate false reflected trailing newline serialization, not evidence of a restart. First iostat/vmstat row/report is since boot, later reports are interval samples.'},indent=2))
