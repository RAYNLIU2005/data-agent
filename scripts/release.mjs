import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digestTree, encode, hash, json, profiles, root, segment } from './files.mjs';
export function verifyRelease(dir=join(root,'dist')){
  const release=json(join(dir,'release.json'));
  const targets=profiles();
  if (release.releaseId!==hash(encode({profiles:release.profiles,shared:release.shared})) || release.version!==json(join(root,'package.json')).version ||
      release.profiles.length!==targets.length) throw Error('Invalid or incomplete release');
  const items=[];
  for (const [n,p] of targets.entries()){
    const path=join(dir,p.id);
    const record=json(join(path,'manifest.json'));
    const item=release.profiles[n];
    if (p.id!==item.id||record.id!==p.id||p.state!==record.state||item.plugin!==p.plugin||p.plugin!==record.plugin||
       record.version!==release.version||hash(encode(record))!==item.digest||record.queryAuthorizationMinutes!==20)
        throw Error('Profile mismatch '+p.id);
    const actual=digestTree(path);
    delete actual['manifest.json'];
    if(!isDeepStrictEqual(actual,record.files))throw Error('Artifact drift: '+p.id);
    const pkg=json(join(path,'plugin/package.json'));
    if(pkg.name!==p.plugin||pkg.version!==release.version) throw Error('Package mismatch');
    for(const dest of Object.values(pkg.exports)){
      if(!existsSync(join(path,'plugin',dest)))throw Error('Missing export: '+dest);
    }
    for (const key of Object.keys(record.files)) {
      const [type,...parts]=key.split('/');
      if(!['plugin','skills'].includes(type)||!parts.length) throw Error('Invalid deployment key');
      parts.forEach(segment);
    }
    items.push({p,record,path,pkg});
  }
  const shared=release.shared, sharedPath=join(dir,'shared-feishu-card','plugin');
  const sharedPkg=json(join(sharedPath,'package.json'));
  if(shared.id!=='shared-feishu-card'||shared.plugin!=='dsh-shared-feishu-card'||sharedPkg.name!==shared.plugin||shared.version!==sharedPkg.version||!isDeepStrictEqual(digestTree(sharedPath),shared.files)) throw Error('Invalid shared bundle');
  const bundles=[{id:shared.id,name:shared.plugin,version:shared.version,path:sharedPath,files:shared.files,pkg:sharedPkg},...items.map(({p,path,record,pkg})=>({id:p.id,name:p.plugin,version:record.version,p,record,path:join(path,'plugin'),pkg,files:Object.fromEntries(Object.entries(record.files).filter(([name])=>name.startsWith('plugin/')).map(([name,value])=>[name.slice(7),value]))}))];
  return {release,items,bundles};
}
