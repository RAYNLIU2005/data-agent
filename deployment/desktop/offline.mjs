import fs from 'node:fs';
import {join} from 'node:path';
import {readFileSync,readdirSync,lstatSync} from 'node:fs';
import {hash} from '../../scripts/files.mjs';
import {copy,exists,privateDir,readJson,safe} from './journal.mjs';
import {sum} from './registry.mjs';

export function loadSeed(path,registry,host){
  const meta=readJson(safe(path,'seed.json'));
  if(meta.schemaVersion!==1||meta.releaseId!==registry.release.releaseId||process.platform!=='darwin'||process.arch!=='arm64'||meta.desktop!==host.report.desktopVersion||meta.pnpm!==host.report.runtime?.pnpm)throw Error('Offline seed does not match release, platform or Desktop runtime');
  const content=safe(path,'content'),tree={};
  function inventory(dir,key=''){
    for(const name of readdirSync(dir).sort()){
      const rel=key+name,file=safe(content,rel),stat=lstatSync(file);
      if(stat.isDirectory())inventory(file,rel+'/');
      else if(stat.isFile())tree[rel]=hash(readFileSync(file));else throw Error('Unsupported cache file');
    }
  }
  inventory(content);
  if(Object.keys(tree).length!==Object.keys(meta.files).length)throw Error('Offline seed file count mismatch');
  for(const [key,sha] of Object.entries(meta.files)){
    if(!/^store\/v11\/(?:files\/[a-f0-9]{2}\/[a-f0-9]+(?:-exec)?|index\.db)$/.test(key)&&!/^metadata\/https%3A\+registry\.npmjs\.org\/(?!\.)[^\\]+\.jsonl?$/.test(key))throw Error('Unexpected offline resource: '+key);
    if(tree[key]!==sha)throw Error('Offline seed digest mismatch: '+key);
  }
  return {content,files:meta.files};
}
export function stageSeed(seed,store,stagedHome){
  if(!seed)return;
  const index=join(store,'v11/index.db');
  // The SQLite index is mutable once pnpm starts. Never overwrite the store of an existing installation.
  const populate=!exists(index);
  if(populate&&exists(join(store,'v11'))&&fs.readdirSync(join(store,'v11')).length)throw Error('Existing incomplete store; do not replace it with offline files');
  for(const [key,sha] of Object.entries(seed.files)){
    const metadata=key.startsWith('metadata/');
    if(!metadata&&!populate)continue;
    const src=safe(seed.content,key),target=metadata?safe(stagedHome,'Library/Caches/pnpm/v12/'+key):safe(store,key.slice(6));
    if(sum(src)!==sha)throw Error('Offline seed changed: '+key);
    privateDir(join(target,'..'));copy(src,target);
  }
}
