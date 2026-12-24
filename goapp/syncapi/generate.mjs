// Regenerate from the checked-in TypeScript contracts with Node 24.
import fs from 'node:fs'
const read=p=>fs.readFileSync(new URL('../../'+p,import.meta.url),'utf8').replaceAll('\r','')
const src=read('packages/contracts/src/sync.ts'), rec=read('apps/api/src/sync/reconcile.ts')
const tables=Function('return '+src.split('readonly SyncTableSpec[] = ')[1].split('\n]')[0].replace(/^ +where:.+$/gm,'')+']')()
const localAudit=Function('return '+src.split('const AUDIT_LOCAL_ONLY_ACTIONS = ')[1].split(' as const')[0])()
const appMeta=src.match(/R\.key IN \(([^)]+)\)/)?.[1].split(', ').map(key=>key.slice(1,-1))
if (!appMeta?.length || !localAudit.length || (src.match(/^ +where:/gm)??[]).length!==2)throw Error('Review synchronization row filters')
const sums=Function('return '+rec.split('const SUMS: Record<string, string> = ')[1].split(';')[0])()
const metrics=Function('return '+src.split('const RECONCILIATION_METRICS = ')[1].split(' as const')[0])()
const problems=[...rec.matchAll(/await list\(\s*([\x60'])(SELECT[^\x60]+?)\1,\s*\(r\) =>\s*\x60([^\x60]+)\x60/g)].map(([, ,sql,fmt])=>({sql,fmt:fmt.replace(/\$\{[^}]+\}/g,'%v')}))
if(problems.length!==7 || metrics.length!==17)throw Error('Check query extraction')
fs.writeFileSync(new URL('contracts.json',import.meta.url), JSON.stringify({tables:Object.fromEntries(tables.map(t=>[t.name,t])),sums,metrics,problems,localAudit,appMeta},null,2)+'\n')
