import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { profiles,root } from '../../scripts/files.mjs';
import { desktopHost } from './host.mjs';
import { suiteRegistry } from './registry.mjs';
import {loadSeed} from './offline.mjs';
import { suite } from './suite.mjs';
import {journal,safe} from './journal.mjs';

const [action,...flags]=process.argv.slice(2);
try{
  const valid=new Set(['doctor','status','verify','install','upgrade','uninstall','register','enable','disable','configure','rollback','recover']);
  if(!valid.has(action))throw Error('Unknown operation');
  const parsed={analysts:[]};
  for(let i=0;i<flags.length;i++){
    const flag=flags[i];
    if(['--all','--apply','--desktop-stopped','--offline'].includes(flag)){
      if(parsed[flag])throw Error('Duplicate flag: '+flag);parsed[flag]=true;
    }else if(['--analyst','--home','--from','--app','--dist','--offline-seed'].includes(flag)){
      const value=flags[++i];if(!value||value.startsWith('--'))throw Error('Missing value for '+flag);
      if(flag==='--analyst')parsed.analysts.push(value);else {if(parsed[flag])throw Error('Duplicate flag');parsed[flag]=value;}
    }else throw Error('Unknown option: '+flag);
  }
  if(parsed['--all']&&parsed.analysts.length)throw Error('Choose --all or --analyst');
  if(parsed['--from']&&action!=='configure')throw Error('--from is only valid for configure');
  const home=resolve(parsed['--home']??homedir());
  if(!parsed['--home']&&process.env.DSH_HOME&&resolve(process.env.DSH_HOME)!==join(home,'.dsh'))throw Error('Custom DSH_HOME is set. Use --home with a home containing its own .dsh.');
  const host=desktopHost(parsed['--app']&&resolve(parsed['--app']));
  const apply=Boolean(parsed['--apply']);
  if(apply&&!['doctor','status','verify'].includes(action)){
    if(!parsed['--desktop-stopped'])throw Error('Fully quit Desktop and pass --desktop-stopped to change the target');
    if(home===homedir()&&host.active())throw Error('Desktop is running; quit before applying');
  }
  const artifacts=parsed['--offline-seed']||['install','upgrade'].includes(action);
  const registry=artifacts?suiteRegistry(resolve(parsed['--dist']??join(root,'dist'))):{
    bundles:[{id:'shared-feishu-card',name:'dsh-shared-feishu-card'},...profiles().map(p=>({id:p.id,name:p.plugin,p}))]
  };
  const ids=parsed['--all']?registry.bundles.filter(b=>b.p).map(b=>b.id):parsed.analysts;
  const seed=parsed['--offline-seed']?loadSeed(resolve(parsed['--offline-seed']),registry,host):undefined;
  const manager=suite({home,registry,host,seed,offline:Boolean(seed||parsed['--offline'])});
  let result;
  if(action==='doctor')result=manager.doctor(ids.length?ids:undefined);
  else if(action==='status'||action==='verify'){
    result=manager.inspect(ids.length?ids:undefined,action==='verify');
    if(action==='verify'&&(result.pending||!result.plugins.some(p=>p.managed)||result.plugins.some(p=>p.integrityError)))process.exitCode=1;
  }else if(action==='configure')result=manager.configure(ids,apply,parsed['--from']&&resolve(parsed['--from']));
  else if(action==='rollback'||action==='recover'){
    const real=realpathSync(home),tx=journal(real,safe(real,'.data-agent/suite'));
    result=apply?tx.exclusive(action==='rollback'?tx.rollback:tx.restore,action==='recover'):{dryRun:true,action,...tx.state()};
  }
  else if(['install','upgrade','uninstall'].includes(action))result=manager.packageAction(action,ids,apply);
  else result=manager.activation(action,ids,apply);
  console.log(JSON.stringify(result,null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
