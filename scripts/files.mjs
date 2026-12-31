import { readFileSync, readdirSync, mkdirSync, writeFileSync, lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const json = file => JSON.parse(readFileSync(file,'utf8'));
export const encode = value => JSON.stringify(value,null,2) + '\n';
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function put(file, data) {
  mkdirSync(dirname(file), { recursive:true });
  writeFileSync(file, data);
}
export function segment(s) {
  if (typeof s !== 'string' || !/^[a-zA-Z0-9_@][a-zA-Z0-9_.@-]*$/.test(s)) throw Error('Invalid path component: '+s);
  return s;
}
export function files(dir, rel='') {
  const here=join(dir,rel);
  if (!lstatSync(here).isDirectory()) throw Error('Expected a real directory: '+here);
  const out=[];
  for (const name of readdirSync(here).sort()) {
    if (name==='.DS_Store') continue;
    const path=join(rel,segment(name));
    const info=lstatSync(join(dir,path));
    if (info.isDirectory()) out.push(...files(dir,path));
    else if (info.isFile()) out.push(path);
    else throw Error('Unsupported entry: '+path);
  }
  return out;
}
export function digestTree(dir) {
  return Object.fromEntries(files(dir).map(path=>[path,hash(readFileSync(join(dir,path)))]));
}
export const profiles = () => readdirSync(join(root,'profiles')).filter(s=>!s.startsWith('.')).sort().map(id=>{
  const profile=json(join(root,'profiles',segment(id),'profile.json'));
  if (profile.id!==id) throw Error('Profile name mismatch');
  for (const key of ['plugin','state','namespace','preset','methodPreset','owner','output','appId']) segment(profile[key]);
  if (!['tenant','openclaw','probe'].includes(profile.binding)) throw Error('Unknown binding');
  const schema=json(join(root,'config/schemas/analyst-profile.schema.json'));
  const required=[...schema.required,...(profile.binding==='probe'?schema.then.required:schema.else.required)];
  for(const key of required)if(!Object.hasOwn(profile,key))throw Error('Missing analyst field '+id+'/'+key);
  for(const [key,value] of Object.entries(profile)){
    const rule=schema.properties[key], type=value===null?'null':Array.isArray(value)?'array':typeof value;
    if(!rule||![rule.type].flat().includes(type))throw Error('Invalid analyst field '+id+'/'+key);
    if(rule.pattern&&!new RegExp(rule.pattern).test(value))throw Error('Invalid analyst field '+id+'/'+key);
  }
  if(new Set(profile.domainSkills).size!==profile.domainSkills.length||profile.domainSkills.some(x=>typeof x!=='string'||!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(x)))throw Error('Invalid domain Skills '+id);
  if(profile.runtime)profile.runtime.split('/').forEach(segment);
  if(profile.binding==='probe'&&(!/^oc_[A-Za-z0-9]+$/.test(profile.probeChat)||!/^ou_[A-Za-z0-9]+$/.test(profile.probeUser)))throw Error('Invalid test identities '+id);
  return profile;
});
