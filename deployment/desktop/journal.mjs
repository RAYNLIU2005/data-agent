import fs from 'node:fs';
import {dirname,join,resolve,relative} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const info=p=>fs.lstatSync(p,{throwIfNoEntry:false});
export const exists=p=>Boolean(info(p));
export const readJson=p=>JSON.parse(fs.readFileSync(p,'utf8'));
export const privateDir=p=>fs.mkdirSync(p,{recursive:true,mode:0o700});
export function atomicJson(path,value){
  privateDir(dirname(path));
  const tmp=path+'.'+randomUUID();
  try{fs.writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});fs.renameSync(tmp,path);}
  finally{if(exists(tmp))fs.unlinkSync(tmp);}
}
export function safe(home,key){
  const parts=key.split('/');
  if(parts.some(x=>!x||x==='.'||x==='..'||x.includes('\\')||x.includes('\0')))throw Error('Invalid managed path');
  let path=home;
  for(const [i,part] of parts.entries()){
    path=join(path,part);const s=info(path);
    if(s&&(s.isSymbolicLink()||(i<parts.length-1&&!s.isDirectory())))throw Error('Unsafe managed path: '+path);
  }
  return path;
}
export function fingerprint(path){
  if(!exists(path))return null;
  const hash=createHash('sha256');
  function visit(p,name){
    const s=fs.lstatSync(p);const kind=s.isSymbolicLink()?'link':s.isFile()?'file':s.isDirectory()?'dir':null;
    if(!kind)throw Error('Unexpected file type: '+p);
    const contents=kind==='link'?Buffer.from(fs.readlinkSync(p)):kind==='file'?fs.readFileSync(p):Buffer.alloc(0);
    hash.update(JSON.stringify([kind,name,s.mode&0o777,contents.length])+'\n');hash.update(contents);
    if(kind==='dir')for(const f of fs.readdirSync(p).sort())visit(join(p,f),name+'/'+f);
  }
  visit(path,'');return hash.digest('hex');
}
export function copy(src,dst){
  if(!exists(src))return;
  privateDir(dirname(dst));
  fs.cpSync(src,dst,{recursive:true,verbatimSymlinks:true,mode:fs.constants.COPYFILE_FICLONE});
}
export function journal(home,admin){
  const lock=join(admin,'lock.json'),pending=join(admin,'pending.json'),head=join(admin,'head.json');
  const location=key=>safe(home,key);
  const transaction=id=>{
    if(!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid transaction reference');
    return safe(admin,'transactions/'+id);
  };
  const original=id=>readJson(join(transaction(id),'plan.json'));
  function begin(){const id=randomUUID(),dir=transaction(id);privateDir(dir);return {id,dir};}
  const newPath=(tx,i)=>join(tx.dir,'next',String(i));
  const oldPath=(tx,i)=>join(tx.dir,'before',String(i));
  function plan(tx,changes,action,expected={}){
    const keys=Object.keys(changes).sort();
    for(const k of keys)if(keys.some(x=>x!==k&&k.startsWith(x+'/')))throw Error('Overlapping transaction paths');
    const entries=[];
    for(const key of keys){
      const path=location(key),before=fingerprint(path);
      if(Object.hasOwn(expected,key)&&expected[key]!==before)throw Error('Concurrent change: '+key);
      const src=changes[key], after=src?fingerprint(src):null;
      if(src&&after===null)throw Error('Missing staging input: '+src);
      if(after===before)continue;
      if(src)copy(src,newPath(tx,entries.length));
      entries.push({key,before,after});
    }
    return {id:tx.id,action,previous:exists(head)?readJson(head).id:null,entries};
  }
  function restore(){
    if(!exists(pending))return {recovered:false};
    const {id}=readJson(pending),plan=original(id),tx={id,dir:transaction(id)};
    for(const [i,e] of [...plan.entries.entries()].reverse()){
      const dst=location(e.key), current=fingerprint(dst), backup=oldPath(tx,i);
      if(current===e.before&&(!e.after||!exists(backup)))continue;
      if(current!==null&&current!==e.after)throw Error('Recovery conflict: '+e.key);
      if(fingerprint(backup)!==e.before)throw Error('Missing or damaged backup: '+e.key);
      if(current!==null){const failed=join(tx.dir,'rejected',String(i));privateDir(dirname(failed));fs.renameSync(dst,failed);}
      if(e.before!==null)fs.renameSync(backup,dst);
    }
    if(plan.previous)atomicJson(head,{id:plan.previous});else if(exists(head))fs.unlinkSync(head);
    fs.unlinkSync(pending);return {recovered:true,id};
  }
  function commit(tx,plan,interruption){
    if(!plan.entries.length)return {changed:0};
    atomicJson(join(tx.dir,'plan.json'),plan);atomicJson(pending,{id:tx.id});
    try{
      for(const [i,e] of plan.entries.entries()){
        const dst=location(e.key),before=oldPath(tx,i),after=newPath(tx,i);
        if(fingerprint(dst)!==e.before||fingerprint(after)!==e.after)throw Error('Concurrent change: '+e.key);
        if(e.before!==null){privateDir(dirname(before));fs.renameSync(dst,before);}
        if(e.after!==null){privateDir(dirname(dst));fs.renameSync(after,dst);}
        interruption?.(i);
      }
      for(const e of plan.entries)if(fingerprint(location(e.key))!==e.after)throw Error('Write verification failed: '+e.key);
      atomicJson(head,{id:tx.id});fs.unlinkSync(pending);
      return {changed:plan.entries.length,backup:tx.id};
    }catch(e){try{restore();}catch(r){throw new AggregateError([e,r],'Recovery required: '+r.message);}throw e;}
  }
  function exclusive(fn,recover=false){
    privateDir(admin);
    if(recover&&exists(lock)){
      const {pid}=readJson(lock);
      if(!Number.isSafeInteger(pid)||pid<2)throw Error('Invalid operation lock');
      try{process.kill(pid,0);throw Error('Another deployment is running');}catch(e){if(e.code!=='ESRCH')throw e;}
      fs.unlinkSync(lock);
    }
    fs.writeFileSync(lock,JSON.stringify({pid:process.pid}),{flag:'wx',mode:0o600,flush:true});
    try{if(exists(pending)&&!recover)throw Error('Incomplete deployment; use desktop:recover');return fn();}
    finally{fs.unlinkSync(lock);}
  }
  function rollback(){
    if(!exists(head))throw Error('No suite operation to roll back');
    const id=readJson(head).id,previous=original(id),tx=begin(),changes={},expected={};
    for(const [i,e] of previous.entries.entries()){
      const src=oldPath({dir:transaction(id)},i);
      if(fingerprint(src)!==e.before)throw Error('Rollback backup is damaged: '+e.key);
      changes[e.key]=e.before===null?null:src;expected[e.key]=e.after;
    }
    return commit(tx,plan(tx,changes,'rollback',expected));
  }
  return {begin,plan,commit,exclusive,rollback,restore,state:()=>({pending:exists(pending),locked:exists(lock),last:exists(head)?readJson(head).id:null})};
}
