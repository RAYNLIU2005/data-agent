import { readFileSync, lstatSync, realpathSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { hash, json, root, digestTree } from '../../scripts/files.mjs';
import { verifyRelease } from '../../scripts/release.mjs';
import { exists, safe } from './journal.mjs';

export const profileKey='.dsh/profiles/desktop';
export const inventoryKey='.data-agent/suite/inventory.json';
export const skillKey=(p,rel)=>'.local/state/'+p.state+'/empty-workspace/.dsh/skills/'+rel;
export const readBytes=p=>readFileSync(p);
export const sum=path=>{
  if(!exists(path))return null;
  if(!lstatSync(path).isFile())throw Error('Expected regular file: '+path);
  return hash(readBytes(path));
};
export function suiteRegistry(dist=join(root,'dist')){
  const {release,bundles}=verifyRelease(dist);
  const idx=json(join(dist,'plugins','index.json'));
  if(idx.releaseId!==release.releaseId||Object.keys(idx.archives).length!==bundles.length)throw Error('Package index does not match this release');
  return {release,dist,bundles:bundles.map(b=>{
    const arc=idx.archives[b.id];
    if(arc?.file!==`${b.name}-${b.version}.tgz`||arc.name!==b.name||arc.version!==b.version)throw Error('Invalid package record: '+b.id);
    const archive=join(dist,'plugins',basename(arc.file));
    if(sum(archive)!==arc.sha256)throw Error('Package digest mismatch: '+b.id);
    const skills=Object.fromEntries(Object.entries(b.record?.files??{}).filter(([k])=>k.startsWith('skills/')).map(([k,v])=>[k.slice(7),v]));
    return {...b,archive,archiveDigest:arc.sha256,skills};
  })};
}
export function packageDir(profile,b){
  const dir=join(profile,'node_modules',b.name);
  const real=realpathSync(dir), modules=realpathSync(dirname(dir));
  if(!real.startsWith(modules+'/'))throw Error('Package resolves outside Desktop node_modules: '+b.name);
  return real;
}
export function verifyFiles(base,files){
  for(const [file,want] of Object.entries(files))if(sum(safe(base,file))!==want)throw Error('Managed file missing or changed: '+join(base,file));
}
export function exactPackage(profile,b){
  const base=packageDir(profile,b);
  verifyFiles(base,b.files);
  const meta=json(join(base,'package.json'));
  if(meta.version!==b.version||meta.name!==b.name)throw Error('Installed package version mismatch: '+b.name);
}
export function legacy(home,b){
  const profile=join(home,profileKey), plugin=packageDir(profile,b);
  if(!b.p){
    const files=json(join(root,'deployment/migrations/shared-1.0.2.json'));
    verifyFiles(plugin,files);
    return {version:'1.0.2',files,skills:{}};
  }
  const snap=json(join(root,'deployment/desktop/original.json'))[b.id];
  if(!snap)throw Error('No historical baseline for '+b.id);
  const drift=json(join(root,'deployment/migrations/macmini-drift.json'))[b.id]??{};
  const candidates={
    '1.0.1':json(join(root,'deployment/migrations/1.0.1.json')).entries[b.id],
    '1.0.0':json(join(root,'deployment/migrations/1.0.0.json')).entries[b.id],
    'snapshot-d9c9130':snap,
    'snapshot-d9c9130-macmini':{...snap,...drift}
  };
  for(const [version,entries] of Object.entries(candidates)){
    if(!entries)continue;
    const files={},skills={};
    for(const [k,v] of Object.entries(entries))(k.startsWith('plugin/')?files:skills)[k.slice(k.indexOf('/')+1)]=v;
    try{verifyFiles(plugin,files);verifyFiles(join(home,skillKey(b.p,'').slice(0,-1)),skills);}catch{continue;}
    return {version,files,skills};
  }
  throw Error('Historical package is not an approved baseline (or Skills drifted): '+b.id);
}
