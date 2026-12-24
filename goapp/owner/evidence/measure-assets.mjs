// node measure-assets.mjs /path/to/apps/admin-web/dist
import {readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const dist=process.argv[2];
if(!dist)throw Error("Pass the legacy production dist directory");
const data=['app,file,rawBytes,gzip6Bytes'];
function measure(app,dir,files) {
 let bytes=0,gz=0;
 for(const file of files){
  const b=readFileSync(join(dir,file)),z=gzipSync(b,{level:6});
  bytes+=b.length;gz+=z.length;
  data.push([app,file,b.length,z.length].join(','));
 }
 data.push([app,'TOTAL',bytes,gz].join(','));
}
measure('legacy',join(dist,'assets'),readdirSync(join(dist,'assets')).sort());
measure('go',join(here,'..'),['owner.css','owner.js','../assets/htmx.min.js']);
writeFileSync(join(here,'assets.csv'),data.join('\n')+'\n');
