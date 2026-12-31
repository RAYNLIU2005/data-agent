import {bindingFile, validateBinding, privateDir} from '../../adapters/dsh/bindings.js';
import {rendererPython} from '../../packages/presentation/python.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, lstatSync, readFileSync } from 'node:fs';
import { desktop } from './transaction.mjs';
import { verifyRelease } from '../../scripts/release.mjs';

const [action,...flags]=process.argv.slice(2);
const home=homedir();
const env=desktop(home);
function requirePrivateFile(file,role){
  const stat=lstatSync(file);
  accessSync(file,constants.R_OK);
  if(!stat.isFile()||stat.uid!==process.getuid()||(stat.mode&0o077)||!stat.size)
    throw Error('Check '+role+' file permissions and size: '+file);
}
function preflight(){
  const change=env.preview();
  const {items}=verifyRelease();
  const python=rendererPython();
  accessSync(python,constants.X_OK);
  const deps=spawnSync(python,['-I','-B','-c','import importlib.util as u,sys; sys.exit(int(any(u.find_spec(p) is None for p in ["PIL","matplotlib"])))'],{timeout:10000});
  if(deps.status!==0)throw Error('Check Pillow and Matplotlib in the Desktop Python environment');
  requirePrivateFile(join(home,privateDir,'desktop-openmetadata-token'),'metadata');
  for(const {p,pkg} of items){
    const cwd=env.locations(p).plugin;
    const specifiers=['@modelcontextprotocol/sdk/server/index.js','@modelcontextprotocol/sdk/client/index.js',
      '@modelcontextprotocol/sdk/client/streamableHttp.js','@modelcontextprotocol/sdk/types.js','@modelcontextprotocol/sdk/inMemory.js',
      ...Object.keys(pkg.dependencies).filter(name=>name!=='@modelcontextprotocol/sdk'),...Object.keys(pkg.peerDependencies)];
    const run=spawnSync(process.execPath,['--input-type=module','-e',
      'import {accessSync} from "node:fs"; for(const s of process.argv.slice(1))accessSync(new URL(import.meta.resolve(s)))',...specifiers],
      {cwd,encoding:'utf8'});
    if(run.status!==0)throw Error(p.id+' Desktop dependencies unavailable: '+(run.error?.message??run.stderr.slice(0,350)));
    const base=join(home,p.binding==='probe'?privateDir:p.runtime);
    const cfg=join(base,bindingFile(p));
    requirePrivateFile(cfg,p.id);
    let config;
    try{config=JSON.parse(readFileSync(cfg,'utf8'))}catch{throw Error('Invalid binding JSON: '+p.id)}
    validateBinding(p,base,config);
    if(p.binding==='probe'&&!config.app_secret)throw Error('Missing test application credential');
    for(const item of p.binding==='probe'?['official-gateway-larkgant']:['secrets/execution','secrets/feishu'])
      requirePrivateFile(join(base,item),p.id);
  }
  return {...change,dependencyPaths:'available',runtimeTested:false};
}
function run(){
  if(action==='status')return env.status();
  if(action==='preflight')return preflight();
  if(action==='verify')return {verifiedFiles:env.verify(),runtimeTested:false};
  if(!['deploy','rollback','recover'].includes(action))throw Error('Unknown command');
  if(!flags.includes('--apply')){
    if(action==='deploy')return {dryRun:true,...preflight()};
    return {dryRun:true,action,...env.status()};
  }
  if(!flags.includes('--desktop-stopped'))throw Error('Close DSH Desktop first. Then pass --desktop-stopped.');
  if(action==='deploy')preflight();
  return env[action]();
}
try{console.log(JSON.stringify(run(),null,2));}
catch(error){console.error(error.message);process.exitCode=1;}
