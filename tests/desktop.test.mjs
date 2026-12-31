import {spawnSync} from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, mkdirSync, symlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { desktop } from '../deployment/desktop/transaction.mjs';
import { profiles, root, digestTree, put, encode } from '../scripts/files.mjs';

function fixture(t,source){
  const home=mkdtempSync(join(tmpdir(),'desktop-fixture-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const desk=desktop(home);
  const entries={};
  for (const p of profiles()){
    const {plugin,skills}=desk.locations(p);
    if(source){
      cpSync(join(source,'mcp-tools',p.plugin,'tool-runtime'),plugin,{recursive:true});
      cpSync(join(source,p.id,'skills'),skills,{recursive:true});
    }else{
      put(join(plugin,'package.json'),encode({name:p.plugin,version:'0.0.1'}));
      put(join(plugin,'old.js'),'export const v = 1;');
      put(join(skills,'old','SKILL.md'),'old skill');
      entries[p.id]=Object.fromEntries([['plugin',plugin],['skills',skills]].flatMap(([dir,path])=>Object.entries(digestTree(path)).map(([name,sum])=>[dir+'/'+name,sum])));
    }
    put(join(plugin,'node_modules','retained','index.js'),'local dependency');
    put(join(skills,'custom','SKILL.md'),'user private');
  }
  if(!source)put(join(home,'.data-agent/desktop/current.json'),encode({id:'fixture',entries}));
  return {home,desk};
}

test('Desktop | deploy, verify, preserve unowned content, restore baseline',t=>{
  const {desk}=fixture(t,process.env.SNAPSHOT_DIR&&resolve(process.env.SNAPSHOT_DIR));
  const original=desk.verify();
  assert.ok(desk.preview().changes>0);
  const release=desk.deploy();
  assert.equal(desk.verify(),release.id);
  assert.equal(desk.deploy().changed,0);
  for(const p of profiles()){
    const {plugin,skills}=desk.locations(p);
    assert.equal(readFileSync(join(plugin,'node_modules/retained/index.js'),'utf8'),'local dependency');
    assert.equal(readFileSync(join(skills,'custom/SKILL.md'),'utf8'),'user private');
    assert.ok(readFileSync(join(plugin,'index.js'),'utf8').includes('adapters/dsh/'));
  }
  desk.rollback();
  assert.equal(desk.verify(),original);
  assert.equal(desk.status().pending,false);
});
test('Desktop | a failed cross-profile deployment restores prior content',t=>{
  const {desk}=fixture(t);
  assert.throws(()=>desk.deploy(n=>{if(n===266)throw Error('injected') }),/injected/);
  assert.equal(desk.verify(),'fixture');
  assert.equal(desk.status().pending,false);
});
test('Desktop | unmanaged collision, local drift and symlinks block writes',t=>{
  const {desk}=fixture(t);
  const {plugin,skills}=desk.locations(profiles()[0]);
  put(join(plugin,'index.js'),'untracked');
  assert.throws(()=>desk.preview(),/collision/);
  rmSync(join(plugin,'index.js'));
  symlinkSync(skills,join(plugin,'packages'));
  assert.throws(()=>desk.preview(),/symbolic link/);
  writeFileSync(join(plugin,'old.js'),'local change');
  assert.throws(()=>desk.deploy(),/drift/);
  assert.equal(readFileSync(join(plugin,'old.js'),'utf8'),'local change');
});
test('Desktop | interrupted process leaves a recoverable journal',t=>{
  const {home,desk}=fixture(t);
  const child=spawnSync(process.execPath,['--input-type=module','-e',
    "import {desktop} from './deployment/desktop/transaction.mjs'; desktop(process.argv[1]).deploy(n=>{if(n===42)process.exit(27)});",
    home],{cwd:root,encoding:'utf8'});
  assert.equal(child.status,27,child.stderr);
  assert.equal(desk.status().pending,true);
  assert.equal(desk.status().installed,null);
  assert.throws(()=>desk.preview(),/incomplete/);
  assert.equal(desk.recover().recovered,true);
  assert.equal(desk.verify(),'fixture');
  assert.equal(desk.status().locked,false);
  assert.equal(desk.recover().recovered,false);
});
test('Desktop | an empty home is never reported as installed',t=>{
  const home=mkdtempSync(join(tmpdir(),'desktop-absent-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const status=desktop(home).status();
  assert.equal(status.installed,null);
  assert.match(status.problem,/Existing Desktop/);
});
