import { writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { exists, readJson } from './journal.mjs';

export const imBundle='@deepseek-ai/dsh-im-bundle';
export const compatibleDesktop='0.4.0-rc.2';
export function desktopHost(app='/Applications/DeepSeek Harness.app'){
  const runtime=join(app,'Contents/Resources/runtime');
  const cli=join(runtime,'cli/bin/dsh');
  const node=join(app,'Contents/MacOS/DeepSeek Harness');
  const plist=join(app,'Contents/Info.plist');
  const runtimeInfo=join(runtime,'versions.json');
  const report={platform:process.platform,arch:process.arch,cli:exists(cli)?cli:null,desktopVersion:null,runtime:null};
  if(process.platform==='darwin'&&exists(plist)){
    const r=spawnSync('/usr/libexec/PlistBuddy',['-c','Print CFBundleShortVersionString',plist],{encoding:'utf8'});
    if(r.status===0)report.desktopVersion=r.stdout.trim();
  }
  if(exists(runtimeInfo))report.runtime=readJson(runtimeInfo);
  report.compatible=report.platform==='darwin'&&report.arch==='arm64'&&report.desktopVersion===compatibleDesktop&&report.runtime?.node?.startsWith('24.')&&Boolean(report.cli)&&exists(node);
  return {report,node,
    assertCompatible(){if(!report.compatible)throw Error('This deployment adapter requires the validated macOS ARM64 Desktop '+compatibleDesktop);},
    run(args,{home,dsh,offline=false,store,cwd}){
      const env={PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:home,DSH_HOME:dsh,CI:'true',LANG:'en_US.UTF-8',npm_config_ignore_scripts:'true',...(offline?{npm_config_offline:'true'}:{})};
      // Do not inherit credentials, proxy destinations or package-manager hooks.
      if(args[0]==='remove')writeFileSync(join(cwd,'.npmrc'),`registry=https://registry.npmjs.org\nignore-scripts=true\n${offline?'offline=true\n':''}`,{mode:0o600,flag:'wx'});
      const settings=args[0]==='remove'?[]:['--ignore-scripts','--registry=https://registry.npmjs.org',...(offline?['--offline']:[])];
      const command=['plugin','--profile','desktop',...args,...settings,'--store-dir='+store];
      const denyNetwork='/usr/bin/sandbox-exec';
      if(offline&&!exists(denyNetwork))throw Error('Cannot enforce macOS offline package installation without sandbox-exec');
      const result=spawnSync(offline?denyNetwork:cli,offline?['-p','(version 1) (allow default) (deny network-outbound (remote ip))',cli,...command]:command,
        {cwd,env,encoding:'utf8',timeout:180_000,maxBuffer:4*1024*1024});
      if(result.status!==0)throw Error('DSH package operation failed: '+(result.error?.message??(result.stderr+'\n'+result.stdout).trim().slice(-2600)));
      return (result.stdout??'').trim();
    },
    active(){
      const r=spawnSync('/bin/ps',['-ax','-o','comm='],{encoding:'utf8'});
      if(r.status!==0)throw Error('Cannot verify Desktop process state');
      return r.stdout.split('\n').some(s=>s.trim().startsWith(join(app,'Contents/MacOS')+'/'));
    }
  };
}
export function resolveDependencies(node,dir,pkg){
  const dependencies=Object.keys(pkg.dependencies??{}).filter(x=>x!=='@modelcontextprotocol/sdk');
  if(pkg.dependencies?.['@modelcontextprotocol/sdk'])dependencies.push(...['server/index.js','client/index.js','client/streamableHttp.js','types.js','inMemory.js'].map(x=>'@modelcontextprotocol/sdk/'+x));
  dependencies.push(...Object.keys(pkg.peerDependencies??{}));
  const r=spawnSync(node,['--input-type=module','-e',`import {accessSync} from 'node:fs';import {DatabaseSync} from 'node:sqlite';
for(const name of process.argv.slice(1))accessSync(new URL(import.meta.resolve(name)));
const db=new DatabaseSync(':memory:');db.close();`,...dependencies],
    {cwd:dir,env:{PATH:'/usr/bin:/bin',ELECTRON_RUN_AS_NODE:'1'},encoding:'utf8',timeout:10000});
  if(r.status!==0)throw Error('Runtime dependency check failed for '+pkg.name+': '+(r.stderr||r.error?.message||'unknown failure').slice(0,550));
}
