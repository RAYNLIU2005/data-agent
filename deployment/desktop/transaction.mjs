import { mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, unlinkSync, chmodSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { json, root, hash, segment, encode, profiles } from '../../scripts/files.mjs';
import { verifyRelease } from '../../scripts/release.mjs';

const info = path => lstatSync(path,{throwIfNoEntry:false});
const fail = message => { throw Error(message); };
const original = { id:'snapshot-d9c9130', entries:json(join(root,'deployment/desktop/original.json')) };

function safePath(base, parts, leaf=false) {
  let here=base;
  for (const [i,part] of parts.entries()){
    here=join(here,['.dsh','.local','.data-agent'].includes(part)?part:segment(part));
    const stat=info(here);
    if (stat && !(leaf&&i===parts.length-1 ? stat.isFile() : stat.isDirectory()))
      fail('Unexpected type or symbolic link: '+here);
  }
  return here;
}
function signature(path) {
  const stat=info(path);
  if(!stat) return null;
  if(!stat.isFile()) fail('Not a regular file: '+path);
  return hash(readFileSync(path));
}
function writeAtomic(path,bytes,mode=0o600) {
  const tmp=path+'.stage-'+randomUUID();
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  try{
    writeFileSync(tmp,bytes,{flag:'wx',mode,flush:true});
    chmodSync(tmp,mode);
    renameSync(tmp,path);
  }finally{ if(info(tmp))unlinkSync(tmp); }
}

export function desktop(home){
  home=realpathSync(resolve(home));
  const targets=profiles();
  const admin=safePath(home,['.data-agent','desktop']);
  const current=safePath(admin,['current.json'],true);
  const pending=safePath(admin,['pending.json'],true);
  const lock=safePath(admin,['operation.lock'],true);
  const backups=safePath(admin,['backups']);
  const installed=()=>info(current)?json(current):original;
  const locations=p=>({
    plugin:safePath(home,['.dsh','profiles','desktop','node_modules',p.plugin]),
    skills:safePath(home,['.local','state',p.state,'empty-workspace','.dsh','skills'])
  });
  function location(p,key){
    const [kind,...parts]=key.split('/');
    if(!['plugin','skills'].includes(kind)||!parts.length||parts.includes('node_modules'))fail('Unmanaged file '+key);
    return safePath(locations(p)[kind],parts,true);
  }
  function backupFile(token,p,key){
    return safePath(backups,[token,p.id,...key.split('/')],true);
  }
  function snapshot(token) {
    return json(safePath(backups,[token,'snapshot.json'],true));
  }
  function check(state) {
    for(const p of targets){
      for(const dir of Object.values(locations(p))) if(!info(dir)) fail('Existing Desktop installation required: '+dir);
      for(const [key,sum] of Object.entries(state.entries[p.id])){
        if(signature(location(p,key))!==sum)fail('Local drift or missing file: '+p.id+'/'+key);
      }
    }
    return state.id;
  }
  function candidate(){
    const {items,release}=verifyRelease();
    return {id:release.releaseId,entries:Object.fromEntries(items.map(({p,record})=>[p.id,record.files]))};
  }
  function plan(from,to){
    check(from);
    const changes=[];
    for(const p of targets){
      const old=from.entries[p.id], next=to.entries[p.id];
      for(const key of new Set([...Object.keys(old),...Object.keys(next)])){
        if(old[key]===next[key]) continue;
        const file=location(p,key);
        if(!old[key]&&info(file))fail('Unmanaged file collision: '+p.id+'/'+key);
        changes.push({p,key,before:old[key]??null,after:next[key]??null,mode:info(file)?.mode&0o777});
      }
    }
    return changes;
  }
  function materialize(to,read,afterFile=()=>{}){
    const from=installed(),changes=plan(from,to);
    if(!changes.length && to.id===from.id)return {id:to.id,changed:0};
    const token=randomUUID();
    // Save only declared plugin/skill files. Do not copy session stores or runtime credentials.
    for(const p of targets)for(const [key,expected] of Object.entries(from.entries[p.id])){
      const file=location(p,key),bytes=readFileSync(file);
      if(hash(bytes)!==expected)fail('Concurrent change: '+key);
      writeAtomic(backupFile(token,p,key),bytes,info(file).mode&0o777);
    }
    writeAtomic(join(backups,token,'snapshot.json'),encode(from));
    const record={token,from:from.id,to:to.id,changes:changes.map(({p,...c})=>({id:p.id,...c}))};
    writeAtomic(pending,encode(record));
    try{
      for(const [index,{p,key,before,after,mode}] of changes.entries()){
        const path=location(p,key);
        if(signature(path)!==before)fail('Concurrent change: '+key);
        if(after===null)unlinkSync(path);
        else {
          const bytes=read(p,key);
          if(hash(bytes)!==after)fail('Changed source: '+key);
          writeAtomic(path,bytes,mode||0o600);
        }
        afterFile(index);
      }
      check(to);
      writeAtomic(current,encode({...to,previous:token}));
      unlinkSync(pending);
      return {id:to.id,changed:changes.length,backup:token};
    }catch(error){
      try{restore();}catch(recovery){throw new AggregateError([error,recovery],'Incomplete transaction. Keep Desktop closed and use recover.');}
      throw error;
    }
  }
  function restore(){
    if(!info(pending))return {recovered:false};
    const {token,from,changes}=json(pending), state=snapshot(token);
    if(state.id!==from)fail('Backup identity mismatch');
    for(const change of [...changes].reverse()){
      const p=targets.find(x=>x.id===change.id);
      if(!p) fail('Unknown target');
      const path=location(p,change.key), existing=signature(path);
      if(existing===change.before)continue;
      if(existing!==change.after)fail('Conflicting edit during recovery: '+path);
      if(change.before===null)unlinkSync(path);
      else{
        const bytes=readFileSync(backupFile(token,p,change.key));
        if(hash(bytes)!==change.before || change.before!==state.entries[p.id][change.key])fail('Damaged backup');
        writeAtomic(path,bytes,change.mode);
      }
    }
    check(state);
    writeAtomic(current,encode(state));
    unlinkSync(pending);
    return {recovered:true,id:state.id};
  }
  function exclusive(action,recover=false){
    mkdirSync(admin,{recursive:true,mode:0o700});
    if(recover&&info(lock)){
      const pid=json(lock).pid;
      try{ process.kill(pid,0);fail('Another deployment is active'); }
      catch(e){if(e.code!=='ESRCH')throw e;}
      unlinkSync(lock);
    }
    writeFileSync(lock,encode({pid:process.pid}),{flag:'wx',mode:0o600});
    try{
      if(info(pending)&&!recover)fail('Incomplete operation, run recover');
      return action();
    }finally{unlinkSync(lock);}
  }
  return {
    locations,
    status:()=>{
      const state=installed(),busy=Boolean(info(pending)),locked=Boolean(info(lock));
      const status={installed:null,tracked:info(current)?state.id:null,previous:state.previous??null,pending:busy,locked};
      if(!busy&&!locked){
        try{status.installed=check(state);}catch(error){status.problem=error.message;}
      }
      return status;
    },
    verify:()=>{if(info(pending))fail('Incomplete transaction');return check(installed());},
    preview:()=>{
      if(info(pending)||info(lock))fail('Active or incomplete operation. Check status.');
      const to=candidate();return {from:installed().id,to:to.id,changes:plan(installed(),to).length};},
    deploy:afterFile=>exclusive(()=>materialize(candidate(),(p,key)=>readFileSync(join(root,'dist',p.id,key)),afterFile)),
    rollback:()=>exclusive(()=>{
      const token=installed().previous;
      if(!token)fail('No previous backup');
      return materialize(snapshot(token),(p,key)=>readFileSync(backupFile(token,p,key)));
    }),
    recover:()=>exclusive(restore,true)
  };
}
