import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
const valid=x=>typeof x==='string'&&/^(?:om|omt)_[a-zA-Z0-9_-]{1,160}$/.test(x);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
// A file per scoped platform thread, never chat text or identity credentials. Fail closed on corrupt aliases.
export function topicResolver(dir){mkdirSync(dir,{recursive:true,mode:0o700});return (scope,mid,root,thread)=>{
  if(!valid(mid)||root&&!valid(root)||thread&&!valid(thread))throw Error('INVALID_TOPIC');
  const aliases=[...new Set([root,thread,mid].filter(Boolean))];const paths=aliases.map(x=>join(dir,digest([scope,x])));
  const old=paths.map(p=>{try{const v=readFileSync(p,'utf8');if(!valid(v))throw Error('INVALID_TOPIC');return v}catch(e){if(e.code==='ENOENT')return null;throw e}});
  const seen=new Set(old.filter(Boolean));if(seen.size>1)throw Error('TOPIC_CONFLICT');const anchor=[...seen][0]??root??thread??mid;
  paths.forEach((p,i)=>{if(old[i]===null){writeFileSync(p+'.tmp',anchor,{mode:0o600});renameSync(p+'.tmp',p)}});return anchor;
}}
