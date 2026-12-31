import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import {imBundle,compatibleDesktop} from '../deployment/desktop/host.mjs';
import { suite } from '../deployment/desktop/suite.mjs';
import { suiteRegistry, profileKey, skillKey } from '../deployment/desktop/registry.mjs';
import { atomicJson, journal, readJson } from '../deployment/desktop/journal.mjs';
import { runtimeBinding, template, validateEnvironment } from '../adapters/dsh/environment.js';
import {localGatewayOrigin} from '../packages/connectors/gateway/endpoint.js';
import { claimInstance } from '../adapters/dsh/instance.js';

const registry=suiteRegistry();
const probe='query-agent-test', market='market-analyst';
const all=registry.bundles.filter(b=>b.p).map(b=>b.id);
const byId=id=>registry.bundles.find(b=>b.id===id);
const profileManifest={name:'isolated-test',dependencies:{'user-bundle':'3.0.0'},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','user-bundle']}}};
function fixture(t){
  const home=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'agent-suite-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const profile=join(home,profileKey);atomicJson(join(profile,'package.json'),profileManifest);
  const userModule='node_modules/user-bundle/package.json';
  atomicJson(join(profile,userModule),{name:'user-bundle',version:'3.0.0'});
  const fake={failure:false,calls:0};
  const host={report:{compatible:true},assertCompatible(){},node:process.execPath,run(args,{cwd}){
    assert.notEqual(cwd,profile);assert.notEqual(home,homedir());fake.calls++;
    const target=join(cwd,'package.json'), manifest=readJson(target), names=manifest.dsh.profile.bundles;
    for(const spec of args.slice(1)){
      if(spec===imBundle+'@'+compatibleDesktop){atomicJson(join(cwd,'node_modules',imBundle,'package.json'),{name:imBundle,version:compatibleDesktop});manifest.dependencies[imBundle]=compatibleDesktop;names.push(imBundle);continue;}
      const b=registry.bundles.find(x=>spec===x.name||spec.endsWith('/'+`${x.name}-${x.version}.tgz`));
      assert.ok(b,spec);
      const dst=join(cwd,'node_modules',b.name);
      fs.rmSync(dst,{recursive:true,force:true});
      if(args[0]==='add'){
        fs.cpSync(b.path,dst,{recursive:true});manifest.dependencies[b.name]='file:'+spec;if(!names.includes(b.name))names.push(b.name);
      }else{
        delete manifest.dependencies[b.name];manifest.dsh.profile.bundles=names.filter(x=>x!==b.name);
      }
    }
    atomicJson(target,manifest);
    if(fake.failure)throw Error('simulated package manager interruption');
  }};
  const manager=suite({home,registry,host,dependencyCheck(){if(fake.missingDependency)throw Error('fixture dependency unavailable');}});
  return {home,profile,manager,fake,manifest:()=>readJson(join(profile,'package.json'))};
}
function setup({home,manager},id){
  const p=byId(id).p, value={...template(p),tenantKey:'fixture_tenant'};
  const from=join(home,'test.json');atomicJson(from,value);
  manager.configure([id],true,from);
  const base=join(home,'.dsh/data-agent/environments',id,'secrets');fs.mkdirSync(base,{recursive:true,mode:0o700});
  for(const file of ['execution','feishu','openmetadata'])fs.writeFileSync(join(base,file),'fixture-placeholder-not-a-credential\n',{mode:0o600});
}
test('suite: clean selected install, dry run, idempotence, configuration and safe activation',t=>{
  const f=fixture(t), {manager,fake,manifest}=f;
  assert.equal(manager.packageAction('install',[probe]).dryRun,true);assert.equal(fake.calls,0);
  assert.ok(manager.packageAction('install',[probe],true).changed>0);
  assert.deepEqual(manifest().dsh.profile.bundles,profileManifest.dsh.profile.bundles);
  assert.equal(manager.inspect().plugins.find(x=>x.id===market).installed,false);
  assert.equal(manager.inspect().plugins.find(x=>x.id===probe).configured,false);
  assert.throws(()=>manager.activation('enable',[probe],true),/credential|tenantKey/);
  assert.equal(manager.packageAction('install',[probe],true).changed,0);assert.equal(fake.calls,1);
  setup(f,probe);
  manager.activation('register',[probe],true);
  assert.deepEqual(manifest().dsh.profile.bundles.slice(-2),['dsh-shared-feishu-card',byId(probe).name]);
  assert.equal(manager.inspect().plugins.find(x=>x.id===probe).loaded,'not-checked');
  manager.activation('disable',[probe],true);assert.ok(!manifest().dsh.profile.bundles.includes(byId(probe).name));
});
test('suite: full install, uninstall preserves custom Skills, credential state, other bundles and shared dependency',t=>{
  const f=fixture(t), {home,manager,manifest}=f;
  manager.packageAction('install',all,true);setup(f,probe);
  const p=byId(probe).p, skill=join(home,skillKey(p,'custom/SKILL.md'));
  fs.mkdirSync(join(skill,'..'),{recursive:true});fs.writeFileSync(skill,'user owned');
  const data=join(home,'.local/state',p.state,'history.json');atomicJson(data,{keep:true});
  manager.activation('enable',[probe],true);manager.packageAction('uninstall',[probe],true);
  assert.equal(fs.readFileSync(skill,'utf8'),'user owned');assert.equal(readJson(data).keep,true);
  assert.equal(manager.inspect().plugins.find(x=>x.id===probe).installed,false);
  assert.equal(manager.inspect().plugins.find(x=>x.id===probe).configured,true);
  assert.ok(manifest().dependencies['dsh-shared-feishu-card']);assert.equal(manifest().dependencies['user-bundle'],'3.0.0');
  manager.rollback();assert.ok(manager.inspect().plugins.find(x=>x.id===probe).registered);
  assert.equal(fs.readFileSync(skill,'utf8'),'user owned');
});
test('suite: package failure, missing runtime dependency and user Skill collisions leave target unchanged',t=>{
  const {home,manager,manifest,fake}=fixture(t);
  fake.failure=true;assert.throws(()=>manager.packageAction('install',[probe],true),/interruption/);
  fake.failure=false;fake.missingDependency=true;assert.throws(()=>manager.packageAction('install',[probe],true),/dependency unavailable/);
  assert.deepEqual(manifest(),profileManifest);
  const b=byId(probe), first=Object.keys(b.skills)[0], path=join(home,skillKey(b.p,first));fs.mkdirSync(join(path,'..'),{recursive:true});fs.writeFileSync(path,'unmanaged');
  assert.throws(()=>manager.packageAction('install',[probe],true),/collision/);assert.equal(fs.readFileSync(path,'utf8'),'unmanaged');
});
test('suite: refuses mutation of managed file and refuses rollback over post-operation edit',t=>{
  const {home,manager}=fixture(t), b=byId(probe);
  manager.packageAction('install',[probe],true);
  const skill=join(home,skillKey(b.p,Object.keys(b.skills)[0]));fs.appendFileSync(skill,'user edit');
  assert.throws(()=>manager.packageAction('uninstall',[probe],true),/Managed file|local edit/);
  assert.throws(()=>manager.rollback(),/Concurrent change/);assert.match(fs.readFileSync(skill,'utf8'),/user edit/);
});
test('journal: killed writer is recoverable, package state and unrelated business data survive',t=>{
  const home=fs.mkdtempSync(join(fs.realpathSync(tmpdir()),'suite-journal-'));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  for(const [file,value] of Object.entries({profile:'before',data:'do not touch',staged:'after'}))fs.writeFileSync(join(home,file),value);
  const code=`import {journal} from ${JSON.stringify(new URL('../deployment/desktop/journal.mjs',import.meta.url).href)};
const home=process.argv[1], j=journal(home,home+'/admin');j.exclusive(()=>{const tx=j.begin();j.commit(tx,j.plan(tx,{profile:home+'/staged'},'fixture'),()=>process.kill(process.pid,'SIGKILL'));});`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code,home]);assert.equal(child.signal,'SIGKILL');
  const j=journal(home,join(home,'admin'));assert.equal(j.state().pending,true);
  assert.equal(j.exclusive(j.restore,true).recovered,true);
  assert.equal(fs.readFileSync(join(home,'profile'),'utf8'),'before');assert.equal(fs.readFileSync(join(home,'data'),'utf8'),'do not touch');
});
test('binding rejects identity changes, injected endpoints, mode changes and embedded credentials',()=>{
  const p=byId(probe).p,binding={...template(p),tenantKey:'fixture_tenant'};
  assert.equal(validateEnvironment(p,binding).tenant,'fixture_tenant');
  for(const override of [{mode:'production'},{appId:'cli_other'},{gateway:'https://other.invalid'},{tenantKey:'bad path'},{execution:'bad'}])assert.throws(()=>validateEnvironment(p,{...binding,...override}));
});
test('loopback Gateway is limited to the test robot and uses a separate execution file',t=>{
  const {home,manager}=fixture(t);
  setup({home,manager},probe);
  const p=byId(probe).p, dsh=join(home,'.dsh');
  const directory=join(dsh,'data-agent/environments',probe);
  const config=join(directory,'binding.json');
  const binding=readJson(config);
  assert.equal(runtimeBinding(p,home,dsh).execution(),'fixture-placeholder-not-a-credential');
  atomicJson(config,{...binding,gateway:localGatewayOrigin});
  const local=runtimeBinding(p,home,dsh);
  assert.equal(local.gateway,localGatewayOrigin);
  assert.throws(()=>local.execution(),/ENOENT/);
  fs.writeFileSync(join(directory,'secrets/execution-local'),'fixture-local-only\n',{mode:0o600});
  assert.equal(local.execution(),'fixture-local-only');
  assert.throws(()=>validateEnvironment(p,{...binding,gateway:localGatewayOrigin+'/other'}));
  const production=byId(market).p;
  assert.throws(()=>validateEnvironment(production,{...template(production),tenantKey:'fixture_tenant',gateway:localGatewayOrigin}));
});
test('Cordis instance guard rejects duplicates and releases ownership on dispose',()=>{
  const root={}, key=Symbol.for('cordis.root'),disposers=[];
  const ctx={[key]:root,effect(fn){disposers.push(fn());}};
  assert.equal(claimInstance(ctx,'analyst'),true);assert.equal(claimInstance(ctx,'analyst'),false);assert.equal(disposers.length,1);
  disposers[0]();assert.equal(claimInstance(ctx,'analyst'),true);
});
