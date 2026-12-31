import { readFileSync, existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { root, profiles, json, files, put, encode, hash, digestTree, segment } from './files.mjs';
import { queryAuthorizationMinutes } from '../packages/authorization/turn-grants.js';

const read = path => readFileSync(join(root,path));
const manifest = json(join(root,'plugins/analyst/package.template.json'));
const entries = json(join(root,'plugins/analyst/entrypoints.json'));
const template = read('plugins/analyst/cordis.patch.yml.tmpl').toString();
const metadata = json(join(root,'adapters/dsh/metadata-prompts.json'));
const version = json(join(root,'package.json')).version;
const allow = json(join(root,'skills/allowlist.json'));
const targets=profiles();
for(const key of ['plugin','owner','namespace','appId','state','output']){
  if(new Set(targets.map(p=>p[key])).size!==targets.length) throw Error('Identity collision: '+key);
}

function assembleSkills(p, workspace) {
  const selected=new Map();
  for (const name of Object.keys(allow)) {
    segment(name);
    if (existsSync(join(root,'skills',name))) selected.set(name, 'skills/'+name);
  }
  selected.set('ods-postgres','skills/ods-postgres');
  for (const entry of p.domainSkills) {
    const parts=entry.split('/').map(segment);
    if(parts.length!==2 || selected.has(parts[1]) || !Object.hasOwn(allow,parts[1])) throw Error('Invalid skill '+entry);
    selected.set(parts[1],'domains/'+parts[0]+'/skills/'+parts[1]);
  }
  if (p.preload && !selected.has('market-analysis')) throw Error('Market memory missing');
  const references={};
  for (const [name,src] of selected) {
    const paths=files(join(root,src));
    if (!paths.includes('SKILL.md')) throw Error('Missing '+name);
    if(name!=='ods-postgres') {
      for(const ref of allow[name]) {
        if(!paths.includes(ref)||!ref.startsWith('references/')) throw Error('Bad reference '+name+'/'+ref);
      }
      references[name]=allow[name];
    }
    for (const path of paths) put(join(workspace,name,path),read(join(src,path)));
  }
  return references;
}

function buildProfile(out,p){
  const folder=join(out,p.id), plugin=join(folder,'plugin'), skills=join(folder,'skills');
  const references=assembleSkills(p,skills);
  const isProbe=p.binding==='probe';
  const skipped=new Set(['adapters/dsh/metadata-prompts.json','packages/contracts/export-schemas.js',
    ...(isProbe?['adapters/dsh/index.js','adapters/dsh/ods-guide.js','packages/connectors/openmetadata/production-metadata.js']:['adapters/dsh/probe.js'])]);
  for(const dir of ['packages','adapters','domains']){
    for(const name of files(join(root,dir))){
      const path=join(dir,name);
      if(skipped.has(path)||path.split('/').includes('skills')) continue;
      if (!/\.(?:m?js|json|py)$/.test(name)) throw Error('Unexpected source: '+name);
      put(join(plugin,path),read(path));
    }
  }
  const config={...p,version,references,odsDigest:hash(read('skills/ods-postgres/SKILL.md'))};
  put(join(plugin,'analyst.js'),'export default Object.freeze('+encode(config).trim()+');\n');
  const values={...p,metadataLine:metadata[p.metadataPolicy]};
  const patch=template.replace(/\{\{(\w+)\}\}/g,(_,key)=>{
    if (typeof values[key]!=='string'||/[\r\n]/.test(values[key])) throw Error('Invalid preset '+key);
    return values[key];
  });
  put(join(plugin,'cordis.patch.yml'),patch);
  put(join(plugin,'package.json'),encode({name:p.plugin,version,...manifest}));
  // Preserve existing public paths so Desktop and other plugins can use the same exports.
  for(const [key,source] of Object.entries(entries)){
    const target=join(plugin,manifest.exports[key]);
    const actual=join(plugin,isProbe&&key==='.'?'adapters/dsh/probe.js':source);
    if (!existsSync(actual)) throw Error('Missing export '+key);
    put(target,'export * from '+JSON.stringify('./'+relative(dirname(target),actual))+';\n');
  }
  const record={id:p.id,plugin:p.plugin,state:p.state,version,queryAuthorizationMinutes,
    files:digestTree(folder)};
  put(join(folder,'manifest.json'),encode(record));
  return {id:p.id,plugin:p.plugin,digest:hash(encode(record))};
}

const stage=mkdtempSync(join(root,'.stage-'));
const dist=join(root,'dist');
try {
  const items=targets.map(p=>buildProfile(stage,p));
  const sharedDir='plugins/shared-feishu-card';
  const sharedPath=join(stage,'shared-feishu-card','plugin');
  const sharedPkg=json(join(root,sharedDir,'package.json'));
  for(const file of files(join(root,sharedDir))) put(join(sharedPath,file),read(join(sharedDir,file)));
  put(join(sharedPath,'sanitize-label.js'),read('packages/presentation/sanitize-label.js'));
  const shared={id:'shared-feishu-card',plugin:sharedPkg.name,version:sharedPkg.version,files:digestTree(sharedPath)};
  const release={version,releaseId:hash(encode({profiles:items,shared})),profiles:items,shared};
  put(join(stage,'release.json'),encode(release));
  put(join(stage,'SHA256SUMS'),Object.entries(digestTree(stage)).map(([path,sha])=>sha+'  '+path+'\n').join(''));
  if(existsSync(dist)&&!existsSync(join(dist,'release.json')))throw Error('Refuse to overwrite unrelated dist');
  rmSync(dist,{recursive:true,force:true});
  renameSync(stage,dist);
  console.log('Built',items.length,'profiles, release',release.releaseId);
} finally {rmSync(stage,{recursive:true,force:true});}
