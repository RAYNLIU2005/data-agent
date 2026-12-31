import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { encode } from '../../scripts/files.mjs';
import { environmentPath, runtimeBinding, template, validateEnvironment } from '../../adapters/dsh/environment.js';
import {stageSeed} from './offline.mjs';
import { desktopHost, resolveDependencies, imBundle, compatibleDesktop } from './host.mjs';
import { atomicJson, copy, exists, fingerprint, journal, privateDir, readJson, safe } from './journal.mjs';
import { exactPackage, inventoryKey, legacy, packageDir, profileKey, skillKey, sum, verifyFiles } from './registry.mjs';

const controls=['package.json','pnpm-lock.yaml','pnpm-workspace.yaml','node_modules'];
const readProfile=profile=>readJson(safe(profile,'package.json'));
const order=manifest=>manifest.dsh?.profile?.bundles??[];
function setOrder(manifest,bundles){
  if(!Array.isArray(order(manifest))||!bundles.every(x=>typeof x==='string'))throw Error('Invalid DSH Bundle order');
  return {...manifest,dsh:{...manifest.dsh,profile:{...manifest.dsh?.profile,bundles}}};
}
function dependencies(p){return {...p.optionalDependencies,...p.devDependencies,...p.dependencies};}
function checkOwnership(home,profile,name,record){
  exactPackage(profile,{...record,name});
  if(record.p)verifyFiles(join(home,skillKey(record.p,'').slice(0,-1)),record.skills);
  if(dependencies(readProfile(profile))[name]!==record.spec)throw Error('Managed dependency changed: '+name);
}
function runtimeStatus(home,dsh,b){
  try{
    const r=runtimeBinding(b.p,home,dsh);
    for(const key of ['appSecret','execution','metadata'])if(!r[key]().trim())throw Error('Missing '+key+' credential');
    return {configured:true,configuration:r.source};
  }catch(error){return {configured:false,problem:error.code==='ENOENT'?'Binding or private credential missing':error instanceof SyntaxError?'Invalid binding JSON':error.message};}
}
const missingFile=message=>Error(message+'; open the target DSH Desktop once to initialize its profile, then quit.');
export function suite({home,registry,host=desktopHost(),offline=false,seed,dependencyCheck=resolveDependencies}){
  home=fs.realpathSync(home);
  const profile=safe(home,profileKey),dsh=safe(home,'.dsh'),admin=safe(home,'.data-agent/suite');
  const inventoryPath=safe(home,inventoryKey);
  const txns=journal(home,admin);
  const installed=()=>exists(inventoryPath)?readJson(inventoryPath):{schemaVersion:1,packages:{}};
  const inventory=()=>{
    const i=installed();if(i.schemaVersion!==1||!i.packages||typeof i.packages!=='object')throw Error('Invalid suite inventory');return i;
  };
  const hasPkg=b=>exists(join(profile,'node_modules',b.name));
  const hasProfile=()=>exists(join(profile,'package.json'));
  const profiles=registry.bundles.filter(b=>b.p);
  const shared=registry.bundles.find(b=>!b.p);
  const env=(b)=>environmentPath(dsh,b.p);
  const envKey=b=>'.dsh/data-agent/environments/'+b.id+'/binding.json';
  const ensureProfile=()=>{if(!hasProfile())throw missingFile('Desktop Profile missing');return readProfile(profile);};
  function selected(ids){
    const result=ids.map(id=>profiles.find(b=>b.id===id));
    if(result.some(x=>!x)||new Set(ids).size!==ids.length||!ids.length)throw Error('Use --all or one or more valid --analyst IDs');
    return result;
  }
  function inspect(ids=profiles.map(b=>b.id),runtimeCheck=false){
    const inv=inventory(),pm=hasProfile()?readProfile(profile):{},bundles=order(pm);
    const rows=[shared,...selected(ids)].map(b=>{
      const record=inv.packages[b.id],present=hasPkg(b);
      const out={id:b.id,name:b.name,installed:present,registered:bundles.includes(b.name),managed:Boolean(record),loaded:'not-checked'};
      if(b.p)Object.assign(out,runtimeStatus(home,dsh,b));
      if(present){
        try{
          const dir=packageDir(profile,b), pkg=readJson(join(dir,'package.json'));
          out.version=pkg.version;out.location=dir;
          if(record)checkOwnership(home,profile,b.name,record);
          if(runtimeCheck&&record){dependencyCheck(host.node,dir,pkg);out.dependencies='resolved';}
        }catch(error){out.integrityError=error.message;}
      }else if(record||out.registered){out.integrityError='Managed or registered package missing';}
      return out;
    });
    return {desktop:host.report,profile,profileInitialized:hasProfile(),imBundle:{version:installedIm(),registered:bundles.includes(imBundle)},hostMountVerified:false,...txns.state(),plugins:rows};
  }
  function doctor(ids){
    const status=inspect(ids,true);
    const python=process.env.DSH_PRESENTATION_PYTHON??join(dsh,'venvs/data-analysis-viz/bin/python');
    const probe=spawnSync(python,['-I','-B','-c','import PIL, matplotlib'],{encoding:'utf8',timeout:10000});
    const advice=[];
    if(!status.desktop.compatible)advice.push('使用已验收的 macOS ARM64 Desktop 0.4.0-rc.2 或核验新宿主后升级适配器。');
    if(!status.profileInitialized)advice.push('先打开一次目标 DSH Desktop，再完整退出以初始化 Profile。');
    if(status.plugins.some(x=>x.configured===false))advice.push('使用 desktop:configure 生成模板，并按分析师配置独立凭据文件。');
    if(status.plugins.some(x=>x.integrityError))advice.push('保留现场，检查插件目录和部署备份；不要覆盖漂移。');
    if(probe.status!==0)advice.push('配置 DSH_PRESENTATION_PYTHON，安装 Pillow、Matplotlib 和中文字体。');
    return {...status,nodeManager:process.versions.node,rendering:{python,available:probe.status===0},advice};
  }
  function stageArchive(b){
    const bucket=safe(admin,'archives/'+b.archiveDigest);
    const dst=safe(bucket,b.name+'-'+b.version+'.tgz');
    privateDir(bucket);
    if(!exists(dst)){if(sum(b.archive)!==b.archiveDigest)throw Error('Source archive changed');fs.copyFileSync(b.archive,dst,fs.constants.COPYFILE_EXCL);fs.chmodSync(dst,0o600);}
    if(sum(dst)!==b.archiveDigest)throw Error('Cached archive integrity failed');
    return dst;
  }
  function installedIm(target=profile){
    const path=join(target,'node_modules',imBundle,'package.json');
    return exists(path)?readJson(path).version:null;
  }
  function packagePlan(action,ids){
    const pm=ensureProfile(), own=inventory(), imVersion=installedIm();
    if(action!=='uninstall'&&imVersion&&imVersion!==compatibleDesktop)throw Error('Existing IM Bundle version '+imVersion+' is incompatible with this Desktop adapter');
    if(action!=='uninstall'&&!imVersion&&(order(pm).includes(imBundle)||Object.hasOwn(dependencies(pm),imBundle)))throw Error('Repair the existing IM Bundle registration before installing');
    const pick=selected(ids);
    const targets=action==='uninstall'?pick:[shared,...pick];
    const decisions=targets.map(b=>{
      const record=own.packages[b.id];
      let before=record;
      if(record)checkOwnership(home,profile,b.name,record);
      else if(hasPkg(b)){
        if(action!=='upgrade')throw Error('Existing unmanaged package '+b.name+'; use desktop:upgrade for known baselines');
        before=legacy(home,b);
      }else if(action==='uninstall'||(action==='upgrade'&&b.p))throw Error('Not installed: '+b.name);
      if(action==='uninstall'&&!record)throw Error('Not suite-managed: '+b.name);
      if(!record&&!before&&(Object.hasOwn(dependencies(pm),b.name)||order(pm).includes(b.name)))throw Error('Unmanaged Profile reference: '+b.name);
      const skills=action==='uninstall'?{}:b.skills;
      for(const file of new Set([...Object.keys(before?.skills??{}),...Object.keys(skills)])){
        const key=skillKey(b.p,file);
        if(sum(safe(home,key))!==(before?.skills?.[file]??null))throw Error('Unmanaged Skill collision or local edit: '+key);
      }
      return {b,before,managed:Boolean(record),change:action==='uninstall'||!record||record.archiveDigest!==b.archiveDigest};
    });
    return {pm,own,decisions,addIm:action!=='uninstall'&&!imVersion};
  }
  function packageAction(action,ids,apply=false){
    if(action==='uninstall'&&offline)throw Error('Offline seed supports installation. Run uninstall online so pnpm can verify its supply-chain policy, or roll back the previous suite transaction without network.');
    if(!apply){const {decisions,addIm}=packagePlan(action,ids);return {dryRun:true,action,installImBundle:addIm,targets:decisions.map(({b,before,change})=>({id:b.id,previous:before?.version??null,version:b.version,change}))};}
    host.assertCompatible();
    return txns.exclusive(()=>{
      const {pm,own,decisions,addIm}=packagePlan(action,ids);
      const changed=decisions.filter(x=>x.change);
      if(!changed.length&&!addIm)return {changed:0};
      const tx=txns.begin(), stagedHome=join(tx.dir,'work'), stagedDsh=join(stagedHome,'.dsh'), stagedProfile=join(stagedHome,profileKey);
      const expected={}, changes={};
      privateDir(stagedProfile);
      for(const f of controls){
        const key=profileKey+'/'+f,path=safe(home,key);
        expected[key]=fingerprint(path);copy(path,join(stagedProfile,f));
      }
      expected[inventoryKey]=fingerprint(inventoryPath);
      // DSH's reserved Desktop command operates on an initialized Profile; stage only the package manager roots.
      const stagedWorkspace=join(stagedProfile,'pnpm-workspace.yaml');
      if(!exists(stagedWorkspace))fs.writeFileSync(stagedWorkspace,'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n',{mode:0o600});
      const store=safe(admin,'pnpm-store');privateDir(store);stageSeed(seed,store,stagedHome);
      // Preserve pnpm's relative file: lock references after promotion. Stage
      // package archives at the same home-relative paths as the real ones.
      const liveArchives=safe(admin,'archives'), stagedArchives=join(stagedHome,'.data-agent/suite/archives');
      const rewrite=(from,to,files)=>{
        for(const file of files){
          if(!exists(file))continue;
          const old=fs.readFileSync(file,'utf8'), next=old.replaceAll(from+'/',to+'/');
          if(next!==old)fs.writeFileSync(file,next,{mode:0o600});
        }
      };
      const lockFiles=[join(stagedProfile,'package.json'),join(stagedProfile,'pnpm-lock.yaml'),join(stagedProfile,'node_modules/.pnpm/lock.yaml')];
      for(const [name,spec] of Object.entries(dependencies(pm))){
        if(typeof spec!=='string'||!/^file:|^link:|^workspace:/.test(spec))continue;
        if(!spec.startsWith('file:'+liveArchives+'/')){
          if(changed.some(({b,managed})=>!managed&&b.name===name&&action==='upgrade'))continue;
          throw Error('Cannot safely stage unrelated local dependency: '+name);
        }
        const source=spec.slice(5),bucket=basename(dirname(source));
        if(!/^[a-f0-9]{64}$/.test(bucket)||sum(source)!==bucket)throw Error('Existing archive missing or changed: '+name);
        copy(source,join(stagedArchives,bucket,basename(source)));
      }
      const args=action==='uninstall'?['remove',...changed.map(({b})=>b.name)]:['add',...changed.map(({b})=>{
        const original=stageArchive(b), dst=join(stagedArchives,b.archiveDigest,basename(original));
        if(!exists(dst))copy(original,dst);return dst;
      })];
      if(addIm)args.push(imBundle+'@'+compatibleDesktop);
      rewrite(liveArchives,stagedArchives,lockFiles);
      host.run(args,{home:stagedHome,dsh:stagedDsh,offline,store,cwd:stagedProfile});
      rewrite(stagedArchives,liveArchives,lockFiles);
      const newPM=readProfile(stagedProfile), names=new Set(changed.map(({b})=>b.name));
      for(const [name,spec] of Object.entries(dependencies(pm)))if(!names.has(name)&&dependencies(newPM)[name]!==spec)throw Error('Package manager changed an unrelated dependency: '+name);
      const newOrder=order(newPM);
      if(addIm&&(!newOrder.includes(imBundle)||installedIm(stagedProfile)!==compatibleDesktop))throw Error('Official IM Bundle installation did not validate');
      for(const {b} of changed){
        if(action==='uninstall'){
          if(Object.hasOwn(dependencies(newPM),b.name)||newOrder.includes(b.name)||exists(join(stagedProfile,'node_modules',b.name)))throw Error('DSH did not remove '+b.name);
        }else{
          if(!Object.hasOwn(dependencies(newPM),b.name))throw Error('Installation not confirmed by DSH: '+b.name);
          exactPackage(stagedProfile,b);dependencyCheck(host.node,packageDir(stagedProfile,b),b.pkg);
        }
      }
      // Restore exactly the existing activation order, except removed bundles.
      // DSH add activates automatically; newly added analyst bundles stay off until explicitly enabled.
      const nextOrder=order(pm).filter(name=>action!=='uninstall'||!names.has(name));
      if(action!=='uninstall'&&nextOrder.includes(shared.name)){
        const first=nextOrder.findIndex(name=>profiles.some(b=>b.name===name));
        const cardAt=nextOrder.indexOf(shared.name);
        if(first>=0&&cardAt>first){nextOrder.splice(cardAt,1);nextOrder.splice(first,0,shared.name);}
      }
      atomicJson(join(stagedProfile,'package.json'),setOrder(newPM,nextOrder));
      // Refuse any package-manager conversion that would discard unrelated manual installations.
      const oldModules=join(profile,'node_modules'), newModules=join(stagedProfile,'node_modules');
      if(exists(oldModules))for(const name of fs.readdirSync(oldModules)){
        if(name.startsWith('.')||names.has(name))continue;
        if(!exists(join(newModules,name))){
          const unselected=profiles.find(b=>b.name===name);
          if(action==='upgrade'&&unselected&&!Object.hasOwn(dependencies(pm),name)){
            legacy(home,unselected); // Restore a known unrelated manual installation byte-for-byte.
            copy(join(oldModules,name),join(newModules,name));
          }else throw Error('Package manager would remove existing module: '+name);
        }
        if(name.startsWith('dsh-')&&!names.has(name)&&fingerprint(join(oldModules,name))!==fingerprint(join(newModules,name)))throw Error('Package manager would change an unrelated DSH module: '+name);
      }
      for(const f of controls){const key=profileKey+'/'+f,src=join(stagedProfile,f);changes[key]=exists(src)?src:null;}
      const packages={...own.packages};
      for(const {b,before} of changed){
        const next=action==='uninstall'?{}:b.skills;
        for(const file of new Set([...Object.keys(before?.skills??{}),...Object.keys(next)])){
          const key=skillKey(b.p,file),path=safe(home,key),want=before?.skills?.[file]??null;
          if(sum(path)!==want)throw Error('Skill changed since preflight: '+key);
          expected[key]=fingerprint(path);
          if(Object.hasOwn(next,file)){
            const src=join(dirname(b.path),'skills',file);
            if(sum(src)!==next[file])throw Error('Corrupt release skill: '+file);
            changes[key]=src;
          }else changes[key]=null;
        }
        if(action==='uninstall')delete packages[b.id];
        else{
          packages[b.id]={name:b.name,version:b.version,archiveDigest:b.archiveDigest,spec:dependencies(newPM)[b.name],files:b.files,skills:b.skills,...(b.p?{p:{state:b.p.state}}:{})};
          if(b.p&&!before&&!exists(env(b))){
            const key=envKey(b),src=join(tx.dir,'templates',b.id+'.json');
            atomicJson(src,template(b.p));changes[key]=src;expected[key]=null;
          }
        }
      }
      const state=join(tx.dir,'inventory.json');atomicJson(state,{schemaVersion:1,packages});changes[inventoryKey]=state;
      return {...txns.commit(tx,txns.plan(tx,changes,action,expected)),runtimeTested:false};
    });
  }
  function activation(action,ids,apply){
    function plan(){
      const manifest=ensureProfile(), own=inventory(), chosen=selected(ids), list=order(manifest);
      for(const b of chosen){
        const record=own.packages[b.id];if(!record)throw Error('Not suite-managed: '+b.id);
        checkOwnership(home,profile,b.name,record);
        if(action!=='disable'){
          const config=runtimeStatus(home,dsh,b);
          if(!config.configured)throw Error(b.id+': '+config.problem);
          dependencyCheck(host.node,packageDir(profile,b),readJson(join(packageDir(profile,b),'package.json')));
        }
      }
      let next=[...list];
      if(action==='disable')next=next.filter(name=>!chosen.some(b=>b.name===name));
      else {
        if(!own.packages[shared.id])throw Error('Shared card package is not managed');
        checkOwnership(home,profile,shared.name,own.packages[shared.id]);
        dependencyCheck(host.node,packageDir(profile,shared),readJson(join(packageDir(profile,shared),'package.json')));
        if(installedIm()!==compatibleDesktop)throw Error('Compatible official IM Bundle missing');
        if(!next.includes(imBundle))next.push(imBundle);
        if(!next.includes(shared.name))next.push(shared.name);
        for(const b of chosen)if(!next.includes(b.name))next.push(b.name);
        const first=next.findIndex(name=>profiles.some(b=>b.name===name));
        const i=next.indexOf(shared.name);if(i>first){next.splice(i,1);next.splice(first,0,shared.name);}
        const at=next.indexOf(imBundle), card=next.indexOf(shared.name);if(at>card){next.splice(at,1);next.splice(card,0,imBundle);}
      }
      return {manifest,next};
    }
    if(!apply)return {dryRun:true,action,bundles:plan().next};
    host.assertCompatible();
    return txns.exclusive(()=>{
      const {manifest,next}=plan();if(JSON.stringify(order(manifest))===JSON.stringify(next))return {changed:0};
      const tx=txns.begin(),file=join(tx.dir,'manifest.json'),key=profileKey+'/package.json';
      atomicJson(file,setOrder(manifest,next));
      return {...txns.commit(tx,txns.plan(tx,{[key]:file},action)),restartRequired:true};
    });
  }
  function configure(ids,apply,from){
    function plan(){
      const chosen=selected(ids), pm=ensureProfile();
      if(from&&chosen.length!==1)throw Error('--from requires one analyst');
      return chosen.flatMap(b=>{
        const key=envKey(b),path=safe(home,key);
        if(!from&&exists(path))return [];
        if(order(pm).includes(b.name))throw Error('Disable '+b.id+' before configuration');
        const value=from?readJson(from):template(b.p);
        if(from)validateEnvironment(b.p,value);
        return [{key,path,value,id:b.id}];
      });
    }
    if(!apply)return {dryRun:true,configuration:plan().map(x=>({analyst:x.id,path:x.path}))};
    return txns.exclusive(()=>{
      const tx=txns.begin(),changes={},expected={};
      for(const x of plan()){
        const f=join(tx.dir,'configuration',x.id+'.json');atomicJson(f,x.value);changes[x.key]=f;expected[x.key]=fingerprint(x.path);
      }
      return txns.commit(tx,txns.plan(tx,changes,'configure',expected));
    });
  }
  return {inspect,doctor,packageAction,activation,configure,
    rollback:()=>txns.exclusive(txns.rollback),recover:()=>txns.exclusive(txns.restore,true)};
}
